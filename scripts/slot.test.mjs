import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STALE_MS, acquire, slotDir, tryAcquire } from "./slot.mjs";

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "slots-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("tryAcquire", () => {
  it("hands out at most max slots and frees one on release", () => {
    const alive = () => true;
    const a = tryAcquire(dir, 2, { pid: 1, alive });
    const b = tryAcquire(dir, 2, { pid: 2, alive });
    expect([a, b].map((s) => s.split(/[\\/]/).pop())).toEqual(["slot-1", "slot-2"]);
    expect(tryAcquire(dir, 2, { pid: 3, alive })).toBeUndefined();
    rmSync(a, { recursive: true });
    expect(tryAcquire(dir, 2, { pid: 3, alive })).toBe(a);
  });

  it("takes over a slot whose owner is gone or that is older than four hours", () => {
    const a = tryAcquire(dir, 1, { pid: 1, now: 0, alive: () => true });
    expect(tryAcquire(dir, 1, { pid: 2, now: 1000, alive: () => true })).toBeUndefined();
    expect(tryAcquire(dir, 1, { pid: 2, now: 1000, alive: (pid) => pid !== 1 })).toBe(a);
    expect(JSON.parse(readFileSync(join(a, "owner.json"), "utf8")).pid).toBe(2);
    expect(tryAcquire(dir, 1, { pid: 3, now: STALE_MS + 2000, alive: () => true })).toBe(a);
  });
});

describe("acquire", { timeout: 120_000 }, () => {
  it("uses the repo's shared git directory, sets FACTORY_SLOT, and does nothing when a slot is already held", () => {
    const repo = mkdtempSync(join(tmpdir(), "slot-repo-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: repo });
      expect(resolve(slotDir(repo))).toBe(resolve(repo, ".git", "factory-slots"));
      const saved = process.env.FACTORY_SLOT;
      delete process.env.FACTORY_SLOT;
      const release = acquire(repo, 1);
      const held = process.env.FACTORY_SLOT;
      expect(existsSync(held)).toBe(true);
      // Nested: the gates hold a slot and gradle-test.sh asks again; it must not wait.
      const inner = acquire(repo, 1, { pollMs: 1, log: () => { throw new Error("waited"); } });
      inner();
      expect(existsSync(held)).toBe(true);
      release();
      expect(existsSync(held)).toBe(false);
      expect(process.env.FACTORY_SLOT).toBeUndefined();
      if (saved !== undefined) process.env.FACTORY_SLOT = saved;
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("runs a command in a slot through the CLI and passes its exit code", () => {
    const repo = mkdtempSync(join(tmpdir(), "slot-cli-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: repo });
      writeFileSync(join(repo, "x.txt"), "");
      const bin = resolve("bin/ai-factory.mjs");
      const env = { ...process.env, FACTORY_SLOT: "" };
      const out = execFileSync(process.execPath, [bin, "slot", "--max", "1", "--", "bash", "-c", 'echo "in $FACTORY_SLOT"'], { cwd: repo, encoding: "utf8", env });
      expect(out).toMatch(/in .*factory-slots[\\/]slot-1/);
      let code = 0;
      try {
        execFileSync(process.execPath, [bin, "slot", "--", "bash", "-c", "exit 3"], { cwd: repo, env, stdio: "ignore" });
      } catch (e) {
        code = e.status;
      }
      expect(code).toBe(3);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
