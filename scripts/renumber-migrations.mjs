#!/usr/bin/env node
// With database builds running in parallel, a factory PR's new migration can end up not newer than main once another
// database PR merges. Sync renames the PR's new migrations above main's latest, in their order: numbered files
// (0007_name.sql) get the next numbers, timestamped ones (20261209101500_name.sql) the next seconds after main and now.
//   node renumber-migrations.mjs <migrations dir> <main ref> <branch ref>   prints "from to" per rename
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const SEQ = /^(\d{4})_(.+\.sql)$/;
const STAMP = /^(\d{14})_(.+\.sql)$/;
const base = (f) => f.split("/").pop();
const stampOf = (d) => d.toISOString().replace(/\D/g, "").slice(0, 14);

export function renames({ main = [], added = [], now = new Date() }) {
  const out = [];
  const names = main.map(base);
  for (const [re, width] of [[SEQ, 4], [STAMP, 14]]) {
    const latest = names.filter((f) => re.test(f)).map((f) => re.exec(f)[1]).sort().pop();
    const mine = added.filter((f) => re.test(base(f))).sort((a, b) => (base(a) < base(b) ? -1 : 1));
    if (!latest || !mine.some((f) => re.exec(base(f))[1] <= latest)) continue;
    let next = BigInt(latest) + 1n;
    if (width === 14 && BigInt(stampOf(now)) > next) next = BigInt(stampOf(now));
    for (const f of mine) {
      const [, , rest] = re.exec(base(f));
      const to = `${f.slice(0, f.length - base(f).length)}${String(next++).padStart(width, "0")}_${rest}`;
      if (to !== f) out.push([f, to]);
    }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, mainRef, branchRef] = process.argv.slice(2);
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 24 }).split("\n").filter(Boolean);
  const main = git("ls-tree", "--name-only", mainRef, `${dir.replace(/\/$/, "")}/`);
  const added = git("diff", "--name-only", "--diff-filter=A", `${mainRef}...${branchRef}`, "--", dir);
  for (const [from, to] of renames({ main, added })) console.log(`${from} ${to}`);
}
