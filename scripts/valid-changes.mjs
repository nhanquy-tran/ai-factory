#!/usr/bin/env node
// Open OpenSpec changes, other than the one given, that pass `openspec validate --strict`.
// The build runs it before and after archiving: a change valid before and invalid after was broken by the archive,
// e.g. its MODIFIED block no longer matches the archived requirement (mycrm #200, #209).
//   node valid-changes.mjs [<change to skip>]   prints one name per line
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const strictValid = (root) => (change) => {
  try {
    execFileSync("npx", ["openspec", "validate", change, "--strict", "--no-interactive"], { cwd: root, stdio: "pipe", shell: process.platform === "win32" });
    return true;
  } catch {
    return false;
  }
};

export function validChanges({ root = ".", skip = "", isValid = strictValid(root) } = {}) {
  const dir = join(root, "openspec", "changes");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "archive" && d.name !== skip)
    .map((d) => d.name)
    .sort()
    .filter(isValid);
}

export const broken = (before, after) => before.filter((c) => !after.includes(c));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  console.log(validChanges({ skip: process.argv[2] || "" }).join("\n"));
}
