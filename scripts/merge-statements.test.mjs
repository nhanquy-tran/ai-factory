import { describe, expect, it } from "vitest";
import { keepBoth } from "./resolve-append-conflicts.mjs";

const conflict = (ours, base, theirs) => ["<<<<<<< HEAD", ...ours, "||||||| base", ...base, "=======", ...theirs, ">>>>>>> main"].join("\n");

describe("keepBoth merges import/export statements per module", () => {
  it("keeps a name each side added to one export, once (mycrm #216)", () => {
    const text = conflict(
      ['export { applyAiValue, NotAdmittedError } from "./ai-value";'],
      ['export { applyAiValue } from "./ai-value";'],
      ['export { listBriefSignals } from "./brief-signals";', 'export type { BriefDealSignal, BriefSignals } from "./brief-signals";', 'export { applyAiValue } from "./ai-value";'],
    );
    expect(keepBoth(text, { additionsOnly: true })).toBe([
      'export { applyAiValue, NotAdmittedError } from "./ai-value";',
      'export { listBriefSignals } from "./brief-signals";',
      'export type { BriefDealSignal, BriefSignals } from "./brief-signals";',
    ].join("\n"));
  });

  it("merges names both sides added to one import, keeping the multi-line form (mycrm #228)", () => {
    const text = conflict(
      ["import {", "  createApiClient,", "  createFactsApi,", "  createRecordsApi,", '} from "./api";'],
      ['import { createApiClient, createRecordsApi } from "./api";'],
      ['import { createApiClient, createAutonomyApi, createRecordsApi } from "./api";'],
    );
    expect(keepBoth(text, { additionsOnly: true })).toBe(
      ["import {", "  createApiClient,", "  createAutonomyApi,", "  createFactsApi,", "  createRecordsApi,", '} from "./api";'].join("\n"),
    );
  });

  it("keeps the code each side added after the shared import, and both blocks' closing lines (mycrm #232)", () => {
    const text = conflict(
      ['import { a, b } from "./api";', "", 'describe("brief", () => {', '  it("x", () => {});', "});"],
      ['import { a } from "./api";'],
      ['import { a, c } from "./api";', "", 'describe("autonomy", () => {', '  it("y", () => {});', "});"],
    );
    expect(keepBoth(text, { additionsOnly: true })).toBe([
      'import { a, b, c } from "./api";',
      "", 'describe("brief", () => {', '  it("x", () => {});', "});",
      "", 'describe("autonomy", () => {', '  it("y", () => {});', "});",
    ].join("\n"));
  });

  it("drops a name one side removed and refuses a side that replaced a whole statement", () => {
    const removed = conflict(['import { a, c } from "./x";'], ['import { a, b } from "./x";'], ['import { a, b, d } from "./x";']);
    expect(keepBoth(removed, { additionsOnly: true })).toBe('import { a, c, d } from "./x";');
    const replaced = conflict(['export * from "./c";'], ['export * from "./a";'], ['export * from "./a";', 'export * from "./b";']);
    expect(keepBoth(replaced, { additionsOnly: true })).toBeNull();
  });

  it("leaves code that is not an import or export to the existing rules", () => {
    const code = conflict(["const a = 2;"], ["const a = 1;"], ["const a = 3;"]);
    expect(keepBoth(code, { additionsOnly: true })).toBeNull();
  });
});
