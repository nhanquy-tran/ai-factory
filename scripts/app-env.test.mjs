import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readText } from "./app-env.mjs";
import { requirementIds } from "./trace-check.mjs";

// A Windows checkout has CRLF files; the spec regexes use `.`, which stops at `\r` (local gates on PulsePath, 1 Dec 2026).
describe("readText", () => {
  it("gives LF text, so spec headings parse the same on a Windows checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "crlf-"));
    const file = join(dir, "spec.md");
    writeFileSync(file, "### Requirement: GOAL-06 Form\r\nx\r\n#### Scenario: Loading\r\n");
    try {
      expect(readText(file)).toBe("### Requirement: GOAL-06 Form\nx\n#### Scenario: Loading\n");
      expect(requirementIds(readText(file), "[A-Z]+-\\d{2,}")).toEqual(["GOAL-06"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
