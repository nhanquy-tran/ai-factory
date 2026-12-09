#!/usr/bin/env node
// Numbered migrations (0001_name.sql): every file is named NNNN_snake_case.sql, no two share a number, and every
// new file is numbered above the highest one on main.
//   node migration-numbers.mjs <files on the PR> <files on main> <added files>   (each comma-separated)
const NAMED = /^(\d{4})_[a-z0-9_]+\.sql$/;
const base = (f) => f.split("/").pop();

export const next = (latest) => String(Number(latest) + 1).padStart(4, "0");

export function numberFindings({ all, main, added }) {
  const out = [];
  const files = all.map(base).filter((f) => f.endsWith(".sql"));
  for (const f of files) if (!NAMED.test(f)) out.push(`${f}: name it NNNN_snake_case.sql (e.g. 0007_add_contacts.sql)`);
  const nums = files.filter((f) => NAMED.test(f)).map((f) => f.slice(0, 4));
  for (const n of new Set(nums.filter((n, i) => nums.indexOf(n) !== i))) out.push(`number ${n} is used twice`);
  const latest = main.map(base).filter((f) => NAMED.test(f)).map((f) => f.slice(0, 4)).sort().pop() ?? "0000";
  for (const f of added.map(base)) {
    if (NAMED.test(f) && f.slice(0, 4) <= latest) out.push(`${f}: number must be above the latest on main (${latest}); use ${next(latest)}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const [all, main, added] = process.argv.slice(2, 5).map((s) => (s || "").split(",").filter(Boolean));
  const found = numberFindings({ all, main, added });
  for (const f of found) console.log(`::error::${f}`);
  process.exit(found.length ? 1 : 0);
}
