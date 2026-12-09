import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve("scripts/factory-eval.mjs");
let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const coverage = (...tests) => execFileSync(process.execPath, [script, "coverage", "c", ...tests], { cwd: root, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" } });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-eval-"));
  put(
    "openspec/changes/c/specs/cap/spec.md",
    "## MODIFIED Requirements\n\n### Requirement: R\nThe system SHALL do it.\n\n#### Scenario: New behaviour\nFile: `src/new.test.ts`\n- **WHEN** x\n- **THEN** y\n\n#### Scenario: Old behaviour kept\nFile: `src/old.test.ts`\n- **WHEN** x\n- **THEN** y\n",
  );
  put("src/new.test.ts", 'it("New behaviour", () => {});\n');
  put("src/old.test.ts", 'it("Old behaviour kept", () => {});\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("factory-eval coverage", () => {
  it("counts an unchanged scenario whose test exists in the file the spec names", () => {
    expect(coverage("src/new.test.ts")).toContain("2/2 scenarios have a test with their title");
  });

  it("still reports a scenario with no test anywhere", () => {
    put("src/old.test.ts", 'it("something else", () => {});\n');
    const out = coverage("src/new.test.ts");
    expect(out).toContain("1/2 scenarios");
    expect(out).toContain("- missing: Old behaviour kept");
  });

  it("reads Kotlin test names (backtick functions and @DisplayName) when the app's pattern names .kt files", () => {
    put(
      "openspec/changes/c/specs/cap/spec.md",
      "## ADDED Requirements\n\n### Requirement: R\nThe system SHALL do it.\n\n#### Scenario: Weekly load rises by at most ten percent\nFile: `app/src/test/kotlin/RoadmapTest.kt`\n- **WHEN** x\n- **THEN** y\n\n#### Scenario: Missing heart rate is skipped\n- **WHEN** x\n- **THEN** y\n",
    );
    put("app/src/test/kotlin/RoadmapTest.kt", 'class RoadmapTest {\n  @Test fun `weekly load rises by at most ten percent`() {}\n}\n');
    put("app/src/test/kotlin/HrTest.kt", 'class HrTest {\n  @Test @DisplayName("Missing heart rate is skipped") fun skipsMissing() {}\n}\n');
    const out = execFileSync(process.execPath, [script, "coverage", "c", "app/src/test/kotlin/HrTest.kt"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: "", FC_TEST_PATTERN: "(^|/)src/test/(.*/)?[^/]*Test\\.kt$" },
    });
    expect(out).toContain("2/2 scenarios have a test with their title");
  });
});

// mycrm #263: a MODIFIED scenario from another capability had no test; the test writer now gets the full list.
describe("factory-eval scenarios", () => {
  it("lists every scenario with its capability, across capabilities", () => {
    put("openspec/changes/c/specs/evidence/spec.md", "## MODIFIED Requirements\n\n### Requirement: EVD-71 Upload\nThe system SHALL keep it.\n\n#### Scenario: Upload is rolled back on failure\n- **WHEN** x\n- **THEN** y\n");
    const out = execFileSync(process.execPath, [script, "scenarios", "c"], { cwd: root, encoding: "utf8" });
    expect(out.split("\n").filter(Boolean).sort()).toEqual(["- cap: New behaviour", "- cap: Old behaviour kept", "- evidence: Upload is rolled back on failure"]);
  });
});

// PulsePath #81, 1 Dec 2026: a MODIFIED requirement restates its old scenarios without `File:` lines; their tests
// live in files the change does not touch, so the gate reported them missing.
describe("factory-eval coverage of a MODIFIED requirement without File: lines", { timeout: 60_000 }, () => {
  const STEPS = "- **WHEN** back is pressed\n- **THEN** Body shows\n";
  const req = (scenarios) => `### Requirement: SHELL-15 Leaving Goals\nThe system SHALL return.\n\n${scenarios}`;
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  let base;
  beforeEach(() => {
    rmSync(join(root, "openspec"), { recursive: true, force: true });
    rmSync(join(root, "src"), { recursive: true, force: true });
    git("init", "-q");
    put("openspec/specs/shell/spec.md", `## Requirements\n\n${req(`#### Scenario: Back returns to Body\n${STEPS}`)}`);
    put("src/old.test.ts", 'it("Back returns to Body", () => {});\n');
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@e", "commit", "-qm", "base");
    base = git("rev-parse", "HEAD");
    put("src/new.test.ts", 'it("Second back does nothing", () => {});\n');
    git("add", "-A");
  });
  const change = (scenarios) => put("openspec/changes/c/specs/shell/spec.md", `## MODIFIED Requirements\n\n${req(scenarios)}`);
  const run = (...tests) => execFileSync(process.execPath, [script, "coverage", "c", ...tests], { cwd: root, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "", FC_COVERAGE_BASE: base, FC_PACKS: "" } });

  it("accepts an unchanged restated scenario tested elsewhere in the repo", () => {
    change(`#### Scenario: Back returns to Body\n${STEPS}\n#### Scenario: Second back does nothing\n- **WHEN** back twice\n- **THEN** nothing\n`);
    expect(run("src/new.test.ts")).toContain("2/2 scenarios");
  });

  it("still needs a test in the change for new scenarios", () => {
    change(`#### Scenario: Back returns to Body\n${STEPS}\n#### Scenario: Second back does nothing\n- **WHEN** back twice\n- **THEN** nothing\n`);
    expect(run()).toContain("- missing: Second back does nothing");
  });

  it("treats a restated scenario with changed steps as new", () => {
    change(`#### Scenario: Back returns to Body\n- **WHEN** back is pressed\n- **THEN** Today shows\n`);
    expect(run("src/new.test.ts")).toContain("- missing: Back returns to Body");
  });
});

describe("namedTestFiles", () => {
  it("finds test paths in prose with the default and a Kotlin pattern", async () => {
    const { namedTestFiles, testPattern } = await import("./app-env.mjs");
    const saved = process.env.FC_TEST_PATTERN;
    delete process.env.FC_TEST_PATTERN;
    expect(testPattern().test("src/latest.ts")).toBe(false);
    expect(testPattern().test("src/x.test.ts")).toBe(true);
    if (saved !== undefined) process.env.FC_TEST_PATTERN = saved;
    expect(namedTestFiles("1.1 Write `apps/web/src/lib/x.test.ts`. Then x.spec.tsx.")).toEqual(["apps/web/src/lib/x.test.ts", "x.spec.tsx"]);
    expect(namedTestFiles("Write app/src/test/kotlin/RoadmapTest.kt and app/src/main/kotlin/Roadmap.kt", /(^|\/)src\/test\/(.*\/)?[^/]*Test\.kt$/)).toEqual(["app/src/test/kotlin/RoadmapTest.kt"]);
  });
});
