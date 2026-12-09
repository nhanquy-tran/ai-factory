// AI eval gate (decision 0014). The app's eval command runs its golden set and writes
//   { "cases": [ { "suite": "extraction", "id": "mail-001", "tags": ["injection"], "runs": [true, true, true] } ] }
// A case passes only when every run passes (pass^k). A suite passes when its share of passing cases reaches its
// minimum; a case with a must-pass tag (e.g. injection) must always pass. The golden set (JSONL, one case with a
// unique "id" per line) may grow, but removing or changing a case needs the label evals-approved.
// Usage: node eval-gate.mjs gate <results.json>      prints a markdown report; exit 1 when the gate fails
//        node eval-gate.mjs golden <base-ref>        golden-set changes since the base; exit 1 when one is found
// Env: FC_EVAL_MIN_PASS, FC_EVAL_SUITES (JSON { suite: min }), FC_EVAL_MUST_PASS_TAGS, FC_EVAL_GOLDEN.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MARKER = "<!-- factory-eval-gate -->";

export function evaluate(results, { minPass = 0.9, suites = {}, mustPassTags = [] } = {}) {
  const problems = [];
  const cases = Array.isArray(results?.cases) ? results.cases : [];
  if (!cases.length) problems.push("the eval command wrote no cases");
  const passed = (c) => Array.isArray(c.runs) && c.runs.length > 0 && c.runs.every((r) => r === true);
  const bySuite = new Map();
  for (const c of cases) {
    const s = String(c.suite || "default");
    if (!bySuite.has(s)) bySuite.set(s, []);
    bySuite.get(s).push(c);
  }
  const rows = [...bySuite.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([suite, cs]) => {
    const pass = cs.filter(passed).length;
    const rate = pass / cs.length;
    const min = suites[suite] ?? minPass;
    if (rate < min) problems.push(`suite ${suite}: ${pass}/${cs.length} pass^k (${pct(rate)}), below ${pct(min)}`);
    return { suite, pass, total: cs.length, rate, min, failing: cs.filter((c) => !passed(c)).map((c) => c.id) };
  });
  for (const suite of Object.keys(suites)) if (!bySuite.has(suite)) problems.push(`suite ${suite}: no cases ran`);
  for (const c of cases) {
    const tag = (c.tags || []).find((t) => mustPassTags.includes(t));
    if (tag && !passed(c)) problems.push(`${c.suite || "default"}/${c.id}: tagged ${tag}, must pass every run`);
  }
  return { ok: problems.length === 0, rows, problems };
}

const pct = (x) => `${Math.round(x * 1000) / 10}%`;

export function report({ ok, rows, problems }, { mode, runs, runUrl } = {}) {
  return [
    MARKER,
    `**AI evals: ${ok ? "pass" : "FAIL"}** (${mode || "replay"}, ${runs || 1} run(s) per case)`,
    "",
    "| Suite | pass^k | Rate | Minimum | Failing cases |",
    "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.suite} | ${r.pass}/${r.total} | ${pct(r.rate)} | ${pct(r.min)} | ${r.failing.slice(0, 10).join(", ")}${r.failing.length > 10 ? ", ..." : ""} |`),
    ...(problems.length ? ["", ...problems.map((p) => `- ${p}`)] : []),
    ...(runUrl ? ["", `Run: ${runUrl}`] : []),
  ].join("\n");
}

// { id: canonical JSON } for JSONL texts; duplicate or missing ids are findings.
export function parseGolden(files) {
  const cases = {};
  const problems = [];
  for (const { path, text } of files) {
    text.split("\n").forEach((line, i) => {
      if (!line.trim()) return;
      let c;
      try {
        c = JSON.parse(line);
      } catch {
        problems.push(`${path}:${i + 1}: not JSON`);
        return;
      }
      if (!c || typeof c.id !== "string" || !c.id) problems.push(`${path}:${i + 1}: a case needs a string "id"`);
      else if (cases[c.id]) problems.push(`${path}:${i + 1}: duplicate id ${c.id}`);
      else cases[c.id] = JSON.stringify(sortKeys(c));
    });
  }
  return { cases, problems };
}

const sortKeys = (v) =>
  Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;

export function goldenFindings(base, head) {
  const out = [...head.problems];
  for (const [id, json] of Object.entries(base.cases)) {
    if (!(id in head.cases)) out.push(`golden case ${id} was removed`);
    else if (head.cases[id] !== json) out.push(`golden case ${id} was changed`);
  }
  return out;
}

function jsonlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? jsonlFiles(p) : f.endsWith(".jsonl") ? [p.replace(/\\/g, "/")] : [];
  });
}

function goldenAt(ref, dir) {
  let names = [];
  try {
    names = execFileSync("git", ["ls-tree", "-r", "--name-only", ref, "--", dir], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((f) => f.endsWith(".jsonl"));
  } catch {
    return { cases: {}, problems: [] };
  }
  return parseGolden(names.map((path) => ({ path, text: execFileSync("git", ["show", `${ref}:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }) })));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const [cmd, arg] = process.argv.slice(2);
  const golden = process.env.FC_EVAL_GOLDEN || "evals/golden";
  if (cmd === "gate") {
    const results = JSON.parse(readFileSync(arg, "utf8"));
    const r = evaluate(results, {
      minPass: Number(process.env.FC_EVAL_MIN_PASS || 0.9),
      suites: JSON.parse(process.env.FC_EVAL_SUITES || "{}"),
      mustPassTags: (process.env.FC_EVAL_MUST_PASS_TAGS || "").split(",").filter(Boolean),
    });
    console.log(report(r, { mode: process.env.EVAL_MODE, runs: process.env.EVAL_RUNS, runUrl: process.env.RUN_URL }));
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === "golden") {
    const head = parseGolden(jsonlFiles(golden).map((path) => ({ path, text: readFileSync(path, "utf8") })));
    const found = goldenFindings(goldenAt(arg || "origin/main", golden), head);
    for (const f of found) console.log(f);
    console.log(found.length ? `${found.length} golden-set change(s): removing or changing a case needs the label evals-approved.` : `Golden set: ${Object.keys(head.cases).length} case(s), none removed or changed.`);
    process.exit(found.length ? 1 : 0);
  } else {
    console.error("usage: eval-gate.mjs gate <results.json> | golden <base-ref>");
    process.exit(2);
  }
}
