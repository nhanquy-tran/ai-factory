import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "open-factory-pr.sh");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 24 }).trim();
const write = (dir, file, text) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); };

// A build branch cut from main before another database PR merged 0002 (mycrm #163), and a stub gh with an open PR.
function setup({ exportsConflict = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "open-pr-"));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, work);
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) git(work, "config", k, v);
  write(work, "db/0001_init.sql", "create table a ();\n");
  write(work, "src/index.ts", "export * from './a';\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "base");
  git(work, "push", "-q", "origin", "main");
  git(work, "checkout", "-qb", "factory/5");
  write(work, "db/0002_deals.sql", "create table deals ();\n");
  if (exportsConflict) write(work, "src/index.ts", "export * from './a';\nexport * from './deals';\n");
  const other = join(root, "other");
  git(root, "clone", "-q", origin, other);
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) git(other, "config", k, v);
  write(other, "db/0002_tags.sql", "create table tags ();\n");
  if (exportsConflict) write(other, "src/index.ts", "export * from './a';\nexport * from './tags';\n");
  git(other, "add", ".");
  git(other, "commit", "-qm", "tags");
  git(other, "push", "-q", "origin", "main");

  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "gh.log").replace(/\\/g, "/");
  writeFileSync(join(bin, "gh"), [
    "#!/usr/bin/env bash",
    `echo "$*" >> "${log}"`,
    'case "$*" in',
    '  "pr list"*) echo 42 ;;',
    '  "issue view"*) echo "Deals" ;;',
    '  "pr comment"*) f=""; while [ $# -gt 0 ]; do [ "$1" = --body-file ] && f="$2"; shift; done; [ -n "$f" ] && cat "$f" >> "' + log + '" ;;',
    "esac",
  ].join("\n"));
  chmodSync(join(bin, "gh"), 0o755);
  const run = (env) => execFileSync("bash", [SCRIPT], {
    cwd: work, encoding: "utf8",
    env: {
      ...process.env, PATH: `${bin}:${process.env.PATH}`, ISSUE: "5", CHANGE: "deals", STARTED: String(Math.floor(Date.now() / 1000)),
      FC_MIGRATIONS: "db", GITHUB_STEP_SUMMARY: join(root, "summary.md"),
      PROVIDER: "anthropic", MODEL: "m", RUN_URL: "https://x", TESTS_SHA: "", DEBUGGED: "no", MODE: "light", GUARD: "pass", GATE: "pass", RED: "pass", GREEN: "pass", COVERAGE: "pass (1/1)", ARCHIVE: "pass", ...env,
    },
  });
  const remoteFiles = () => { git(work, "fetch", "-q", "origin"); return git(work, "ls-tree", "-r", "--name-only", "origin/factory/5").split("\n"); };
  const remoteFile = (f) => { git(work, "fetch", "-q", "origin"); return git(work, "show", `origin/factory/5:${f}`); };
  return { run, remoteFiles, remoteFile, ghLog: () => readFileSync(log, "utf8") };
}

describe("open-factory-pr.sh", { timeout: 30000 }, () => {
  it("renames a migration that main overtook during the build (mycrm #163)", () => {
    const t = setup();
    t.run({});
    expect(t.remoteFiles()).toEqual(expect.arrayContaining(["db/0002_tags.sql", "db/0003_deals.sql"]));
    expect(t.remoteFiles()).not.toContain("db/0002_deals.sql");
    expect(t.ghLog()).not.toContain("needs-human");
  });

  it("says why when it adds needs-human (mycrm #161)", () => {
    const t = setup();
    t.run({ RED: "fail (tests do not run, see the run log)" });
    const log = t.ghLog();
    expect(log).toContain("--add-label needs-human");
    expect(log).toContain("- Tests fail before implementation: fail (tests do not run, see the run log)");
  });

  it("merges main when the rebase conflicts, keeping both sides of insert-only edits (mycrm #161, #165)", () => {
    const t = setup({ exportsConflict: true });
    t.run({ FC_TYPECHECK: "true" });
    const log = t.ghLog();
    expect(log).not.toContain("needs-human");
    expect(t.remoteFile("src/index.ts")).toBe(["export * from './a';", "export * from './deals';", "export * from './tags';"].join("\n"));
    expect(t.remoteFiles()).toEqual(expect.arrayContaining(["db/0002_tags.sql", "db/0003_deals.sql"]));
  });
});
