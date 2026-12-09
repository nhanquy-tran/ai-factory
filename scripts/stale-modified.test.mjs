import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkModified, droppedLines, requirementBlocks } from "./stale-modified.mjs";

const MAIN = "openspec/specs/evidence/spec.md";
const DELTA = "openspec/changes/c/specs/evidence/spec.md";
const req = (body) => `# evidence\n\n## Purpose\nP.\n\n## Requirements\n\n### Requirement: EVD-71 Upload\n${body}\n\n#### Scenario: Upload works\n- **WHEN** x\n- **THEN** y\n`;
const modified = (body) => `## MODIFIED Requirements\n\n### Requirement: EVD-71 Upload\n${body}\n\n#### Scenario: Upload works\n- **WHEN** x\n- **THEN** y\n`;

let root;
const put = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const commit = (msg) => {
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["commit", "-qm", msg], { cwd: root });
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stale-modified-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "t@t"], { cwd: root });
  execFileSync("git", ["config", "user.name", "t"], { cwd: root });
  put(MAIN, req("The system SHALL store uploads."));
  commit("main");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("checkModified", { timeout: 30000 }, () => {
  it("passes a MODIFIED requirement written against main's current text", () => {
    put(DELTA, modified("The system SHALL store uploads and roll back on failure."));
    commit("spec");
    expect(checkModified({ root, change: "c" }).stale).toEqual([]);
  });

  // mycrm #263: #184 added custom.<key> rules to EVD-71 after this change's spec merged; archiving dropped them.
  it("flags a requirement that main changed after the delta was written", () => {
    put(DELTA, modified("The system SHALL store uploads and roll back on failure."));
    commit("spec");
    put(MAIN, req("The system SHALL store uploads.\nCustom fields MUST use custom.<key>."));
    commit("#184");
    const r = checkModified({ root, change: "c" });
    expect(r.stale).toEqual([{ cap: "evidence", name: "EVD-71 Upload" }]);
    expect(r.dropped.map((d) => d.line)).toContain("Custom fields MUST use custom.<key>.");
  });

  // mycrm #267: the MODIFIED block loosened main's wording; not stale, but the dropped sentence is reported.
  it("reports lines of main's requirement that the MODIFIED block drops", () => {
    put(MAIN, req("The system SHALL store uploads.\nKeys MUST NOT appear in the system prompt."));
    commit("main 2");
    put(DELTA, modified("The system SHALL store uploads."));
    commit("spec");
    const r = checkModified({ root, change: "c" });
    expect(r.stale).toEqual([]);
    expect(r.dropped).toEqual([{ cap: "evidence", name: "EVD-71 Upload", line: "Keys MUST NOT appear in the system prompt." }]);
  });

  it("ignores ADDED requirements and capabilities without a main spec", () => {
    put("openspec/changes/c/specs/newcap/spec.md", "## ADDED Requirements\n\n### Requirement: NEW-1 X\nThe system SHALL x.\n");
    commit("spec");
    expect(checkModified({ root, change: "c" })).toEqual({ stale: [], dropped: [] });
  });
});

describe("helpers", () => {
  it("splits requirements and ignores bold and spacing when comparing lines", () => {
    const b = requirementBlocks(req("A."));
    expect(b.get("evd-71 upload")).toEqual(["A.", "#### Scenario: Upload works", "- **WHEN** x", "- **THEN** y"]);
    expect(droppedLines(["- **WHEN** x", "B."], ["- WHEN  x"])).toEqual(["B."]);
  });
});
