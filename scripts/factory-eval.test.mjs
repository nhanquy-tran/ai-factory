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
