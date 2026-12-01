import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requirementIds, traceCheck } from "./trace-check.mjs";

const ID = "[A-Z]+-\\d{2,}";
const KT_TESTS = /\/src\/test\/.*\.kt$/;
let root;
const put = (p, t) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const add = () => execFileSync("git", ["add", "-A"], { cwd: root });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "trace-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  put("openspec/specs/body/spec.md", "### Requirement: BODY-01 Weight is shown\nx\n### Requirement: BODY-02 Trend\ny\n");
  put("openspec/changes/next/specs/body/spec.md", "## ADDED Requirements\n### Requirement: BODY-03 Pending\n");
  put("feature/body/src/test/BodyTest.kt", "@Test fun `BODY-01 weight is shown`() {}\n// BODY-020 is a different id\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("traceCheck", () => {
  it("names each main-spec requirement no test mentions; pending deltas are not checked", () => {
    add();
    expect(traceCheck(root, ID, KT_TESTS)).toEqual(["openspec/specs/body/spec.md: requirement BODY-02 has no test that names it"]);
    put("feature/body/src/test/TrendTest.kt", "@Test fun `BODY-02 trend`() {}\n");
    add();
    expect(traceCheck(root, ID, KT_TESTS)).toEqual([]);
  });

  it("is off without an id pattern and ignores non-test files", () => {
    put("feature/body/src/main/Body.kt", "// BODY-02\n");
    add();
    expect(traceCheck(root, "", KT_TESTS)).toEqual([]);
    expect(traceCheck(root, ID, KT_TESTS)).toHaveLength(1);
  });

  it("reads ids only from requirement headings", () => {
    expect(requirementIds("### Requirement: TODAY-05 Plan\nsee SHELL-14\n### Requirement: Untagged\n", ID)).toEqual(["TODAY-05"]);
  });
});
