// Lists files a build agent must not touch, from `git diff --name-status` on stdin. Enforced by the
// workflow, so it holds whatever the model or harness does with its deny rules (DECISIONS.md D7).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { envList, escapeRe, migrationsPath } from "./app-env.mjs";

// paths.protected in the app config: a prefix ending in "/" protects a folder, ".env" any .env file.
const toRe = (p) => (p === ".env" ? /(^|\/)\.env/ : new RegExp(`^${escapeRe(p)}`));

export function protectedChanges(nameStatus, protectedPaths = envList("FC_PROTECTED", ["docs/", ".github/", ".env"]), migrations = migrationsPath()) {
  const always = protectedPaths.map(toRe);
  const migration = new RegExp(`^${escapeRe(migrations)}/`);
  const hits = [];
  for (const line of nameStatus.split("\n")) {
    if (!line.trim()) continue;
    const [status, path] = line.split("\t");
    if (always.some((re) => re.test(path)) || (migration.test(path) && !status.startsWith("A"))) hits.push(path);
  }
  return hits;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const hits = protectedChanges(readFileSync(0, "utf8"));
  if (hits.length) process.stdout.write(hits.join("\n") + "\n");
}
