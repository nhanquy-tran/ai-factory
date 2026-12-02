// At most N heavy builds (Gradle, full test runs) at once across every worktree of a repo, so many local
// agents can work while the laptop runs only a few builds (PulsePath M4/M5 used a scratch gslot.sh for this).
//   ai-factory slot [--max N] -- <command...>     (N: --max, else local.max_builds, default 2)
// Slots are directories in the repo's shared git directory (mkdir is atomic). A slot whose owner process is
// gone, or that is older than STALE_MS, is taken over. The command runs with FACTORY_SLOT set, so the gates and
// gradle-test.sh inside it do not wait for a second slot (which could deadlock).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const STALE_MS = 4 * 60 * 60 * 1000;

export function slotDir(root) {
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }).trim();
  return join(resolve(root, common), "factory-slots");
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// One attempt over slots 1..max; returns the slot's path or undefined when every slot is busy.
export function tryAcquire(dir, max, { pid = process.pid, now = Date.now(), alive = isAlive, label = "" } = {}) {
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= max; i++) {
    const slot = join(dir, `slot-${i}`);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        mkdirSync(slot);
        writeFileSync(join(slot, "owner.json"), JSON.stringify({ pid, at: now, label }));
        return slot;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        let owner;
        try {
          owner = JSON.parse(readFileSync(join(slot, "owner.json"), "utf8"));
        } catch {
          // Being written right now, or left half-written; only an old one is taken over.
          owner = undefined;
        }
        const stale = owner ? !alive(owner.pid) || now - owner.at > STALE_MS : false;
        if (!stale) break;
        rmSync(slot, { recursive: true, force: true });
      }
    }
  }
  return undefined;
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Waits for a slot; returns a release function. Inside a slot already (FACTORY_SLOT), it does nothing.
export function acquire(root, max, { pollMs = 5000, log = console.error, label = "" } = {}) {
  if (process.env.FACTORY_SLOT || max <= 0) return () => {};
  const dir = slotDir(root);
  let told = false;
  for (;;) {
    const slot = tryAcquire(dir, max, { label });
    if (slot) {
      process.env.FACTORY_SLOT = slot;
      return () => {
        delete process.env.FACTORY_SLOT;
        rmSync(slot, { recursive: true, force: true });
      };
    }
    if (!told) {
      log(`slot: all ${max} build slots are busy; waiting (local.max_builds)`);
      told = true;
    }
    sleep(pollMs);
  }
}

// Runs a command line in a slot and returns its exit code.
export function runInSlot(root, max, command) {
  const release = acquire(root, max, { label: command.slice(0, 80) });
  const onSignal = () => {
    release();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    const r = spawnSync(command, { cwd: root, stdio: "inherit", shell: process.platform === "win32" ? "bash" : "/bin/bash", env: process.env });
    return r.status ?? 1;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    release();
  }
}
