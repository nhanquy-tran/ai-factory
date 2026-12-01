// Requirement-to-test tracing (from PulsePath's traceCheck): every requirement ID in the main specs
// (`### Requirement: BODY-01 <title>` in openspec/specs/**/spec.md) appears in at least one test file, usually
// in the test name. Delta specs in open changes are pending and not checked. Off unless traceability.id is set.
// Usage: FC_TRACE_ID='[A-Z]+-\d{2,}' FC_TEST_PATTERN='...' node trace-check.mjs [root]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureAppEnv } from "./app-config.mjs";
import { readText, testPattern } from "./app-env.mjs";

export function requirementIds(specText, idPattern) {
  const re = new RegExp(`^###\\s+Requirement:\\s+(${idPattern})\\b`, "gm");
  return [...specText.matchAll(re)].map((m) => m[1]);
}

export function untraced({ specs, tests, idPattern }) {
  const ids = [...new Set(specs.flatMap((s) => requirementIds(s.text, idPattern).map((id) => ({ id, file: s.file }))).map((x) => JSON.stringify(x)))].map((s) => JSON.parse(s));
  const all = tests.join("\n");
  return ids.filter(({ id }) => !new RegExp(`(^|[^A-Za-z0-9-])${id}([^0-9]|$)`, "m").test(all));
}

export function traceCheck(root = ".", idPattern = process.env.FC_TRACE_ID || "", pattern = testPattern()) {
  if (!idPattern) return [];
  const specsDir = join(root, "openspec/specs");
  const specs = existsSync(specsDir)
    ? readdirSync(specsDir).filter((c) => existsSync(join(specsDir, c, "spec.md"))).map((c) => ({ file: `openspec/specs/${c}/spec.md`, text: readText(join(specsDir, c, "spec.md")) }))
    : [];
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((f) => f && pattern.test(f));
  const tests = files.map((f) => readText(join(root, f)));
  return untraced({ specs, tests, idPattern }).map(({ id, file }) => `${file}: requirement ${id} has no test that names it`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const loaded = await ensureAppEnv(process.argv[2] ?? ".");
  if (loaded.warning) console.error(loaded.warning);
  const problems = traceCheck(process.argv[2] ?? ".");
  for (const p of problems) console.error(`trace: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
