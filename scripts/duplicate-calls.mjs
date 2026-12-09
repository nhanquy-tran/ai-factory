#!/usr/bin/env node
// A merge that keeps both sides of a conflict can leave the same call twice: mycrm #281 had
// registerHandler("external_send", ...) from the branch and from main, and the API threw at start-up while
// typecheck and unit tests passed. For each merge commit in the PR, a statement call with a string first
// argument (`name("key"`) must not appear more often than the two sides imply: ours + theirs - base. Adding a
// route on each side balances; keeping both versions of one changed line does not. `// factory: repeated call`
// on a line allows it.
//   node duplicate-calls.mjs [base]   (base defaults to origin/$GITHUB_BASE_REF or origin/main; merges in base..HEAD)
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const CALL = /^\s*(?:await\s+|void\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(\s*(["'`])((?:(?!\2).)*)\2/;
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|kt)$/;
const ALLOW = "factory: repeated call";

// Call heads of a file: `name("first arg"` -> line numbers.
export function callHeads(text = "") {
  const heads = new Map();
  text.split("\n").forEach((line, i) => {
    const m = CALL.exec(line);
    if (!m || m[1].startsWith("console.") || line.includes(ALLOW)) return;
    const head = `${m[1]}(${m[2]}${m[3]}${m[2]}`;
    heads.set(head, [...(heads.get(head) ?? []), i + 1]);
  });
  return heads;
}

// Calls a merge result has more often than ours + theirs - base.
export function mergeDuplicates({ base = "", ours = "", theirs = "", merged = "" }) {
  const [b, o, t] = [base, ours, theirs].map(callHeads);
  const n = (m, h) => m.get(h)?.length ?? 0;
  const out = [];
  for (const [head, lines] of callHeads(merged)) {
    if (lines.length >= 2 && lines.length > n(o, head) + n(t, head) - n(b, head)) out.push({ head, lines });
  }
  return out;
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const show = (ref, path) => { try { return git(["show", `${ref}:${path}`]); } catch { return ""; } };
const lines = (s) => s.split("\n").filter(Boolean);

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const range = `${process.argv[2] || `origin/${process.env.GITHUB_BASE_REF || "main"}`}..HEAD`;
  let found = 0;
  const merges = lines(git(["rev-list", "--merges", range]));
  for (const m of merges) {
    const [p1, p2] = lines(git(["rev-parse", `${m}^1`, `${m}^2`]));
    const b = git(["merge-base", p1, p2]).trim();
    const files = lines(git(["diff", "--name-only", "--diff-filter=AM", p1, m])).filter((f) => SOURCE.test(f));
    for (const f of files) {
      const now = callHeads(show("HEAD", f));
      for (const d of mergeDuplicates({ base: show(b, f), ours: show(p1, f), theirs: show(p2, f), merged: show(m, f) })) {
        // A later commit that removed the copy fixed it.
        if ((now.get(d.head)?.length ?? 0) < d.lines.length) continue;
        found++;
        console.log(`::error file=${f},line=${d.lines.at(-1)}::merge ${m.slice(0, 7)} left ${d.head}...) ${d.lines.length} times (lines ${d.lines.join(", ")}), more than its two sides had: it kept both versions of a changed line. Remove one, or add "// ${ALLOW}" if both are meant.`);
      }
    }
  }
  console.log(found ? `${found} call(s) duplicated by a merge` : `No call duplicated by the ${merges.length} merge(s) in ${range}`);
  process.exit(found ? 1 : 0);
}
