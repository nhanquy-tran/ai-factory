// Resolves merge conflicts in append-only files (i18n dictionary, shared index) by keeping both sides:
// two builds that each appended keys or exports conflict only because they appended at the same place.
// Exits 1 when a file has no conflict markers or an unbalanced block, so the caller leaves it to the gate.
// The typecheck that follows catches a key or export added twice.
// With --additions-only (any file, needs merge.conflictStyle=diff3) a block is kept on both sides only when its
// common base is empty or holds only import/export statements (merged per module by merge-statements.mjs):
// both branches inserted lines at the same place, e.g. barrel exports, routes, nav links, a shared import.
// Usage: node resolve-append-conflicts.mjs [--additions-only] <file>...
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mergeStatements } from "./merge-statements.mjs";

export function keepBoth(text, { additionsOnly = false } = {}) {
  const out = [];
  let mode = "plain";
  let ours = [];
  let theirs = [];
  let base = null;
  let blocks = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("<<<<<<< ")) {
      if (mode !== "plain") return null;
      mode = "ours"; ours = []; theirs = []; base = null;
    } else if (line.startsWith("||||||| ") && mode === "ours") { mode = "base"; base = []; }
    else if (line.replace(/\r$/, "") === "=======" && (mode === "ours" || mode === "base")) mode = "theirs";
    else if (line.startsWith(">>>>>>> ") && mode === "theirs") {
      // A base of only import/export statements (or none): merge the statements per module, then both sides' new code.
      const merged = base === null ? null : mergeStatements(ours, base, theirs);
      if (merged) out.push(...merged);
      else if (additionsOnly) return null;
      // Lines of only brackets (`});`) are never dropped as duplicates: two appended blocks both end with one.
      else out.push(...ours, ...theirs.filter((l) => !ours.includes(l) || !/\w/.test(l)));
      mode = "plain";
      blocks++;
    } else if (mode === "ours") ours.push(line);
    else if (mode === "theirs") theirs.push(line);
    else if (mode === "base") base.push(line);
    else if (mode === "plain") out.push(line);
  }
  return mode === "plain" && blocks > 0 ? out.join("\n") : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let failed = false;
  const additionsOnly = process.argv.includes("--additions-only");
  for (const file of process.argv.slice(2).filter((a) => a !== "--additions-only")) {
    const merged = keepBoth(readFileSync(file, "utf8"), { additionsOnly });
    if (merged === null) { console.error(`${file}: no resolvable conflict`); failed = true; continue; }
    writeFileSync(file, merged);
    console.log(`${file}: kept both sides`);
  }
  process.exit(failed ? 1 : 0);
}
