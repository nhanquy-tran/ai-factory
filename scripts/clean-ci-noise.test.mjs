import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "clean-ci-noise.sh");

// A stub gh: the run list answers RUN_IDS (as if --jq had already picked the bot's failed pull_request runs),
// a run's jobs answer JOBS_<id>, and every call is recorded.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "clean-ci-noise-"));
  const bin = join(dir, ".bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/usr/bin/env bash",
      'echo "$*" >> "$CALLS"',
      'case "$*" in',
      '  *"-X DELETE"*) ;;',
      '  *"/jobs"*) id=$(echo "$*" | sed -E "s|.*/runs/([0-9]+)/jobs.*|\\1|"); v="JOBS_$id"; echo "${!v:-1}" ;;',
      '  *"/actions/runs?"*) for i in $RUN_IDS; do echo "$i"; done ;;',
      "esac",
    ].join("\n"),
  );
  chmodSync(join(bin, "gh"), 0o755);
  const calls = join(dir, "calls");
  const run = (env) =>
    execFileSync("bash", [SCRIPT], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", CALLS: calls, ...env },
    }).trim();
  const recorded = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
  return { run, recorded };
}

describe("clean-ci-noise.sh", { timeout: 30000 }, () => {
  it("reads failed pull_request runs of every workflow, not only CI (mycrm, 10 Dec)", () => {
    const t = setup();
    t.run({ RUN_IDS: "" });
    const list = t.recorded()[0];
    expect(list).toContain("repos/o/r/actions/runs?event=pull_request&status=failure");
    expect(list).not.toContain("workflows/");
    expect(list).toContain('select(.triggering_actor.login == "github-actions[bot]")');
  });

  it("deletes only the runs with no jobs", () => {
    const t = setup();
    expect(t.run({ RUN_IDS: "11 12 13", JOBS_11: "0", JOBS_12: "2", JOBS_13: "0" })).toBe("Phantom runs deleted: 2");
    expect(t.recorded().filter((c) => c.includes("-X DELETE"))).toEqual(["api -X DELETE repos/o/r/actions/runs/11", "api -X DELETE repos/o/r/actions/runs/13"]);
  });

  it("deletes nothing on a dry run", () => {
    const t = setup();
    expect(t.run({ RUN_IDS: "11", JOBS_11: "0", DRY_RUN: "1" })).toBe("would delete phantom run 11\nPhantom runs deleted: 0");
    expect(t.recorded().some((c) => c.includes("DELETE"))).toBe(false);
  });
});
