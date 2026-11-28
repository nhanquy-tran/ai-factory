import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// FG's watchdog crashed with "spawnSync gh ENOBUFS" (28 Nov 2026): a busy repo's `gh api` output passed
// Node's default 1 MB buffer. Every gh or git call that reads output must raise it.
describe("child process output buffers", () => {
  it("every execFileSync of gh or git sets maxBuffer", () => {
    const dir = join(import.meta.dirname, ".");
    const missing = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) {
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/execFileSync\("(gh|git)"[^\n]*/g)) {
        if (!m[0].includes("maxBuffer") && !m[0].includes('"remote", "get-url"')) missing.push(`${f}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
