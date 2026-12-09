#!/usr/bin/env node
// Decides whether the debugger's edits to the test writer's tests are harmless: no assertion line removed or
// changed, no test case removed, no test file deleted, nothing skipped or focused. Harmless edits (a cleanup order,
// a fixture, a cast, how setup reaches the database) pass the guard without a person; anything else keeps the
// test-arbitrated label. Added assertions are fine: they only make a test stricter.
//   git diff -U0 <tests sha> -- <test files> | node test-diff-check.mjs   prints "harmless" or one reason per line
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ASSERTION = /\bexpect\s*\(|\bassert(\.\w+)?\s*\(|\.should\b|\bt\.(is|not|deepEqual|true|false|throws|snapshot)\s*\(|\bverify\s*\(|\bassertThat\s*\(|\bassert(Equals|True|False|Null|NotNull|Throws)\s*\(/;
const TEST_CASE = /\b(it|test|describe|suite)(\.each\b[^(]*)?\s*\(/;
const SKIP = /\b(it|test|describe|suite)\.(skip|only|todo|fixme)\b|\b(xit|xtest|xdescribe|fit|fdescribe)\s*\(|@Disabled\b|@Ignore\b/;

export function testDiffFindings(diff) {
  const out = [];
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) { file = line.split(" b/").pop(); continue; }
    if (line.startsWith("deleted file mode")) { out.push(`${file}: test file deleted`); continue; }
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    const removed = line.startsWith("-");
    const added = line.startsWith("+");
    if (!removed && !added) continue;
    const code = line.slice(1).replace(/\/\/.*$/, "");
    if (removed && ASSERTION.test(code)) out.push(`${file}: assertion removed or changed: ${line.slice(1).trim().slice(0, 120)}`);
    else if (removed && TEST_CASE.test(code)) out.push(`${file}: test case removed or renamed: ${line.slice(1).trim().slice(0, 120)}`);
    if (added && SKIP.test(code)) out.push(`${file}: test skipped or focused: ${line.slice(1).trim().slice(0, 120)}`);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const found = testDiffFindings(readFileSync(0, "utf8"));
  console.log(found.length ? found.join("\n") : "harmless");
}
