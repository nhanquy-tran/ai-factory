#!/usr/bin/env node
// Verdict of the "tests fail before implementation" check, shared by the build and the local gates.
// A test that imports code the build has not written yet (missing module or export) fails for the right reason:
// that is red, not "tests do not run" (mycrm #161, #165). Other load errors (tests.no_run) still fail the check.
//   node red-verdict.mjs <exit code of the test run> <log file>   prints the result, e.g. "pass (...)"
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MISSING_CODE = /Failed to resolve import|Cannot find module|does not provide an export named|Failed to load url|is not exported by|has no exported member|Module not found/;

export function redVerdict({ passed, out: raw = "", noRun = "" }) {
  if (passed) return { ok: false, text: "fail (tests already pass without the implementation)" };
  // CI output is coloured: a colour code before "Tests" hid the summary line (mycrm #251).
  const out = raw.replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, "");
  const lines = out.split("\n");
  const missing = lines.some((l) => MISSING_CODE.test(l));
  const rest = lines.filter((l) => !MISSING_CODE.test(l)).join("\n");
  // A load error counts only when a file did not load, or no test ran: a SyntaxError thrown inside a test that ran
  // (`res.json()` on a 404 page) is an ordinary red failure (mycrm #231).
  const fileDidNotLoad = /^\s*FAIL\s.*\[\s*[^\]\s]+\s*\]\s*$|Failed to load|No test files found|Transform failed/m.test(rest);
  const testsRan = /^\s*Tests\s+.*\b\d+\s+(failed|passed)/m.test(out);
  if (noRun && new RegExp(noRun).test(rest) && (fileDidNotLoad || !testsRan)) return { ok: false, text: "fail (tests do not run, see the run log)" };
  return { ok: true, text: missing ? "pass (tests fail before implementation: they import code the build has not written yet)" : "pass (tests fail before implementation)" };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [code, file] = process.argv.slice(2);
  console.log(redVerdict({ passed: code === "0", out: readFileSync(file, "utf8"), noRun: process.env.FC_TEST_NO_RUN || "" }).text);
}
