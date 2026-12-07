import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evidence, findTestsCommit, gitIn, parseMetrics, passed, prepareWorktree, resolveChange, runGates, unlinkLinks } from "./local-gates.mjs";

// A real git repo: an app whose "tests" are .check.mjs files run by a tiny runner, so the gates run end to end.
let root;
let git;
const put = (p, text) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), text);
};
const commit = (msg) => {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", msg);
};
const CONFIG = `factory: v1
name: Demo
packs: []
commands: { check: "node -e 0", build: "node -e 0", typecheck: "" }
paths: { protected: [docs/, .github/, .factory/, .env] }
tests: { run: "node runner.mjs", glob: ["**/*.check.mjs"], no_run: "NO TESTS" }
`;
const SPEC = "## ADDED Requirements\n\n### Requirement: Adds\nThe sum SHALL be right.\n\n#### Scenario: adds two numbers\n- **WHEN** 1 and 2 are added\n- **THEN** the result is 3\n";
const TEST = 'import { add } from "./add.mjs";\n// test("adds two numbers")\nif (add(1, 2) !== 3) process.exit(1);\n';

// These tests create real git repos and worktrees; git is slow to start on Windows under load.
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gates-"));
  git = gitIn(root);
  git("init", "-q", "-b", "main");
  put(".factory/config.yml", CONFIG);
  put("runner.mjs", 'const files = process.argv.slice(2); if (!files.length) { console.log("NO TESTS"); process.exit(1); }\nfor (const f of files) await import("./" + f);\n');
  put("add.mjs", "export const add = () => 0;\n");
  put("docs/readme.md", "docs\n");
  commit("app");
  git("checkout", "-q", "-b", "feat/add");
  put("openspec/changes/add-numbers/proposal.md", "Issue: #1\n");
  put("openspec/changes/add-numbers/specs/math/spec.md", SPEC);
  put("src/add.check.mjs", TEST.replace("./add.mjs", "../add.mjs"));
  commit("test: scenarios for add-numbers (#1)");
  put("add.mjs", "export const add = (a, b) => a + b;\n");
  commit("feat: add numbers (#1)");
}, 60_000);
afterEach(() => {
  try {
    git("worktree", "prune");
  } catch {}
  rmSync(root, { recursive: true, force: true });
}, 60_000);

describe("runGates on a real branch", { timeout: 120_000 }, () => {
  it("passes a test-first branch end to end, including the red check", () => {
    const r = runGates(root);
    expect(r).toMatchObject({
      change: "add-numbers",
      testFiles: ["src/add.check.mjs"],
      guard: "pass",
      red: "pass (tests fail before implementation)",
      green: "pass",
      gate: "pass",
      coverage: "1/1 scenarios have a test with their title",
    });
    expect(passed(r)).toBe(true);
  });

  it("fails a branch that edits the tests after the tests commit", () => {
    put("src/add.check.mjs", "// weakened\n");
    commit("fix: make it pass");
    const r = runGates(root, { red: false });
    expect(r.guard).toMatch(/^fail \(tests changed after [0-9a-f]{7}: src\/add\.check\.mjs\)/);
    expect(passed(r)).toBe(false);
  });

  it("fails protected paths anywhere on the branch", () => {
    put("docs/readme.md", "changed\n");
    commit("docs: sneak");
    expect(runGates(root, { red: false }).guard).toBe("fail (protected: docs/readme.md)");
  });

  it("fails tests that already pass on the tests commit", () => {
    git("checkout", "-q", "main");
    git("checkout", "-q", "-b", "feat/late");
    put("add.mjs", "export const add = (a, b) => a + b;\n");
    commit("feat: code first");
    put("openspec/changes/add-numbers/specs/math/spec.md", SPEC);
    put("src/add.check.mjs", TEST.replace("./add.mjs", "../add.mjs"));
    commit("test: tests after the code");
    expect(runGates(root).red).toBe("fail (tests already pass without the implementation)");
  });

  it("fails without a test commit, a covered scenario or a passing check", () => {
    git("checkout", "-q", "main");
    git("checkout", "-q", "-b", "feat/no-tests");
    put("add.mjs", "export const add = (a, b) => a + b;\n");
    commit("feat: no tests");
    const none = runGates(root);
    expect(none.testsSha).toBeUndefined();
    expect(passed(none)).toBe(false);
    expect(evidence(none)).toMatch(/fail \(no `test:` commit on the branch\)/);

    git("checkout", "-q", "feat/add");
    put("openspec/changes/add-numbers/specs/math/spec.md", SPEC + "\n#### Scenario: subtracts\n- **WHEN** x\n- **THEN** y\n");
    put(".factory/config.yml", CONFIG.replace('check: "node -e 0"', 'check: "node -e process.exit(3)"'));
    commit("chore: more");
    const r = runGates(root, { red: false });
    expect(r.coverage).toBe("fail (1/2 scenarios have a test with their title)");
    expect(r.gate).toBe("fail (`node -e process.exit(3)`)");
  });

  // PulsePath #129: a review fix added a test commit, and the gates then saw only the new tests.
  describe("a fix round that adds tests", () => {
    const SUB = 'import { sub } from "../sub.mjs";\n// test("subtracts two numbers")\nif (sub(3, 1) !== 2) process.exit(1);\n';
    const addScenario = () => {
      put("openspec/changes/add-numbers/specs/math/spec.md", SPEC + "\n#### Scenario: subtracts two numbers\n- **WHEN** 1 is taken from 3\n- **THEN** the result is 2\n");
      put("src/sub.check.mjs", SUB);
      put("sub.mjs", "export const sub = () => 0;\n");
    };

    it("counts every test commit: coverage, red on each commit, guard from the last commit per file", () => {
      addScenario();
      commit("test: subtraction (review fix, #1)");
      put("sub.mjs", "export const sub = (a, b) => a - b;\n");
      commit("fix: subtract (#1)");
      const r = runGates(root);
      expect(r.testCommits).toHaveLength(2);
      expect(r.testFiles).toEqual(["src/add.check.mjs", "src/sub.check.mjs"]);
      expect(r).toMatchObject({ guard: "pass", green: "pass", red: "pass (tests fail before implementation, 2 test commits)", coverage: "2/2 scenarios have a test with their title" });
      expect(evidence(r)).toMatch(/commits [0-9a-f]{7}, [0-9a-f]{7} \(the later ones from fix rounds\)/);
      expect(passed(r)).toBe(true);
    });

    it("fails a fix round's tests that were committed after their fix", () => {
      put("sub.mjs", "export const sub = (a, b) => a - b;\n");
      commit("fix: subtract first (#1)");
      addScenario();
      put("sub.mjs", "export const sub = (a, b) => a - b;\n");
      commit("test: subtraction afterwards (#1)");
      const late = git("rev-parse", "--short=7", "HEAD");
      expect(runGates(root).red).toBe(`fail (tests already pass without the implementation, test commit ${late})`);
    });

    it("still guards the first commit's files after a later test commit", () => {
      addScenario();
      commit("test: subtraction (#1)");
      put("src/add.check.mjs", "// weakened\n");
      put("sub.mjs", "export const sub = (a, b) => a - b;\n");
      commit("fix: both");
      expect(runGates(root, { red: false }).guard).toMatch(/^fail \(tests changed after [0-9a-f]{7}: src\/add\.check\.mjs\)$/);
    });
  });

  it("records every fresh run on the branch, so a laptop build's retries reach the PR", () => {
    put("add.mjs", "export const add = (a, b) => a - b;\n");
    commit("refactor: a bug");
    const failing = runGates(root, { red: false });
    expect(failing.attempts).toEqual({ runs: 1, failed: 1, first_pass_run: null, failed_gates: ["green"], minutes: expect.any(Number) });
    put("add.mjs", "export const add = (a, b) => a + b;\n");
    commit("fix: add again");
    const ok = runGates(root, { red: false });
    expect(ok.attempts).toMatchObject({ runs: 2, failed: 1, first_pass_run: 2, failed_gates: ["green"] });
    // A reused result is not a new run.
    expect(runGates(root, { red: false }).attempts.runs).toBe(2);
    const text = evidence(ok);
    expect(text).toMatch(/Gates runs on this branch: 2 \(1 failed, first passing run: 2\)\. Failed gates: green\./);
    expect(text).toMatch(/<!-- factory-gates \{"runs":2,"failed":1,"first_pass_run":2,"failed_gates":\["green"\]/);
  });

  it("says a branch passed on its first gates run", () => {
    expect(evidence(runGates(root, { red: false }))).toMatch(/Gates runs on this branch: 1, passed on the first run\./);
  });

  it("refuses uncommitted work", () => {
    put("add.mjs", "dirty\n");
    expect(() => runGates(root)).toThrow(/uncommitted changes/);
  });

  it("reuses a passing run on the same commit, but not with --rerun or when red was skipped", () => {
    const first = runGates(root, { red: false });
    expect(first.reused).toBeUndefined();
    const again = runGates(root, { red: false });
    expect(again.reused).toEqual(expect.any(String));
    expect({ ...again, reused: undefined }).toEqual({ ...first, reused: undefined });
    expect(runGates(root, { red: false, rerun: true }).reused).toBeUndefined();
    const withRed = runGates(root);
    expect(withRed.reused).toBeUndefined();
    expect(withRed.red).toBe("pass (tests fail before implementation)");
    expect(runGates(root).reused).toEqual(expect.any(String));
    expect(evidence(runGates(root))).toMatch(/Reused the gates run of .* on this commit/);
    put("add.mjs", "export const add = (a, b) => b + a;\n");
    commit("refactor");
    expect(runGates(root, { red: false }).reused).toBeUndefined();
  });

  it("states the scope in the evidence; a change with a new capability is risk-high and runs in full", () => {
    expect(runGates(root, { red: false }).scope).toBe("full (scope off)");
    put(".factory/config.yml", `${CONFIG}scope: { enabled: true, check: "node -e 0", build: "node -e 0" }\n`);
    commit("chore: scope on");
    const r = runGates(root, { red: false });
    expect(r.scope).toBe("full (risk high (new capability math))");
    expect(evidence(r)).toMatch(/Check and build: full \(risk high/);
  });
});

describe("prepareWorktree", { timeout: 60_000 }, () => {
  // 1 Dec 2026: removing the red worktree followed the .factory/core junction and deleted its target.
  it("a full run with red leaves the app's node_modules and factory core intact", () => {
    put(".gitignore", "node_modules/\n.factory/core/\n");
    commit("chore: ignore installed files");
    put("node_modules/x/index.js", "keep\n");
    put(".factory/core/marker.txt", "keep\n");
    const r = runGates(root);
    expect(r.red).toBe("pass (tests fail before implementation)");
    expect(readFileSync(join(root, "node_modules/x/index.js"), "utf8")).toBe("keep\n");
    expect(readFileSync(join(root, ".factory/core/marker.txt"), "utf8")).toBe("keep\n");
  });

  it("unlinkLinks removes a link but never its target", () => {
    const target = mkdtempSync(join(tmpdir(), "target-"));
    const holder = mkdtempSync(join(tmpdir(), "holder-"));
    try {
      writeFileSync(join(target, "keep.txt"), "keep");
      symlinkSync(target, join(holder, "link"), "junction");
      expect(unlinkLinks([join(holder, "link")])).toBe(true);
      expect(existsSync(join(holder, "link"))).toBe(false);
      expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
    } finally {
      rmSync(holder, { recursive: true, force: true });
      rmSync(target, { recursive: true, force: true });
    }
  });

  it("links node_modules and the factory core and copies local.properties into the red worktree", () => {
    const wt = mkdtempSync(join(tmpdir(), "wt-"));
    try {
      put("node_modules/x/index.js", "");
      put(".factory/core/packs/p/run.sh", "echo run");
      put("local.properties", "sdk.dir=/sdk\n");
      mkdirSync(join(wt, ".factory"), { recursive: true });
      prepareWorktree(root, wt);
      expect(existsSync(join(wt, "node_modules/x/index.js"))).toBe(true);
      expect(readFileSync(join(wt, ".factory/core/packs/p/run.sh"), "utf8")).toBe("echo run");
      expect(readFileSync(join(wt, "local.properties"), "utf8")).toBe("sdk.dir=/sdk\n");
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  it("refuses to run when the test command needs a missing factory core", () => {
    put(".factory/config.yml", CONFIG.replace('run: "node runner.mjs"', 'run: "bash .factory/core/packs/p/run.sh"'));
    commit("chore: gradle-style runner");
    expect(() => runGates(root)).toThrow(/run npm run factory:core/);
  });
});

describe("helpers", { timeout: 60_000 }, () => {
  it("finds the newest test commit and the archived change", () => {
    const base = git("merge-base", "main", "HEAD");
    expect(findTestsCommit(git, base)).toBe(git("rev-parse", "HEAD~1"));
    git("mv", "openspec/changes/add-numbers", "openspec/changes/archive-tmp");
    mkdirSync(join(root, "openspec/changes/archive"), { recursive: true });
    git("mv", "openspec/changes/archive-tmp", "openspec/changes/archive/2026-12-01-add-numbers");
    commit("chore: archive");
    expect(resolveChange(root, git, base)).toBe("archive/2026-12-01-add-numbers");
    expect(resolveChange(root, git, base, "add-numbers")).toBe("archive/2026-12-01-add-numbers");
  });

  it("parses metrics and writes them as factory-metrics lines the control pane reads", () => {
    const m = parseMetrics("test-writer=29677/27741,developer=50000/600000");
    expect(m).toEqual([
      { agent: "test-writer", tokens: 29677, duration_ms: 27741 },
      { agent: "developer", tokens: 50000, duration_ms: 600000 },
    ]);
    const text = evidence({ testsSha: "a".repeat(40), guard: "pass", number: 7 }, m);
    expect(text).toMatch(/<!-- factory-metrics \{"agent":"developer".*"provider":"claude-local".*"number":7/);
    expect(text).toMatch(/\*\*developer\*\* · claude-local · subscription · 50000 tokens · 10 min/);
  });
});
