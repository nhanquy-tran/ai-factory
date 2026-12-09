#!/usr/bin/env node
// True when every comment that put needs-human on a PR gave a conflict with main as its only reason: the watchdog's
// conflict comment, or open-factory-pr's reason list with only "Conflicts with main". Sync removes the label after it
// merges main cleanly (mycrm #251); a label with any other reason stays.
//   gh pr view N --json comments -q '[.comments[].body]' | node conflict-only.mjs   exits 0 when only conflicts
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const WATCHDOG = "<!-- watchdog-conflict -->";
const REASONS = "Factory: this PR needs a person (label needs-human) because:";

export function onlyConflicts(bodies = []) {
  const flagging = bodies.filter((b) => b.includes(WATCHDOG) || b.includes(REASONS) || /\bneeds-human\b/.test(b));
  if (!flagging.length) return false;
  return flagging.every((b) => {
    if (b.includes(WATCHDOG)) return true;
    if (!b.includes(REASONS)) return false;
    const reasons = b.split("\n").filter((l) => l.startsWith("- "));
    return reasons.length > 0 && reasons.every((l) => l.startsWith("- Conflicts with main"));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(onlyConflicts(JSON.parse(readFileSync(0, "utf8") || "[]")) ? 0 : 1);
}
