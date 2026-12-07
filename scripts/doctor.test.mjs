import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { doctor, failed, localChecks, remoteChecks, setupRepo, workflowRefs } from "./doctor.mjs";
import { CORE, LABELS, init } from "./onboard.mjs";
import { loadConfig } from "./config.mjs";

let root;
const fails = (results) => results.filter((r) => r.level === "fail").map((r) => r.msg);
const edit = (p, fn) => writeFileSync(join(root, p), fn(readFileSync(join(root, p), "utf8")));

function onboarded() {
  init(root, { install: false });
  edit("package.json", (t) => {
    const p = JSON.parse(t);
    p.devDependencies = { "@fission-ai/openspec": "2.1.0" };
    return JSON.stringify(p, null, 2);
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doctor-"));
  cpSync(join(CORE, "test/fixtures/new-app"), root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A fake `gh` that answers from a table and records every call.
function fakeGh(over = {}) {
  const calls = [];
  const answers = {
    "repo view": { visibility: "PUBLIC", defaultBranchRef: { name: "main" }, viewerPermission: "ADMIN" },
    "secret list": [{ name: "DEEPSEEK_API_KEY" }, { name: "CLAUDE_API_KEY" }],
    "label list": Object.keys(LABELS).map((name) => ({ name })),
    "api repos/o/app/actions/permissions/workflow": { default_workflow_permissions: "read", can_approve_pull_request_reviews: true },
    ...over,
  };
  const gh = (args) => {
    calls.push(args.join(" "));
    const key = Object.keys(answers).find((k) => args.join(" ").startsWith(k));
    if (!key) return "";
    if (answers[key] instanceof Error) throw answers[key];
    return JSON.stringify(answers[key]);
  };
  return { gh, calls };
}

describe("localChecks", () => {
  it("fails an app that has not been onboarded", () => {
    expect(fails(localChecks(root))).toEqual([".factory/config.yml is missing (run init)"]);
  });

  it("passes an app right after init and the openspec install", () => {
    onboarded();
    expect(fails(localChecks(root))).toEqual([]);
  });

  it("flags the openspec dependency when the install was skipped", () => {
    init(root, { install: false });
    expect(fails(localChecks(root))).toEqual([expect.stringMatching(/@fission-ai\/openspec is not a dev dependency/)]);
  });

  it("flags a command that runs a missing npm script, but not a workspace script", () => {
    onboarded();
    edit(".factory/config.yml", (t) =>
      t.replace('check: "npm run check"', 'check: "npm run check:ci"').replace('typecheck: "npm run typecheck"', 'typecheck: "npm run typecheck"\n  prepare: "npm run postinstall --workspace web"'),
    );
    expect(fails(localChecks(root))).toEqual(['commands.check runs "npm run check:ci", which package.json does not define']);
  });

  it("flags mixed factory refs, a wrong web root, an unknown pack and broken YAML", () => {
    onboarded();
    edit(".github/workflows/factory-review.yml", (t) => t.replace("review.yml@v1", "review.yml@v2"));
    edit(".factory/config.yml", (t) => t.replace("web_root: apps/web/src", "web_root: src").replace("packs: [nextjs-supabase]", "packs: [nextjs-supabase, rails]"));
    const f = fails(localChecks(root)).join("\n");
    expect(f).toMatch(/factory refs differ from config \(factory: v1\): factory-review\.yml@v2/);
    expect(f).toMatch(/src\/app does not exist/);
    expect(f).toMatch(/pack rails does not exist/);
    writeFileSync(join(root, ".factory/config.yml"), "packs: [a\n");
    expect(fails(localChecks(root))[0]).toMatch(/not valid YAML/);
  });

  it("flags CI that the factory cannot use and an unignored core", () => {
    onboarded();
    writeFileSync(join(root, ".github/workflows/ci.yml"), "name: CI\non:\n  push:\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: x\n");
    writeFileSync(join(root, ".gitignore"), "node_modules/\n");
    const f = fails(localChecks(root)).join("\n");
    expect(f).toMatch(/no workflow_dispatch/);
    expect(f).toMatch(/no factory job/);
    expect(f).toMatch(/lack pull-requests: read/);
    expect(f).toMatch(/does not ignore \.factory\/core/);
  });

  it("does not warn about migrations in an app without Supabase", () => {
    onboarded();
    rmSync(join(root, "supabase"), { recursive: true });
    expect(localChecks(root).some((r) => /migrations/.test(r.msg))).toBe(false);
  });

  it("only warns about optional callers", () => {
    onboarded();
    rmSync(join(root, ".github/workflows/factory-sync.yml"));
    rmSync(join(root, ".github/workflows/factory-scheduler.yml"));
    const results = localChecks(root);
    expect(failed(results)).toBe(false);
    expect(results.find((r) => r.level === "warn").msg).toMatch(/factory-scheduler\.yml, factory-sync\.yml/);
  });

  describe("Gradle (Android) app", () => {
    beforeEach(() => {
      rmSync(root, { recursive: true, force: true });
      cpSync(join(CORE, "test/fixtures/android-app"), root, { recursive: true });
    });

    it("passes right after init and the openspec install", () => {
      onboarded();
      const results = localChecks(root);
      expect(fails(results)).toEqual([]);
      expect(results.filter((r) => r.level === "warn")).toEqual([]);
    });

    it("flags a missing wrapper, Vitest tests and a setup action without Java", () => {
      onboarded();
      rmSync(join(root, "gradlew"));
      edit(".factory/config.yml", (t) => t.replace(/^tests:\n(?: {2}.*\n)+/m, ""));
      edit(".github/actions/setup/action.yml", () => "name: Setup\nruns:\n  using: composite\n  steps: []\ninputs:\n  ignore-scripts:\n    default: 'false'\n");
      const results = localChecks(root);
      expect(fails(results)).toEqual([
        "gradlew is missing: the gates run ./gradlew (commit the Gradle wrapper)",
        expect.stringMatching(/^tests\.run is the Vitest default in a Gradle app/),
      ]);
      expect(results.some((r) => r.level === "warn" && /installs no JDK/.test(r.msg))).toBe(true);
    });
  });
});

describe("workflowRefs", () => {
  it("lists every call and factory_ref", () => {
    onboarded();
    const refs = workflowRefs(root);
    expect(refs.length).toBeGreaterThan(10);
    expect(new Set(refs.map((r) => r.ref))).toEqual(new Set(["v1"]));
  });
});

describe("remoteChecks", () => {
  const { config } = loadConfig({ models: { build: { provider: "deepseek" }, review: { provider: "anthropic" } } });

  it("passes a ready repo and reminds to list a new app in the control pane", () => {
    const results = remoteChecks("o/app", config, fakeGh().gh);
    expect(fails(results)).toEqual([]);
    expect(results.some((r) => /no FACTORY_TOKEN/.test(r.msg))).toBe(true);
    expect(results.some((r) => r.level === "warn" && /o\/app is not in .*projects\.json/.test(r.msg))).toBe(true);
    const listed = remoteChecks("nhanquy-tran/waypoint", config, fakeGh().gh);
    expect(listed.some((r) => /projects\.json/.test(r.msg))).toBe(false);
  });

  it("names each missing secret and label with the fix", () => {
    const { gh } = fakeGh({ "secret list": [], "label list": [{ name: "ready" }] });
    const f = fails(remoteChecks("o/app", config, gh)).join("\n");
    expect(f).toMatch(/secret DEEPSEEK_API_KEY is missing: gh secret set DEEPSEEK_API_KEY --repo o\/app/);
    expect(f).toMatch(/secret CLAUDE_API_KEY is missing/);
    expect(f).toMatch(/labels missing: build-now, in-progress/);
  });

  it("fails a repo it cannot read and warns about a private one", () => {
    expect(fails(remoteChecks("o/app", config, fakeGh({ "repo view": new Error("not found") }).gh))[0]).toMatch(/cannot read o\/app/);
    const priv = remoteChecks("o/app", config, fakeGh({ "repo view": { visibility: "PRIVATE", defaultBranchRef: { name: "master" } } }).gh);
    expect(priv.find((r) => /private repo/.test(r.msg)).level).toBe("warn");
    expect(fails(priv)).toContain("default branch is not main (the callers and scheduler assume main)");
  });
});

describe("doctor", () => {
  it("lets FACTORY_TOKEN stand in for workflow-token-only settings", () => {
    onboarded();
    edit(".github/workflows/ci.yml", (t) => t.replace("  workflow_dispatch:\n", ""));
    const perms = { "api repos/o/app/actions/permissions/workflow": { default_workflow_permissions: "read", can_approve_pull_request_reviews: false } };
    expect(fails(doctor(root, { repo: "o/app", gh: fakeGh(perms).gh }))).toHaveLength(2);
    const withToken = fakeGh({ ...perms, "secret list": [{ name: "DEEPSEEK_API_KEY" }, { name: "CLAUDE_API_KEY" }, { name: "FACTORY_TOKEN" }] });
    expect(fails(doctor(root, { repo: "o/app", gh: withToken.gh }))).toEqual([]);
  });

  it("only warns about token-dependent settings when it cannot see the secrets", () => {
    onboarded();
    edit(".github/workflows/ci.yml", (t) => t.replace("  workflow_dispatch:\n", ""));
    const results = doctor(root, { local: true });
    expect(failed(results)).toBe(false);
    expect(results.find((r) => /workflow_dispatch/.test(r.msg))).toMatchObject({ level: "warn", msg: expect.stringMatching(/secrets not checked locally/) });
  });

  it("runs only local checks with local", () => {
    onboarded();
    const { gh, calls } = fakeGh();
    expect(failed(doctor(root, { repo: "o/app", local: true, gh }))).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("setupRepo", () => {
  it("creates every label and lets Actions open PRs, keeping the default token permissions", () => {
    const { gh, calls } = fakeGh({ "api repos/o/app/actions/permissions/workflow": { default_workflow_permissions: "write", can_approve_pull_request_reviews: false } });
    const done = setupRepo("o/app", gh);
    expect(calls.filter((c) => c.startsWith("label create"))).toHaveLength(Object.keys(LABELS).length);
    expect(calls).toContain("api -X PUT repos/o/app/actions/permissions/workflow -f default_workflow_permissions=write -F can_approve_pull_request_reviews=true");
    expect(done.at(-1)).toBe("Actions may create pull requests");
  });

  it("turns on Dependabot alerts everywhere and secret scanning with push protection on a public repo", () => {
    const { gh, calls } = fakeGh();
    const done = setupRepo("o/app", gh);
    expect(calls).toContain("api -X PUT repos/o/app/vulnerability-alerts");
    expect(calls).toContain("api -X PATCH repos/o/app --input -");
    expect(done).toEqual(expect.arrayContaining(["Dependabot alerts on", "secret scanning and push protection on"]));
    const priv = fakeGh({ "repo view": { visibility: "PRIVATE", defaultBranchRef: { name: "main" }, viewerPermission: "ADMIN" } });
    setupRepo("o/app", priv.gh);
    expect(priv.calls).not.toContain("api -X PATCH repos/o/app --input -");
  });
});
