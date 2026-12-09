import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { loadConfig } from "./config.mjs";
import { BASE_CALLERS, CORE, LIGHT_ROLES, agentStub, configYaml, detect, init, patchCi, withRef, writeAgents } from "./onboard.mjs";

const FIXTURE = join(CORE, "test/fixtures/new-app");
let root;
const read = (p) => readFileSync(join(root, p), "utf8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "onboard-"));
  cpSync(FIXTURE, root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("detect", () => {
  it("reads a Next.js monorepo with Supabase", () => {
    const d = detect(root);
    expect(d.name).toBe("Pocket Planner");
    expect(d.packs).toEqual(["nextjs-supabase"]);
    expect(d.commands).toEqual({ check: "npm run check", build: "npm run build", typecheck: "npm run typecheck", lint_fix: "cd apps/web && npx eslint --fix ." });
    expect(d.paths).toEqual({ migrations: "supabase/migrations", web_root: "apps/web/src", sources: ["apps"] });
    expect(d.hasOpenspec).toBe(false);
  });

  it("reads a Node + Postgres monorepo with numbered migrations", () => {
    rmSync(join(root, "supabase"), { recursive: true });
    rmSync(join(root, "apps"), { recursive: true });
    mkdirSync(join(root, "packages/db/migrations"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "crm", scripts: { check: "x" }, dependencies: { pg: "8" } }));
    const d = detect(root);
    expect(d.packs).toEqual(["node-postgres"]);
    expect(d.paths.migrations).toBe("packages/db/migrations");
  });

  it("reads a single Next.js app without src/ or Supabase", () => {
    rmSync(join(root, "apps"), { recursive: true });
    rmSync(join(root, "supabase"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "solo", scripts: { "check:ci": "x", build: "next build" }, dependencies: { next: "16" } }));
    const d = detect(root);
    expect(d.packs).toEqual(["nextjs-supabase"]);
    expect(d.paths.web_root).toBe(".");
    expect(d.paths.migrations).toBe("");
    expect(d.commands.check).toBe("npm run check:ci");
    expect(d.commands.typecheck).toBe("");
  });

  it("chains typecheck, lint and test when the app has no check script", () => {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "solo", scripts: { typecheck: "tsc", lint: "eslint", test: "vitest run", build: "next build" }, dependencies: { next: "16" } }));
    expect(detect(root).commands.check).toBe("npm run typecheck && npm run lint && npm run test");
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "solo", scripts: { test: "vitest run" } }));
    expect(detect(root).commands.check).toBe("npm run test");
  });

  it("finds the WXT extension pack and refuses a folder without package.json", () => {
    writeFileSync(join(root, "apps/web/package.json"), JSON.stringify({ name: "web", dependencies: { next: "16" }, devDependencies: { wxt: "0.20" } }));
    expect(detect(root).packs).toEqual(["nextjs-supabase", "extension-wxt"]);
    rmSync(join(root, "package.json"));
    expect(() => detect(root)).toThrow(/no package.json/);
  });
});

describe("configYaml", () => {
  it("is valid YAML that the factory config loader accepts", () => {
    const raw = parse(configYaml(detect(root)));
    const { config, problems } = loadConfig(raw);
    expect(problems).toEqual([]);
    expect(raw.factory).toBe("v1");
    expect(config.paths.web_root).toBe("apps/web/src");
    expect(config.scheduler.enabled).toBe(false);
    expect(config.commands.lint_fix).toBe("cd apps/web && npx eslint --fix .");
  });
});

describe("patchCi", () => {
  it("adds the dispatch trigger, PR read permission and the factory job", () => {
    const { text, changed, problem } = patchCi(read(".github/workflows/ci.yml"));
    expect(changed).toBe(true);
    expect(problem).toBeUndefined();
    const ci = parse(text);
    expect(ci.on).toHaveProperty("workflow_dispatch");
    expect(ci.permissions).toEqual({ "pull-requests": "read", contents: "read" });
    expect(ci.jobs.factory).toEqual({ uses: "nhanquy-tran/ai-factory/.github/workflows/checks.yml@v1", with: { factory_ref: "v1" } });
    expect(ci.jobs.check.steps).toHaveLength(3);
  });

  it("changes nothing the second time", () => {
    const once = patchCi(read(".github/workflows/ci.yml")).text;
    expect(patchCi(once)).toEqual({ text: once, changed: false, problem: undefined });
  });

  it("reports what it cannot place instead of guessing", () => {
    const text = "name: CI\non: [push]\njobs:\n  a:\n    runs-on: x\nenv:\n  A: 1\n";
    const res = patchCi(text);
    expect(res.problem).toMatch(/workflow_dispatch trigger by hand/);
    expect(res.problem).toMatch(/factory job by hand/);
    expect(res.text).toBe(text);
  });
});

describe("withRef", () => {
  it("re-pins every factory call and factory_ref, and nothing else", () => {
    const text = "uses: nhanquy-tran/ai-factory/.github/workflows/build.yml@v1\nfactory_ref: v1\nuses: actions/checkout@v1\n";
    expect(withRef(text, "v2")).toBe("uses: nhanquy-tran/ai-factory/.github/workflows/build.yml@v2\nfactory_ref: v2\nuses: actions/checkout@v1\n");
    expect(withRef(text, "v1")).toBe(text);
  });
});

describe("init", () => {
  it("writes everything a new app needs", () => {
    const actions = init(root, { install: false });
    const paths = actions.map((a) => a.path);
    for (const f of BASE_CALLERS) expect(existsSync(join(root, ".github/workflows", f))).toBe(true);
    for (const r of LIGHT_ROLES) expect(read(`.claude/agents/${r}.md`)).toContain(`.factory/core/packs/nextjs-supabase/rules/${r}.md`);
    expect(existsSync(join(root, ".claude/skills/add-migration"))).toBe(true);
    expect(existsSync(join(root, ".claude/skills/openspec-propose"))).toBe(true);
    expect(read(".github/actions/setup/action.yml")).toMatch(/ignore-scripts/);
    expect(read(".gitignore")).toMatch(/^\.factory\/core\/$/m);
    expect(read(".gitignore")).toMatch(/^node_modules\/$/m);
    expect(JSON.parse(read("package.json")).scripts["factory:core"]).toMatch(/--branch v1 https:\/\/github.com\/nhanquy-tran\/ai-factory \.factory\/core/);
    expect(read("openspec/config.yaml")).toMatch(/Pocket Planner: Plans a family's weekly budget\./);
    expect(read("CLAUDE.md")).toMatch(/^# Pocket Planner/);
    expect(read("CLAUDE.md")).toMatch(/## AI factory/);
    expect(paths).toContain(".github/workflows/ci.yml");
    expect(actions.find((a) => a.why.includes("openspec"))).toBeTruthy();
  });

  it("is idempotent and never overwrites a file the app already has", () => {
    writeFileSync(join(root, ".claude-keep"), "");
    init(root, { install: false });
    writeFileSync(join(root, ".factory/config.yml"), "factory: v1\nname: Mine\n");
    const second = init(root, { install: false });
    expect(second.map((a) => a.path)).toEqual(["package.json"]); // only the openspec install, skipped here
    expect(read(".factory/config.yml")).toBe("factory: v1\nname: Mine\n");
  });

  it("writes nothing on a dry run", () => {
    const actions = init(root, { dryRun: true, install: false });
    expect(actions.length).toBeGreaterThan(20);
    expect(existsSync(join(root, ".factory"))).toBe(false);
  });

  it("pins another ref and adds the callers for the chosen features", () => {
    init(root, { ref: "v1.2.0", features: ["watchdog"], full: true, install: false });
    expect(read(".github/workflows/factory-build.yml")).toMatch(/build\.yml@v1\.2\.0/);
    expect(read(".github/workflows/factory-build.yml")).toMatch(/factory_ref: v1\.2\.0/);
    expect(read(".github/workflows/factory-watchdog.yml")).toBeTruthy();
    expect(read(".github/workflows/ci.yml")).toMatch(/checks\.yml@v1\.2\.0/);
    const raw = parse(read(".factory/config.yml"));
    expect(raw).toMatchObject({ factory: "v1.2.0", mode: "full", features: { watchdog: true } });
    expect(existsSync(join(root, ".claude/agents/verifier.md"))).toBe(true);
  });
});

describe("Gradle (Android) app", () => {
  let app;
  const readApp = (p) => readFileSync(join(app, p), "utf8");
  beforeEach(() => {
    app = mkdtempSync(join(tmpdir(), "onboard-android-"));
    cpSync(join(CORE, "test/fixtures/android-app"), app, { recursive: true });
  });
  afterEach(() => rmSync(app, { recursive: true, force: true }));

  it("detects the Gradle project and proposes the android-compose pack and Gradle commands", () => {
    const d = detect(app);
    expect(d.kind).toBe("gradle");
    expect(d.name).toBe("Pulse Path");
    expect(d.packs).toEqual(["android-compose"]);
    expect(d.commands).toMatchObject({ check: "./gradlew testDebugUnitTest lintDebug", build: "./gradlew assembleDebug" });
    expect(d.paths).toMatchObject({ web_root: "app/src/main", sources: ["app", "core"] });
  });

  it("writes a config the loader accepts, with Gradle tests and the gradlew allowlist entry", () => {
    const { config, problems } = loadConfig(parse(configYaml(detect(app))));
    expect(problems).toEqual([]);
    expect(config.packs).toEqual(["android-compose"]);
    expect(config.commands.check).toBe("./gradlew testDebugUnitTest lintDebug");
    expect(config.tests).toMatchObject({ run: "bash .factory/core/packs/android-compose/gradle-test.sh", glob: ["**/src/test/**/*.kt"], acceptance_dir: "app/src/test/kotlin/acceptance" });
    expect(new RegExp(config.tests.pattern).test("app/src/test/kotlin/com/example/pulse/ExampleTest.kt")).toBe(true);
    expect(new RegExp(config.tests.pattern).test("app/src/test/kotlin/com/example/pulse/FakeHealthSource.kt")).toBe(true); // fakes are the test writer's too
    expect(config.tools.allow).toEqual(["Bash(./gradlew:*)"]);
    expect(config.paths.migrations).toBe("supabase/migrations"); // default, unused: no such folder
  });

  it("writes the Java setup action, Gradle CI and a tools-only package.json", () => {
    const actions = init(app, { install: false });
    expect(readApp(".github/actions/setup/action.yml")).toMatch(/actions\/setup-java@v4[\s\S]*java-version: "17"[\s\S]*setup-gradle[\s\S]*ANDROID_HOME/);
    // setup-android@v3 fails on current runners ("Failed to find package 'tools'"); the runner's SDK is used instead.
    expect(readApp(".github/actions/setup/action.yml")).not.toMatch(/setup-android/);
    const ci = parse(readApp(".github/workflows/ci.yml"));
    expect(ci.jobs.check.steps.map((s) => s.run).filter(Boolean)).toEqual(["./gradlew testDebugUnitTest lintDebug", "./gradlew assembleDebug"]);
    const pkg = JSON.parse(readApp("package.json"));
    expect(pkg.private).toBe(true);
    expect(pkg.scripts).toEqual({ "factory:core": expect.stringMatching(/--branch v1 https:\/\/github.com\/nhanquy-tran\/ai-factory/) });
    expect(readApp(".gitignore")).toMatch(/^node_modules\/$/m);
    expect(existsSync(join(app, ".claude/skills/add-migration"))).toBe(false);
    expect(readApp(".claude/agents/developer.md")).toContain(".factory/core/packs/android-compose/rules/developer.md");
    expect(actions.find((a) => a.why.includes("openspec"))).toBeTruthy();
    expect(init(app, { install: false }).map((a) => a.path)).toEqual(["package.json"]); // only the skipped openspec install
  });

  it("keeps an npm app with a Gradle subproject on npm", () => {
    writeFileSync(join(root, "settings.gradle.kts"), 'rootProject.name = "x"\n');
    expect(detect(root).kind).toBe("npm");
  });
});

describe("writeAgents", () => {
  it("gives each factory role its models.local model and leaves the app's own agents alone", () => {
    init(root, { install: false });
    writeFileSync(join(root, ".claude/agents/test-writer.md"), "my own test writer\n");
    writeFileSync(join(root, ".factory/config.yml"), read(".factory/config.yml").replace("  review:", "  local: { developer: sonnet, debugger: sonnet, test-writer: haiku }\n  review:"));
    expect(writeAgents(root)).toEqual([".claude/agents/debugger.md", ".claude/agents/developer.md"]);
    expect(read(".claude/agents/developer.md")).toMatch(/^model: sonnet$/m);
    expect(read(".claude/agents/test-writer.md")).toBe("my own test writer\n");
    expect(read(".claude/agents/architect.md")).not.toMatch(/^model:/m);
    expect(writeAgents(root)).toEqual([]);
  });

  it("does not rewrite a pointer that differs only in CRLF line endings (Windows checkout)", () => {
    init(root, { install: false });
    const file = join(root, ".claude/agents/architect.md");
    writeFileSync(file, read(".claude/agents/architect.md").replace(/\n/g, "\r\n"));
    expect(writeAgents(root)).toEqual([]);
  });
});

describe("agentStub", () => {
  it("adds a model line only when one is given", () => {
    expect(agentStub("developer", [], "sonnet")).toMatch(/^description: .*\nmodel: sonnet\n---$/m);
    expect(agentStub("developer", [])).not.toMatch(/model:/);
  });

  it("names the core role, each pack and the overlay in order", () => {
    expect(agentStub("developer", ["a", "b"])).toContain(
      "`.factory/core/agents/developer.md`, then `.factory/core/packs/a/rules/developer.md` if it exists, then `.factory/core/packs/b/rules/developer.md` if it exists, then `.factory/overlay/developer.md` if it exists.",
    );
  });
});
