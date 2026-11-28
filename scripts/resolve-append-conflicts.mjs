// Resolves merge conflicts in append-only files (i18n dictionary, shared index) by keeping both sides:
// two builds that each appended keys or exports conflict only because they appended at the same place.
// Exits 1 when a file has no conflict markers or an unbalanced block, so the caller leaves it to the gate.
// The typecheck that follows catches a key or export added twice.
// Usage: node resolve-append-conflicts.mjs <file>...
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function keepBoth(text) {
  const out = [];
  let mode = "plain";
  let ours = [];
  let theirs = [];
  let blocks = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("<<<<<<< ")) {
      if (mode !== "plain") return null;
      mode = "ours"; ours = []; theirs = [];
    } else if (line.startsWith("||||||| ") && mode === "ours") mode = "base";
    else if (line === "=======" && (mode === "ours" || mode === "base")) mode = "theirs";
    else if (line.startsWith(">>>>>>> ") && mode === "theirs") {
      out.push(...ours, ...theirs.filter((l) => !ours.includes(l) || l.trim() === ""));
      mode = "plain";
      blocks++;
    } else if (mode === "ours") ours.push(line);
    else if (mode === "theirs") theirs.push(line);
    else if (mode === "plain") out.push(line);
  }
  return mode === "plain" && blocks > 0 ? out.join("\n") : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let failed = false;
  for (const file of process.argv.slice(2)) {
    const merged = keepBoth(readFileSync(file, "utf8"));
    if (merged === null) { console.error(`${file}: no resolvable conflict`); failed = true; continue; }
    writeFileSync(file, merged);
    console.log(`${file}: kept both sides`);
  }
  process.exit(failed ? 1 : 0);
}
