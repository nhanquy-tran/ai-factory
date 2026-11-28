import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { envLines, loadConfig, roleFiles } from "./config.mjs";

describe("loadConfig", () => {
  it("fills defaults and keeps app values", () => {
    const { config, problems } = loadConfig({ name: "Waypoint", packs: ["nextjs-supabase"], scheduler: { web_lanes: 1 } });
    expect(problems).toEqual([]);
    expect(config.name).toBe("Waypoint");
    expect(config.scheduler).toEqual({ enabled: true, max_parallel: 3, web_lanes: 1, min_queue: 5 });
    expect(config.models.build.provider).toBe("deepseek");
  });

  it("rejects unknown modes, providers and multi-line commands", () => {
    const { problems } = loadConfig({ mode: "turbo", models: { review: { provider: "other" } }, commands: { check: "a\nb" } });
    expect(problems).toEqual([
      "mode must be light or full, not turbo",
      "models.review.provider must be deepseek or anthropic",
      "commands.check must be one line",
    ]);
  });

  it("refuses an empty config", () => {
    expect(loadConfig(null).problems).toEqual(["config is empty or not a mapping"]);
  });
});

describe("envLines", () => {
  it("exports every value the workflows read", () => {
    const { config } = loadConfig({ paths: { append_only: ["a.ts", "b.ts"] }, risk: { sensitive: ["auth"] }, scheduler: { enabled: false } });
    const env = Object.fromEntries(envLines(config, "waypoint").map((l) => l.split(/=(.*)/s).slice(0, 2)));
    expect(env.FC_NAME).toBe("waypoint");
    expect(env.FC_GIT_NAME).toBe("waypoint-factory");
    expect(env.FC_APPEND_ONLY).toBe("a.ts,b.ts");
    expect(env.FC_SENSITIVE).toBe("auth");
    expect(env.FC_SCHEDULER).toBe("off");
    expect(env.FC_CHECK).toBe("npm run check:ci");
    expect(env.FC_MIGRATIONS).toBe("supabase/migrations");
  });
});

describe("roleFiles", () => {
  it("lists the core prompt, pack rules and the app overlay that exist, in that order", () => {
    const root = mkdtempSync(join(tmpdir(), "role-files-"));
    const put = (p) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), "x"); };
    put(".factory/core/agents/developer.md");
    put(".factory/core/packs/nextjs-supabase/rules/developer.md");
    put(".factory/overlay/developer.md");
    const { config } = loadConfig({ packs: ["nextjs-supabase", "extension-wxt"] });
    expect(roleFiles(config, "developer", root)).toEqual([
      ".factory/core/agents/developer.md",
      ".factory/core/packs/nextjs-supabase/rules/developer.md",
      ".factory/overlay/developer.md",
    ]);
    expect(roleFiles(config, "debugger", root)).toEqual([]);
    rmSync(root, { recursive: true, force: true });
  });
});
