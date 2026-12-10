import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "sync-pr.sh");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 24 }).trim();
const write = (dir, file, text) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); };

// origin (bare) with main and factory/1 that diverged; a clone to run sync-pr.sh in; a stub gh that logs its calls.
function setup(mainChange, branchChange) {
  const root = mkdtempSync(join(tmpdir(), "sync-pr-"));
  const origin = join(root, "origin.git");
  const work = join(root, "seed");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, work);
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) git(work, "config", k, v);
  write(work, "src/index.ts", "export * from './a';\n");
  write(work, "db/0001_init.sql", "create table a ();\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "base");
  git(work, "push", "-q", "origin", "main");
  git(work, "checkout", "-qb", "factory/1");
  branchChange(work);
  git(work, "add", ".");
  git(work, "commit", "-qm", "build");
  git(work, "push", "-q", "origin", "factory/1");
  git(work, "checkout", "-q", "main");
  mainChange(work);
  git(work, "add", ".");
  git(work, "commit", "-qm", "main moved");
  git(work, "push", "-q", "origin", "main");

  const clone = join(root, "clone");
  git(root, "clone", "-q", origin, clone);
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) git(clone, "config", k, v);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" >> "${join(root, "gh.log").replace(/\\/g, "/")}"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const run = (env = {}) => execFileSync("bash", [SCRIPT, "7", "factory/1"], {
    cwd: clone, encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", FC_MIGRATIONS: "db", FC_TYPECHECK: "true", ...env },
  });
  const branchFile = (f) => { git(clone, "fetch", "-q", "origin"); return git(clone, "show", `origin/factory/1:${f}`); };
  const branchFiles = () => { git(clone, "fetch", "-q", "origin"); return git(clone, "ls-tree", "-r", "--name-only", "origin/factory/1").split("\n"); };
  const ghLog = () => (existsSync(join(root, "gh.log")) ? readFileSync(join(root, "gh.log"), "utf8") : "");
  return { run, branchFile, branchFiles, ghLog };
}

describe("sync-pr.sh", { timeout: 30000 }, () => {
  it("keeps both exports and renames the PR's migration above main's (mycrm day 2)", () => {
    const t = setup(
      (w) => { write(w, "src/index.ts", "export * from './a';\nexport * from './tags';\n"); write(w, "db/0002_tags.sql", "create table tags ();\n"); },
      (w) => { write(w, "src/index.ts", "export * from './a';\nexport * from './deals';\n"); write(w, "db/0002_deals.sql", "create table deals ();\n"); },
    );
    t.run();
    expect(t.branchFile("src/index.ts")).toBe("export * from './a';\nexport * from './deals';\nexport * from './tags';");
    expect(t.branchFiles()).toEqual(expect.arrayContaining(["db/0002_tags.sql", "db/0003_deals.sql"]));
    expect(t.branchFiles()).not.toContain("db/0002_deals.sql");
    expect(t.ghLog()).toContain("workflow run ci.yml");
    expect(t.ghLog()).not.toContain("factory-security.yml");
    expect(t.ghLog()).toMatch(/kept both sides in src\/index.ts.*0002_deals.sql -> 0003_deals.sql/);
  });

  it("dispatches the security workflow too when the app has one (its pull_request run waits for approval)", () => {
    const t = setup(
      (w) => { write(w, ".github/workflows/factory-security.yml", "name: security\n"); write(w, "db/0002_tags.sql", "create table tags ();\n"); },
      (w) => { write(w, "db/0002_deals.sql", "create table deals ();\n"); },
    );
    t.run();
    expect(t.ghLog()).toContain("workflow run ci.yml");
    expect(t.ghLog()).toContain("workflow run factory-security.yml");
  });

  it("leaves a real conflict for a person and does not push", () => {
    const t = setup(
      (w) => write(w, "src/index.ts", "export * from './b';\n"),
      (w) => write(w, "src/index.ts", "export * from './c';\n"),
    );
    t.run();
    expect(t.branchFile("src/index.ts")).toBe("export * from './c';");
    expect(t.ghLog()).toContain("could not merge main automatically (conflict in src/index.ts)");
    expect(t.ghLog()).not.toContain("workflow run");
  });

  it("does not push a resolution that fails the typecheck", () => {
    const t = setup(
      (w) => write(w, "src/index.ts", "export * from './a';\nexport * from './tags';\n"),
      (w) => write(w, "src/index.ts", "export * from './a';\nexport * from './deals';\n"),
    );
    t.run({ FC_TYPECHECK: "false" });
    expect(t.branchFile("src/index.ts")).toBe("export * from './a';\nexport * from './deals';");
    expect(t.ghLog()).toContain("typecheck failed");
  });
});
