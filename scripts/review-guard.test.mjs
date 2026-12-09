import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "review-guard.sh");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 24 }).trim();

// A repo whose PR branch was reviewed at REVIEWED, plus a stub gh that reports verdicts for VERDICT_SHAS and
// records posted statuses.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "review-guard-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "factory/1");
  writeFileSync(join(dir, "feature.txt"), "feature\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "feature");
  const reviewed = git(dir, "rev-parse", "HEAD");
  git(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "fix.txt"), "fix\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "fix on main");
  git(dir, "update-ref", "refs/remotes/origin/main", "main");
  git(dir, "checkout", "-q", "factory/1");
  const bin = join(dir, ".bin");
  execFileSync("mkdir", ["-p", bin]);
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/usr/bin/env bash",
      'case "$*" in',
      '  "pr view"*) echo "$HEAD_SHA" ;;',
      '  *"/commits/"*"/status"*) for s in $VERDICT_SHAS; do case "$*" in *"/commits/$s/"*) printf "success\\tlooks good\\thttps://x\\n" ;; esac; done ;;',
      '  *"/statuses/"*) echo "$*" >> "$POSTED" ;;',
      "esac",
    ].join("\n"),
  );
  chmodSync(join(bin, "gh"), 0o755);
  const run = (env) => {
    const out = execFileSync("bash", [SCRIPT, "7"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", POSTED: join(dir, "posted"), HEAD_SHA: git(dir, "rev-parse", "HEAD"), ...env },
    });
    return out.trim();
  };
  const posted = () => (existsSync(join(dir, "posted")) ? readFileSync(join(dir, "posted"), "utf8") : "");
  return { dir, reviewed, run, posted };
}

describe("review-guard.sh", { timeout: 30000 }, () => {
  it("keeps the verdict when the push only merges main into the reviewed commit", () => {
    const t = setup();
    git(t.dir, "merge", "-q", "--no-edit", "main");
    expect(t.run({ VERDICT_SHAS: t.reviewed })).toBe("run=false");
    expect(t.posted()).toContain("(kept after merging main)");
  });

  it("reviews again when the merge also changes code", () => {
    const t = setup();
    git(t.dir, "merge", "-q", "--no-commit", "main");
    writeFileSync(join(t.dir, "feature.txt"), "changed during the merge\n");
    git(t.dir, "add", ".");
    git(t.dir, "commit", "-qm", "merge with edits");
    expect(t.run({ VERDICT_SHAS: t.reviewed })).toBe("run=true");
    expect(t.posted()).toBe("");
  });

  it("reviews a new commit, skips a head that already has a verdict, and always runs when forced", () => {
    const t = setup();
    writeFileSync(join(t.dir, "feature.txt"), "lead's fix\n");
    git(t.dir, "commit", "-qam", "lead fix");
    const head = git(t.dir, "rev-parse", "HEAD");
    expect(t.run({ VERDICT_SHAS: t.reviewed })).toBe("run=true");
    expect(t.run({ VERDICT_SHAS: head })).toBe("run=false");
    expect(t.run({ VERDICT_SHAS: head, FORCE: "true" })).toBe("run=true");
  });
});
