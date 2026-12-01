import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureAppEnv } from "./app-config.mjs";

// PulsePath, 1 Dec 2026: factory-eval run by hand used the npm defaults, so `Touches: app` and Kotlin tests failed.
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "appcfg-"));
  mkdirSync(join(root, ".factory"));
  writeFileSync(join(root, ".factory/config.yml"), 'packs: [android-compose]\nmode: light\ntests: { run: "bash run.sh", glob: ["**/src/test/**/*.kt"] }\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("ensureAppEnv", () => {
  it("loads the app's settings into FC_* when nothing exported them", async () => {
    const env = {};
    const r = await ensureAppEnv(root, env);
    expect(r.status).toBe("loaded");
    expect(env.FC_PACKS).toBe("android-compose");
    expect(new RegExp(env.FC_TEST_PATTERN).test("feature/goals/src/test/kotlin/GoalsTest.kt")).toBe(true);
    expect(env.MODE).toBe("light");
  });

  it("keeps exported values and does nothing when the workflow exported the config", async () => {
    const partial = { FC_TEST_PATTERN: "custom" };
    await ensureAppEnv(root, partial);
    expect(partial.FC_TEST_PATTERN).toBe("custom");
    expect(partial.FC_PACKS).toBe("android-compose");
    const exported = { FC_PACKS: "" };
    expect(await ensureAppEnv(root, exported)).toEqual({ status: "exported" });
    expect(exported.FC_TEST_PATTERN).toBeUndefined();
  });

  it("warns instead of guessing when the yaml package is missing (a bare core clone)", async () => {
    const env = {};
    const r = await ensureAppEnv(root, env, () => Promise.reject(new Error("not found")));
    expect(r.status).toBe("no-yaml");
    expect(r.warning).toMatch(/npm --prefix \.factory\/core ci --omit=dev/);
    expect(env).toEqual({});
  });

  it("reports an invalid config and skips an app without one", async () => {
    writeFileSync(join(root, ".factory/config.yml"), "mode: heavy\n");
    expect((await ensureAppEnv(root, {})).warning).toMatch(/mode must be light or full/);
    expect(await ensureAppEnv(join(root, "nowhere"), {})).toEqual({ status: "no-config" });
  });
});
