import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { envLines, globToRegex, loadConfig, roleFiles } from "./config.mjs";

describe("scope", () => {
  it("accepts a valid scope and names each bad value", () => {
    expect(loadConfig({ scope: { enabled: true, max_modules: 1, full_paths: "^app/", check: "./gradlew {modules:testDebugUnitTest}" } }).problems).toEqual([]);
    expect(loadConfig({ scope: { enabled: "yes", max_modules: 1.5, full_paths: "([", build: "a\nb" } }).problems).toEqual([
      "scope.enabled must be true or false",
      "scope.max_modules must be a whole number",
      "scope.full_paths is not a valid regular expression",
      "scope.build must be one line",
    ]);
  });
});

describe("local models, traceability and the android privacy gate", () => {
  it("are off by default and exported for the scripts", () => {
    const { config, problems } = loadConfig({});
    expect(problems).toEqual([]);
    const env = Object.fromEntries(envLines(config).map((l) => l.split(/=(.*)/s).slice(0, 2)));
    expect(env).toMatchObject({ FC_TRACE_ID: "", FC_ANDROID_NETWORK_MODULES: "", FC_ANDROID_NO_LOGGING: "off", FC_TENANT_COLUMN: "workspace_id" });
    const on = loadConfig({ traceability: { id: "[A-Z]+-\\d{2,}" }, android: { network_modules: ["data/ai-summary"], no_logging: true }, models: { local: { developer: "sonnet" } } });
    expect(on.problems).toEqual([]);
    expect(Object.fromEntries(envLines(on.config).map((l) => l.split(/=(.*)/s).slice(0, 2)))).toMatchObject({
      FC_TRACE_ID: "[A-Z]+-\\d{2,}",
      FC_ANDROID_NETWORK_MODULES: "data/ai-summary",
      FC_ANDROID_NO_LOGGING: "on",
    });
  });

  it("rejects bad values", () => {
    const { problems } = loadConfig({ traceability: { id: "([" }, android: { network_modules: "x", no_logging: "yes" }, models: { local: { developer: "son net" } } });
    expect(problems).toEqual([
      "models.local must map roles to Claude Code model names, e.g. { developer: sonnet }",
      "traceability.id is not a valid regular expression",
      "android.network_modules must be a list of module paths, e.g. [data/ai-summary]",
      "android.no_logging must be true or false",
    ]);
  });
});

describe("loadConfig", () => {
  it("fills defaults and keeps app values", () => {
    const { config, problems } = loadConfig({ name: "Waypoint", packs: ["nextjs-supabase"], scheduler: { web_lanes: 1 } });
    expect(problems).toEqual([]);
    expect(config.name).toBe("Waypoint");
    expect(config.scheduler).toEqual({ enabled: true, max_parallel: 3, web_lanes: 1, shared_lanes: 1, web_paths: "\\.tsx\\b|apps/web/", min_queue: 5 });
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

  it("keeps every extra off by default and turns on only what the app lists", () => {
    const { config, problems } = loadConfig({ features: { watchdog: true, evidence: true } });
    expect(problems).toEqual([]);
    expect(config.features).toEqual({
      full_mode_label: false,
      spec_in_actions: false,
      watchdog: true,
      evidence: true,
      docs_job: false,
      architecture_check: false,
      claude_fixer: false,
      product_check: false,
      evals: false,
      auto_land: false,
    });
  });

  it("rejects a feature switch that is not a boolean", () => {
    expect(loadConfig({ features: { docs_job: "yes" } }).problems).toEqual(["features.docs_job must be true or false"]);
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
    expect(env.FC_WEB_ROOT).toBe("apps/web/src");
    expect(env.FC_PREPARE).toBe("");
    expect(env.FC_SOURCES).toBe("apps,packages,supabase/functions");
  });

  it("exports the feature switches as on or off", () => {
    const { config } = loadConfig({ features: { spec_in_actions: true, claude_fixer: true }, commands: { prepare: "npm run postinstall --workspace extension --if-present" } });
    const env = Object.fromEntries(envLines(config, "fg").map((l) => l.split(/=(.*)/s).slice(0, 2)));
    expect(env.FC_SPEC_IN_ACTIONS).toBe("on");
    expect(env.FC_CLAUDE_FIXER).toBe("on");
    for (const k of ["FC_FULL_MODE_LABEL", "FC_WATCHDOG", "FC_EVIDENCE", "FC_DOCS_JOB", "FC_ARCHITECTURE_CHECK"]) expect(env[k]).toBe("off");
    expect(env.FC_PREPARE).toBe("npm run postinstall --workspace extension --if-present");
  });
});

describe("security", () => {
  it("blocks secrets, reports dependencies and runs CodeQL by default, and rejects other values", () => {
    const env = Object.fromEntries(envLines(loadConfig({}).config, "app").map((l) => l.split(/=(.*)/s).slice(0, 2)));
    expect([env.FC_SECURITY_SECRETS, env.FC_SECURITY_DEPENDENCIES, env.FC_SECURITY_CODEQL]).toEqual(["block", "report", "on"]);
    expect(loadConfig({ security: { dependencies: "block", codeql: "off" } }).problems).toEqual([]);
    expect(loadConfig({ security: { secrets: "warn", codeql: "yes" } }).problems).toEqual(["security.secrets must be block, report or off", "security.codeql must be on or off"]);
  });
});

describe("local builds", () => {
  it("allows two heavy builds at once by default and rejects a bad limit or full_on_risk", () => {
    expect(loadConfig({}).config.local).toEqual({ max_builds: 2 });
    expect(loadConfig({ local: { max_builds: 0 } }).problems).toEqual([]);
    expect(loadConfig({ local: { max_builds: "two" }, scope: { full_on_risk: "no" } }).problems).toEqual([
      "local.max_builds must be a whole number (0 turns the limit off)",
      "scope.full_on_risk must be true or false",
    ]);
  });
});

describe("tests and tools", () => {
  const envOf = (raw) => Object.fromEntries(envLines(loadConfig(raw).config, "app").map((l) => l.split(/=(.*)/s).slice(0, 2)));

  it("defaults to today's Vitest values and adds nothing to the agents' allowlists or prompts", () => {
    const env = envOf({});
    expect(env.FC_TEST_RUN).toBe("npx vitest run");
    expect(env.FC_TEST_GLOBS).toBe("**/*.test.ts,**/*.test.tsx");
    expect(env.FC_TEST_PATTERN).toBe("\\.(test|spec)\\.tsx?$");
    expect(env.FC_ACCEPTANCE_DIR).toBe("acceptance");
    expect(env.FC_ACCEPTANCE_GLOB).toBe("*.test.ts");
    expect(env.FC_TEST_NO_RUN).toBe("No test files found|SyntaxError|Transform failed");
    expect(env.FC_TOOLS_EXTRA).toBe("");
    expect(env.FC_AGENT_COMMANDS).toBe("");
    const re = new RegExp(env.FC_TEST_PATTERN);
    expect(["a/b.test.ts", "a/b.spec.tsx"].every((f) => re.test(f))).toBe(true);
    expect(re.test("a/b.ts")).toBe(false);
  });

  it("derives the pattern from the glob for a Gradle app and tells the agents its commands", () => {
    const env = envOf({
      commands: { check: "./gradlew check", build: "./gradlew assembleDebug" },
      tests: { run: "bash .factory/core/packs/android-compose/gradle-test.sh", glob: ["**/src/test/**/*Test.kt"], acceptance_dir: "app/src/test/kotlin/acceptance", acceptance_glob: "*Test.kt" },
      tools: { allow: ["Bash(./gradlew:*)"] },
    });
    const re = new RegExp(env.FC_TEST_PATTERN);
    expect(re.test("app/src/test/kotlin/com/x/RoadmapTest.kt")).toBe(true);
    expect(re.test("core/data/src/test/java/FakeHealthSourceTest.kt")).toBe(true);
    expect(re.test("app/src/main/kotlin/com/x/Roadmap.kt")).toBe(false);
    expect(re.test("app/src/androidTest/kotlin/com/x/UiTest.kt")).toBe(false);
    expect(env.FC_TOOLS_EXTRA).toBe(",Bash(bash .factory/core/packs/android-compose/gradle-test.sh:*),Bash(./gradlew:*)");
    expect(env.FC_AGENT_COMMANDS).toContain("`./gradlew check`");
    expect(env.FC_AGENT_COMMANDS).toContain("`app/src/test/kotlin/acceptance/<change>/*Test.kt`");
  });

  it("keeps today's agent timeouts by default and lets an app raise them", () => {
    const defaults = envOf({});
    expect([defaults.FC_TIMEOUT_TEST_WRITER, defaults.FC_TIMEOUT_DEVELOPER, defaults.FC_TIMEOUT_DEBUGGER, defaults.FC_TIMEOUT_VERDICT, defaults.FC_TIMEOUT_VERIFIER])
      .toEqual(["15", "25", "15", "10", "10"]);
    const gradle = envOf({ timeouts: { test_writer: 35, developer: 50 } });
    expect(gradle.FC_TIMEOUT_TEST_WRITER).toBe("35");
    expect(gradle.FC_TIMEOUT_DEVELOPER).toBe("50");
    expect(gradle.FC_TIMEOUT_DEBUGGER).toBe("15");
  });

  it("keeps an explicit pattern", () => {
    expect(envOf({ tests: { glob: ["**/*_test.py"], pattern: "_test\\.py$" } }).FC_TEST_PATTERN).toBe("_test\\.py$");
  });

  it("turns globs into path regexes", () => {
    expect(globToRegex("**/*.test.ts")).toBe("(^|/)[^/]*\\.test\\.ts$");
    expect(globToRegex("src/**/x?.kt")).toBe("src/(.*/)?x[^/]\\.kt$");
  });

  it("rejects an empty run command, a broken regex, an empty glob and an allowlist entry with a comma", () => {
    const { problems } = loadConfig({ tests: { run: "", pattern: "(", glob: [] }, tools: { allow: ["Bash(a:*),Bash(b:*)"] } });
    expect(problems).toEqual([
      "tests.run is empty: the red and green gates cannot run the tests",
      "tests.pattern is not a valid regular expression",
      "tests.glob must be a non-empty list",
      "tools.allow must be a list of allowlist entries without commas or quotes, e.g. Bash(./gradlew:*)",
    ]);
    expect(loadConfig({ tests: { run: 'bash "x", y', glob: ["a,b"] } }).problems).toEqual([
      "tests.run must not contain commas or double quotes (it goes into the agents' allowlist)",
      "tests.glob entries must be text without commas or quotes",
    ]);
  });
});

describe("spec rules and risk", () => {
  const envOf = (raw) => Object.fromEntries(envLines(loadConfig(raw).config, "app").map((l) => l.split(/=(.*)/s).slice(0, 2)));

  it("exports no spec overrides and keeps new capabilities risky by default", () => {
    const env = envOf({});
    expect(env.FC_SPEC_RULES).toBe("{}");
    expect(env.FC_NEW_CAPABILITY_RISKY).toBe("on");
    expect(env.FC_MIGRATION_RISKY).toBe("on");
    expect(env.FC_SENSITIVE_DATA).toBe("");
  });

  it("exports sensitive-data capabilities and the migration switch, and rejects bad risk lists", () => {
    const risk = { sensitive: ["auth"], sensitive_data: ["capture", "memory"], migration_is_risky: false };
    expect(loadConfig({ risk }).problems).toEqual([]);
    const env = envOf({ risk });
    expect(env.FC_SENSITIVE).toBe("auth");
    expect(env.FC_SENSITIVE_DATA).toBe("capture,memory");
    expect(env.FC_MIGRATION_RISKY).toBe("off");
    expect(env.FC_NEW_CAPABILITY_RISKY).toBe("on");
    expect(loadConfig({ risk: { sensitive: ["auth"], sensitive_data: "capture", migration_is_risky: "no" } }).problems).toEqual([
      "risk.migration_is_risky must be true or false",
      "risk.sensitive_data must be a list of capability names, e.g. [auth, profiles]",
    ]);
    expect(loadConfig({ risk: { sensitive: ["auth", "capture"], sensitive_data: ["capture"] } }).problems).toEqual([
      "risk.sensitive and risk.sensitive_data both list capture",
    ]);
  });

  it("exports the app's spec settings as one line of JSON and the greenfield risk switch", () => {
    const spec = { max_names: 80, module_pattern: "^:?(app|core)([/:]|$)", wiring_lines: ["Navigation:"] };
    const { problems } = loadConfig({ spec, risk: { new_capability_is_risky: false } });
    expect(problems).toEqual([]);
    const env = envOf({ spec, risk: { new_capability_is_risky: false } });
    expect(JSON.parse(env.FC_SPEC_RULES)).toEqual(spec);
    expect(env.FC_NEW_CAPABILITY_RISKY).toBe("off");
    expect(env.FC_SENSITIVE).toBe("");
  });

  it("rejects unknown spec keys, bad numbers, bad regexes and bad labels", () => {
    const { problems } = loadConfig({
      spec: { max_names: -1, warn_names: 2.5, ui_pattern: "(", page_pattern: 3, wiring_lines: ["Forms"], size: 1 },
      risk: { new_capability_is_risky: "no" },
    });
    expect(problems).toEqual([
      "risk.new_capability_is_risky must be true or false",
      "spec.max_names must be a whole number, 0 or more",
      "spec.warn_names must be a whole number, 0 or more",
      "spec.ui_pattern is not a valid regular expression",
      "spec.page_pattern must be one line of text",
      'spec.wiring_lines must be a list of labels ending in a colon, e.g. ["Navigation:"]',
      "spec.size is not a known key (max_names, warn_names, max_pages, light_scenarios, full_scenarios, page_pattern, ui_pattern, data_pattern, module_pattern, wiring_lines, access_lines)",
    ]);
    expect(loadConfig({ spec: [] }).problems).toEqual(["spec must be a mapping"]);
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

describe("postgres.tenant_column", () => {
  it("exports the column and accepts empty to skip the column check", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    expect(envLines(loadConfig({ postgres: { tenant_column: "org_id" } }).config)).toContain("FC_TENANT_COLUMN=org_id");
    expect(loadConfig({ postgres: { tenant_column: "" } }).problems).toEqual([]);
    expect(loadConfig({ postgres: { tenant_column: "Org Id" } }).problems).toEqual([expect.stringContaining("postgres.tenant_column")]);
  });
});

describe("models.build_high and scheduler.max_parallel", () => {
  it("are exported, off by default, and validated", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    const def = envLines(loadConfig({}).config);
    expect(def).toContain("FC_BUILD_HIGH_PROVIDER=");
    const on = loadConfig({ models: { build_high: { provider: "anthropic", model: "claude-sonnet-5-5" } }, scheduler: { max_parallel: 10 } });
    expect(on.problems).toEqual([]);
    expect(envLines(on.config)).toEqual(expect.arrayContaining(["FC_BUILD_HIGH_PROVIDER=anthropic", "FC_BUILD_HIGH_MODEL=claude-sonnet-5-5", "FC_MAX_PARALLEL=10"]));
    expect(loadConfig({ models: { build_high: { provider: "openai", model: "x" } } }).problems).toEqual([expect.stringContaining("build_high.provider")]);
    expect(loadConfig({ models: { build_high: { provider: "anthropic" } } }).problems).toEqual([expect.stringContaining("needs a model")]);
    expect(loadConfig({ scheduler: { max_parallel: 11 } }).problems).toEqual([expect.stringContaining("max_parallel")]);
  });
});

describe("modules", () => {
  it("is off by default, exported, and validated", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    expect(envLines(loadConfig({}).config)).toEqual(expect.arrayContaining(["FC_MODULE_ROOTS=", "FC_MODULE_OWNERS=off"]));
    const on = loadConfig({ modules: { roots: ["apps/api/src/capabilities", "packages/*/src"], aliases: { "@db/": "packages/db/src/" }, owners: true } });
    expect(on.problems).toEqual([]);
    expect(envLines(on.config)).toEqual(expect.arrayContaining(["FC_MODULE_ROOTS=apps/api/src/capabilities,packages/*/src", 'FC_MODULE_ALIASES={"@db/":"packages/db/src/"}', "FC_MODULE_OWNERS=on"]));
    expect(loadConfig({ modules: { roots: "apps", owners: "yes" } }).problems).toHaveLength(2);
  });
});

describe("product", () => {
  it("is off by default, exported, and validated", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    expect(envLines(loadConfig({}).config)).toEqual(expect.arrayContaining(["FC_PRODUCT_CHECK=off", "FC_PRODUCT_PAGES=/"]));
    const on = loadConfig({ features: { product_check: true }, product: { services: ["db", "api", "web"], url: "http://localhost:8090", pages: ["/", "/contacts"], ui_paths: ["apps/web"], setup: "npm run seed:demo" } });
    expect(on.problems).toEqual([]);
    expect(envLines(on.config)).toEqual(expect.arrayContaining(["FC_PRODUCT_CHECK=on", "FC_PRODUCT_SERVICES=db api web", "FC_PRODUCT_URL=http://localhost:8090", "FC_PRODUCT_PAGES=/,/contacts", "FC_PRODUCT_UI_PATHS=apps/web"]));
    expect(loadConfig({ features: { product_check: true } }).problems).toEqual([expect.stringContaining("needs product.services")]);
    expect(loadConfig({ product: { url: "localhost", pages: ["contacts"], services: ["web; rm -rf"] } }).problems).toHaveLength(3);
  });
});

describe("evals", () => {
  it("is off by default, exported, and validated", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    expect(envLines(loadConfig({}).config)).toEqual(expect.arrayContaining(["FC_EVALS=off", "FC_EVAL_MUST_PASS_TAGS=injection", "FC_EVAL_NIGHTLY_RUNS=3"]));
    const on = loadConfig({ features: { evals: true }, evals: { command: "npm run evals", suites: { extraction: 0.9, safety: 1 }, secrets: ["ANTHROPIC_API_KEY"] } });
    expect(on.problems).toEqual([]);
    expect(envLines(on.config)).toEqual(expect.arrayContaining(["FC_EVALS=on", "FC_EVAL_COMMAND=npm run evals", 'FC_EVAL_SUITES={"extraction":0.9,"safety":1}', "FC_EVAL_SECRETS=ANTHROPIC_API_KEY"]));
    expect(loadConfig({ features: { evals: true } }).problems).toEqual([expect.stringContaining("needs evals.command")]);
    expect(loadConfig({ evals: { min_pass: 2, suites: { x: "high" }, nightly_runs: 0, secrets: ["GITHUB_TOKEN"] } }).problems).toHaveLength(4);
  });
});

describe("postgres for builds", () => {
  it("exports the migrate command and validates the image", async () => {
    const { loadConfig, envLines } = await import("./config.mjs");
    const on = loadConfig({ postgres: { migrate: "npm run db:migrate" } });
    expect(on.problems).toEqual([]);
    expect(envLines(on.config)).toContain("FC_PG_MIGRATE=npm run db:migrate");
    expect(loadConfig({ postgres: { image: "bad image; rm" } }).problems).toEqual([expect.stringContaining("postgres.image")]);
  });
});


describe("auto-land config", () => {
  it("is off by default and exports the required checks", () => {
    const { config, problems } = loadConfig({ features: { auto_land: true }, land: { require: ["security", "e2e"] } });
    expect(problems).toEqual([]);
    expect(envLines(config)).toContain("FC_AUTO_LAND=on");
    expect(envLines(config)).toContain("FC_LAND_REQUIRE=security,e2e");
    expect(envLines(loadConfig({}).config)).toContain("FC_AUTO_LAND=off");
    expect(envLines(loadConfig({}).config)).toContain("FC_LAND_SPECS=off");
    expect(envLines(loadConfig({ land: { specs: true } }).config)).toContain("FC_LAND_SPECS=on");
    expect(loadConfig({ land: { specs: "yes" } }).problems).toEqual(["land.specs must be true or false"]);
    expect(loadConfig({ land: { require: "security" } }).problems).toEqual(["land.require must be a list of check names, e.g. [security]"]);
  });
});
