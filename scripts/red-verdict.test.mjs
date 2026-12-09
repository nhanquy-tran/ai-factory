import { describe, expect, it } from "vitest";
import { redVerdict } from "./red-verdict.mjs";

const noRun = "No test files found|SyntaxError|Transform failed";

describe("redVerdict", () => {
  it("counts a test that imports code not written yet as red (mycrm #161, #165)", () => {
    const out = "FAIL src/deals.test.ts\nSyntaxError: The requested module './deals' does not provide an export named 'createDeal'";
    expect(redVerdict({ passed: false, out, noRun })).toEqual({ ok: true, text: "pass (tests fail before implementation: they import code the build has not written yet)" });
    expect(redVerdict({ passed: false, out: "Error: Failed to resolve import \"./onboarding\" from \"src/a.test.ts\"", noRun }).ok).toBe(true);
  });

  it("still fails tests that cannot load for another reason, or already pass", () => {
    expect(redVerdict({ passed: false, out: "SyntaxError: Unexpected token '}'", noRun })).toEqual({ ok: false, text: "fail (tests do not run, see the run log)" });
    expect(redVerdict({ passed: false, out: "No test files found, exiting with code 1", noRun }).ok).toBe(false);
    expect(redVerdict({ passed: true, out: "", noRun }).text).toBe("fail (tests already pass without the implementation)");
  });

  it("passes an ordinary failing test", () => {
    expect(redVerdict({ passed: false, out: "AssertionError: expected 1 to be 2", noRun })).toEqual({ ok: true, text: "pass (tests fail before implementation)" });
  });

  it("counts a SyntaxError thrown inside tests that ran as red (mycrm #231)", () => {
    const out = [
      " FAIL  src/routes.test.ts > facts > MEM-21 rejects a bad asOf",
      "SyntaxError: Unexpected token 'N', \"Not Found\" is not valid JSON",
      " Test Files  6 failed | 1 passed (7)",
      "      Tests  12 failed | 3 passed (15)",
    ].join(String.fromCharCode(10));
    expect(redVerdict({ passed: false, out, noRun }).ok).toBe(true);
  });

  it("still fails when a file did not load, even if other files ran", () => {
    const out = [" FAIL  src/a.test.ts [ src/a.test.ts ]", "SyntaxError: Unexpected token '}'", "      Tests  2 failed (2)"].join(String.fromCharCode(10));
    expect(redVerdict({ passed: false, out, noRun }).ok).toBe(false);
  });

  it("reads vitest's coloured CI output (mycrm #251)", () => {
    const e = "\u001b";
    const ran = [
      `${e}[41m${e}[1m FAIL ${e}[22m${e}[49m ${e}[30m${e}[46m api ${e}[49m${e}[39m src/describe.db.test.ts${e}[2m > ${e}[22mCUS-21 stores a proposal`,
      `${e}[31m${e}[1mSyntaxError${e}[22m: Unexpected non-whitespace character after JSON at position 4${e}[39m`,
      `${e}[2m      Tests ${e}[22m ${e}[1m${e}[31m11 failed${e}[39m${e}[22m${e}[2m | ${e}[22m${e}[1m${e}[32m1 passed${e}[39m${e}[22m${e}[90m (12)${e}[39m`,
    ].join("\n");
    expect(redVerdict({ passed: false, out: ran, noRun }).ok).toBe(true);
    const notLoaded = [`${e}[41m${e}[1m FAIL ${e}[22m${e}[49m ${e}[30m${e}[46m api ${e}[49m${e}[39m src/a.test.ts ${e}[2m[ src/a.test.ts ]${e}[22m`, "SyntaxError: Unexpected token '}'", "      Tests  2 failed (2)"].join("\n");
    expect(redVerdict({ passed: false, out: notLoaded, noRun }).ok).toBe(false);
  });
});
