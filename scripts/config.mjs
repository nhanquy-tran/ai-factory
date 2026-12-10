// Reads an app's .factory/config.yml (converted to JSON by `yq -o=json` on the runner) and fills in
// defaults, so every workflow and script sees the same values.
//   node config.mjs env <config.json>            KEY=value lines for $GITHUB_ENV
//   node config.mjs role-files <config.json> <role>  the prompt files for an agent role, in order
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULTS = {
  name: "",
  packs: [],
  mode: "light",
  commands: { check: "npm run check:ci", build: "npm run build", typecheck: "npm run typecheck", lint_fix: "", prepare: "" },
  paths: {
    migrations: "supabase/migrations",
    web_root: "apps/web/src",
    protected: ["docs/", ".github/", ".factory/", ".env"],
    append_only: [],
    sources: ["apps", "packages", "supabase/functions"],
  },
  // How the build runs the test writer's tests. `run` takes test files or folders; `pattern` (a regex on the
  // repo path) finds them in a commit and follows `glob` when an app sets only the glob.
  tests: {
    run: "npx vitest run",
    glob: ["**/*.test.ts", "**/*.test.tsx"],
    pattern: "\\.(test|spec)\\.tsx?$",
    acceptance_dir: "acceptance",
    acceptance_glob: "*.test.ts",
    no_run: "No test files found|SyntaxError|Transform failed",
    // Up to this many scenarios without a test with their title get one more test-writer run (0: off).
    retry_missing: 2,
  },
  // Extra Bash allowlist entries for the agents, e.g. Bash(./gradlew:*).
  tools: { allow: [] },
  // Agent step timeouts in minutes. Gradle apps need more: each test run compiles modules.
  timeouts: { test_writer: 15, developer: 25, debugger: 15, verdict: 10, verifier: 10 },
  // new_capability_is_risky: false lets a greenfield app add capabilities without the risky design sections.
  // sensitive_data: capabilities risky only when their requirements change together with a migration.
  // migration_is_risky: false rates an additive migration normal (the pack's migration gates check it).
  risk: { sensitive: [], sensitive_data: [], new_capability_is_risky: true, migration_is_risky: true },
  // Spec gate overrides (scripts/spec-lint.mjs): built-in rules, then each pack's spec-rules.json, then these.
  spec: {},
  models: {
    build: { provider: "deepseek", model: "deepseek-v4-pro", min_balance_usd: 5 },
    // Risk-high builds on another model, e.g. { provider: anthropic, model: claude-sonnet-5-5 }; empty = models.build.
    build_high: { provider: "", model: "" },
    review: { provider: "anthropic", model: "claude-sonnet-5-5" },
    // Claude Code model per role for desktop agents (`ai-factory agents`), e.g. { developer: sonnet, spec-writer: opus }.
    local: {},
  },
  // Free security scans: secrets (gitleaks) and dependencies (OSV-Scanner) in checks.yml, CodeQL on public repos
  // (security.yml). block fails the check, report warns, off skips.
  security: { secrets: "block", dependencies: "report", codeql: "on" },
  // Local builds on the desktop: at most max_builds heavy builds at once across worktrees (`ai-factory slot`).
  local: { max_builds: 2 },
  // Requirement IDs (e.g. "[A-Z]+-\\d{2,}") that every test must trace to; empty = off. Checked by the pack gates.
  traceability: { id: "" },
  // android-compose pack privacy gate: modules allowed to hold network code, and whether src/main may log.
  android: { network_modules: [], no_logging: false },
  // node-postgres pack: the tenant column every table needs (empty skips that check; RLS and a policy stay required).
  postgres: { tenant_column: "workspace_id", image: "pgvector/pgvector:pg17", migrate: "" },
  // Module boundaries (scripts/module-check.mjs): capability folders under `roots` (one `*` segment allowed) are
  // imported only through their index; `aliases` maps import prefixes to repo paths; `owners` makes every table
  // name its owner capability and lets only that capability write it. Off while roots is empty.
  modules: { roots: [], aliases: {}, owners: false },
  // Product check (features.product_check, workflow product.yml): docker compose up `services`, run `setup`, open
  // `pages` under `url` in Chromium. Runs nightly, by hand, and on PRs that are risk-high or touch `ui_paths`.
  // AI evals (features.evals, workflow evals.yml, scripts/eval-gate.mjs): `command` runs the golden set and writes
  // `results` ({ cases: [{ suite, id, tags, runs: [bool] }] }); EVAL_MODE is replay on PRs, live nightly.
  // Auto-land (features.auto_land, workflow land.yml): checks a factory build PR also needs before it is merged, and
  // whether spec PRs land too once factory/architect passes (merging a spec approves what gets built).
  land: { require: [], specs: false },
  evals: { command: "", results: "evals/results.json", golden: "evals/golden", min_pass: 0.9, suites: {}, must_pass_tags: ["injection"], nightly_runs: 3, secrets: [] },
  product: { services: [], url: "http://localhost:3000", pages: ["/"], ui_paths: [], setup: "", storage_state: "", ignore_console: "" },
  // web_paths: regex for UI work (web lanes); shared_lanes: builds outside UI and migrations that may run together.
  scheduler: { enabled: true, max_parallel: 3, web_lanes: 2, shared_lanes: 1, web_paths: "\\.tsx\\b|apps/web/", min_queue: 5 },
  dashboard: { colour: "#2457d6" },
  // Family Guardian's extras, each off unless the app turns it on (README, docs/adopting.md).
  features: {
    full_mode_label: false,
    spec_in_actions: false,
    watchdog: false,
    evidence: false,
    docs_job: false,
    architecture_check: false,
    claude_fixer: false,
    product_check: false,
    evals: false,
    auto_land: false,
  },
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function merge(base, over) {
  if (!isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(base?.[k]) ? merge(base[k], v) : v;
  return out;
}

// `**/src/test/**/*Test.kt` -> a regex on the repo path.
export function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith("**/", i)) { re += i === 0 ? "(^|/)" : "(.*/)?"; i += 2; }
    else if (glob.startsWith("**", i)) { re += ".*"; i += 1; }
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return `${re}$`;
}

// Keys of `spec:` in config.yml and of a pack's spec-rules.json. An empty pattern turns its rule off.
export const SPEC_KEYS = {
  max_names: "number",
  warn_names: "number",
  max_pages: "number",
  light_scenarios: "number",
  full_scenarios: "number",
  page_pattern: "regex",
  ui_pattern: "regex",
  data_pattern: "regex",
  module_pattern: "regex",
  wiring_lines: "labels",
  access_lines: "labels",
};

export function specProblems(spec, where = "spec") {
  if (!isObject(spec)) return [`${where} must be a mapping`];
  const problems = [];
  for (const [k, v] of Object.entries(spec)) {
    const kind = SPEC_KEYS[k];
    if (!kind) problems.push(`${where}.${k} is not a known key (${Object.keys(SPEC_KEYS).join(", ")})`);
    else if (kind === "number") {
      if (!Number.isInteger(v) || v < 0) problems.push(`${where}.${k} must be a whole number, 0 or more`);
    } else if (kind === "regex") {
      if (typeof v !== "string" || /[\n\r]/.test(v)) problems.push(`${where}.${k} must be one line of text`);
      else {
        try { new RegExp(v); } catch { problems.push(`${where}.${k} is not a valid regular expression`); }
      }
    } else if (!Array.isArray(v) || !v.every((l) => typeof l === "string" && /^\w[\w ]*:$/.test(l))) {
      problems.push(`${where}.${k} must be a list of labels ending in a colon, e.g. ["Navigation:"]`);
    }
  }
  return problems;
}

export function loadConfig(raw) {
  const problems = [];
  if (!isObject(raw)) return { config: DEFAULTS, problems: ["config is empty or not a mapping"] };
  const config = merge(DEFAULTS, raw);
  if (raw.tests?.glob !== undefined && raw.tests?.pattern === undefined) {
    config.tests = { ...config.tests, pattern: [].concat(config.tests.glob).map(globToRegex).join("|") };
  }
  if (!["light", "full"].includes(config.mode)) problems.push(`mode must be light or full, not ${config.mode}`);
  for (const role of ["build", "review"]) {
    if (!["deepseek", "anthropic"].includes(config.models[role].provider)) problems.push(`models.${role}.provider must be deepseek or anthropic`);
  }
  for (const [k, v] of Object.entries(config.commands)) if (/[\n\r]/.test(v)) problems.push(`commands.${k} must be one line`);
  for (const [k, v] of Object.entries(config.features)) if (typeof v !== "boolean") problems.push(`features.${k} must be true or false`);
  for (const k of ["run", "pattern", "acceptance_dir", "acceptance_glob", "no_run"]) {
    if (typeof config.tests[k] !== "string" || /[\n\r]/.test(config.tests[k])) problems.push(`tests.${k} must be one line of text`);
  }
  if (!Number.isInteger(config.tests.retry_missing) || config.tests.retry_missing < 0) problems.push("tests.retry_missing must be a whole number, 0 or more");
  if (!config.tests.run) problems.push("tests.run is empty: the red and green gates cannot run the tests");
  else if (/[,"]/.test(config.tests.run)) problems.push("tests.run must not contain commas or double quotes (it goes into the agents' allowlist)");
  for (const k of ["pattern", "no_run"]) {
    try { new RegExp(config.tests[k]); } catch { problems.push(`tests.${k} is not a valid regular expression`); }
  }
  if (!Array.isArray(config.tests.glob) || !config.tests.glob.length) problems.push("tests.glob must be a non-empty list");
  else if (config.tests.glob.some((g) => typeof g !== "string" || /[,"\n\r]/.test(g))) problems.push("tests.glob entries must be text without commas or quotes");
  if (!Array.isArray(config.tools.allow) || config.tools.allow.some((t) => typeof t !== "string" || /[,"\n\r]/.test(t))) {
    problems.push("tools.allow must be a list of allowlist entries without commas or quotes, e.g. Bash(./gradlew:*)");
  }
  if (!isObject(config.models.local) || Object.values(config.models.local).some((m) => typeof m !== "string" || !/^[\w.-]+$/.test(m))) {
    problems.push("models.local must map roles to Claude Code model names, e.g. { developer: sonnet }");
  }
  if (typeof config.traceability.id !== "string") problems.push("traceability.id must be a regular expression as text");
  else if (config.traceability.id) {
    try { new RegExp(config.traceability.id); } catch { problems.push("traceability.id is not a valid regular expression"); }
  }
  if (!["", "deepseek", "anthropic"].includes(config.models.build_high.provider)) problems.push("models.build_high.provider must be deepseek, anthropic or empty");
  if (config.models.build_high.provider && !config.models.build_high.model) problems.push("models.build_high needs a model, e.g. claude-sonnet-5-5");
  if (!Number.isInteger(config.scheduler.max_parallel) || config.scheduler.max_parallel < 1 || config.scheduler.max_parallel > 10) {
    problems.push("scheduler.max_parallel must be a whole number from 1 to 10");
  }
  if (!Array.isArray(config.modules.roots) || config.modules.roots.some((r) => typeof r !== "string" || r.includes(","))) problems.push("modules.roots must be a list of folders, e.g. [apps/api/src/capabilities, packages/*/src]");
  if (!isObject(config.modules.aliases) || Object.values(config.modules.aliases).some((v) => typeof v !== "string")) problems.push('modules.aliases must map import prefixes to folders, e.g. { "@db/": packages/db/src/ }');
  const ev = config.evals;
  const rate = (x) => typeof x === "number" && x >= 0 && x <= 1;
  for (const k of ["command", "results", "golden"]) if (typeof ev[k] !== "string") problems.push(`evals.${k} must be a string`);
  if (!rate(ev.min_pass)) problems.push("evals.min_pass must be a number from 0 to 1, e.g. 0.9");
  if (!isObject(ev.suites) || !Object.values(ev.suites).every(rate)) problems.push("evals.suites must map suite names to a minimum pass rate from 0 to 1");
  if (!Array.isArray(ev.must_pass_tags) || ev.must_pass_tags.some((t) => typeof t !== "string" || !/^[\w:-]+$/.test(t))) problems.push("evals.must_pass_tags must be a list of tags");
  if (!Number.isInteger(ev.nightly_runs) || ev.nightly_runs < 1 || ev.nightly_runs > 10) problems.push("evals.nightly_runs must be a whole number from 1 to 10");
  if (typeof config.land?.specs !== "boolean") problems.push("land.specs must be true or false");
  if (!Array.isArray(config.land?.require) || config.land.require.some((t) => typeof t !== "string" || !t.trim() || t.includes(","))) problems.push("land.require must be a list of check names, e.g. [security]");
  if (!Array.isArray(ev.secrets) || ev.secrets.some((t) => typeof t !== "string" || !/^[A-Z_][A-Z0-9_]*$/.test(t) || t === "GITHUB_TOKEN")) problems.push("evals.secrets must list secret names, e.g. [ANTHROPIC_API_KEY]");
  if (config.features.evals && !ev.command) problems.push("features.evals needs evals.command (runs the golden set, writes evals.results)");
  const pr = config.product;
  const names = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x && !x.includes(","));
  if (!names(pr.services) || pr.services.some((x) => !/^[\w.-]+$/.test(x))) problems.push("product.services must be a list of docker compose service names");
  if (typeof pr.url !== "string" || !/^https?:\/\/[^\s]+$/.test(pr.url)) problems.push("product.url must be an http(s) URL, e.g. http://localhost:3000");
  if (!names(pr.pages) || !pr.pages.length || pr.pages.some((x) => !x.startsWith("/"))) problems.push("product.pages must list paths starting with /");
  if (!names(pr.ui_paths)) problems.push("product.ui_paths must be a list of folders");
  for (const k of ["setup", "storage_state", "ignore_console"]) if (typeof pr[k] !== "string") problems.push(`product.${k} must be a string`);
  if (config.features.product_check && !pr.services.length) problems.push("features.product_check needs product.services (the compose services to start)");
  if (typeof config.modules.owners !== "boolean") problems.push("modules.owners must be true or false");
  if (typeof config.postgres.image !== "string" || !/^[\w./:@-]+$/.test(config.postgres.image)) problems.push("postgres.image must be a Docker image, e.g. pgvector/pgvector:pg17");
  if (typeof config.postgres.migrate !== "string") problems.push('postgres.migrate must be a command, e.g. "npm run db:migrate"');
  if (typeof config.postgres.tenant_column !== "string" || !/^([a-z_][a-z0-9_]*)?$/.test(config.postgres.tenant_column)) {
    problems.push("postgres.tenant_column must be a lower-case column name such as workspace_id, or empty");
  }
  if (!Array.isArray(config.android.network_modules) || config.android.network_modules.some((m) => typeof m !== "string" || /[,\n\r]/.test(m))) {
    problems.push("android.network_modules must be a list of module paths, e.g. [data/ai-summary]");
  }
  if (typeof config.android.no_logging !== "boolean") problems.push("android.no_logging must be true or false");
  for (const k of ["secrets", "dependencies"]) if (!["block", "report", "off"].includes(config.security?.[k])) problems.push(`security.${k} must be block, report or off`);
  if (!["on", "off"].includes(config.security?.codeql)) problems.push("security.codeql must be on or off");
  if (!(Number.isInteger(config.local?.max_builds) && config.local.max_builds >= 0)) problems.push("local.max_builds must be a whole number (0 turns the limit off)");
  // scope: risk-based check and build for local gates (scripts/gates-scope.mjs; pack defaults in packs/<pack>/scope.json).
  if (raw.scope !== undefined) {
    const s = raw.scope;
    if (!isObject(s)) problems.push("scope must be a mapping, e.g. { enabled: true }");
    else {
      if (s.enabled !== undefined && typeof s.enabled !== "boolean") problems.push("scope.enabled must be true or false");
      if (s.full_on_risk !== undefined && typeof s.full_on_risk !== "boolean") problems.push("scope.full_on_risk must be true or false");
      if (s.max_modules !== undefined && !(Number.isInteger(s.max_modules) && s.max_modules >= 0)) problems.push("scope.max_modules must be a whole number");
      if (s.full_paths !== undefined) {
        try { new RegExp(s.full_paths); } catch { problems.push("scope.full_paths is not a valid regular expression"); }
      }
      for (const k of ["check", "build"]) if (s[k] !== undefined && (typeof s[k] !== "string" || /[\n\r]/.test(s[k]))) problems.push(`scope.${k} must be one line`);
    }
  }
  for (const k of ["new_capability_is_risky", "migration_is_risky"]) if (typeof config.risk[k] !== "boolean") problems.push(`risk.${k} must be true or false`);
  const capLists = ["sensitive", "sensitive_data"].map((k) => [k, config.risk[k]]);
  for (const [k, caps] of capLists) {
    if (!Array.isArray(caps) || caps.some((c) => typeof c !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(c))) problems.push(`risk.${k} must be a list of capability names, e.g. [auth, profiles]`);
  }
  if (capLists.every(([, caps]) => Array.isArray(caps))) {
    const both = config.risk.sensitive.filter((c) => config.risk.sensitive_data.includes(c));
    if (both.length) problems.push(`risk.sensitive and risk.sensitive_data both list ${both.join(", ")}`);
  }
  problems.push(...specProblems(config.spec));
  return { config, problems };
}

const list = (a) => (a || []).join(",");
const onOff = (v) => (v ? "on" : "off");

const testsAreDefault = (c) => c.tests.run === DEFAULTS.tests.run && c.tools.allow.length === 0;

// Appended to every build agent's allowlist; empty for an app on the Vitest defaults, so its runs do not change.
export function extraTools(c) {
  const extra = [...c.tools.allow];
  if (c.tests.run !== DEFAULTS.tests.run) extra.unshift(`Bash(${c.tests.run}:*)`);
  return extra.length ? `,${extra.join(",")}` : "";
}

// One line added to the build agents' prompts when the app does not use npm and Vitest; empty otherwise.
export function agentCommands(c) {
  if (testsAreDefault(c)) return "";
  return [
    "This app's commands replace the npm and Vitest commands named in the prompts:",
    `run tests with \`${c.tests.run} <test files or folders>\`,`,
    `check with \`${c.commands.check}\`,`,
    `build with \`${c.commands.build}\`;`,
    `test files match ${c.tests.glob.map((g) => `\`${g}\``).join(" or ")};`,
    `hidden acceptance tests go in \`${c.tests.acceptance_dir}/<change>/${c.tests.acceptance_glob}\`.`,
  ].join(" ");
}

export function envLines(config, repoName = "") {
  const c = config;
  const vars = {
    FC_NAME: c.name || repoName,
    FC_GIT_NAME: `${repoName || "app"}-factory`,
    FC_MODE: c.mode,
    FC_PACKS: list(c.packs),
    FC_CHECK: c.commands.check,
    FC_BUILD: c.commands.build,
    FC_LINT_FIX: c.commands.lint_fix,
    FC_PREPARE: c.commands.prepare,
    FC_TYPECHECK: c.commands.typecheck,
    FC_MIGRATIONS: c.paths.migrations,
    FC_WEB_ROOT: c.paths.web_root,
    FC_PROTECTED: list(c.paths.protected),
    FC_APPEND_ONLY: list(c.paths.append_only),
    FC_SOURCES: list(c.paths.sources),
    FC_SENSITIVE: list(c.risk.sensitive),
    FC_SENSITIVE_DATA: list(c.risk.sensitive_data),
    FC_NEW_CAPABILITY_RISKY: onOff(c.risk.new_capability_is_risky),
    FC_MIGRATION_RISKY: onOff(c.risk.migration_is_risky),
    FC_SPEC_RULES: JSON.stringify(c.spec),
    FC_TEST_RUN: c.tests.run,
    FC_TEST_GLOBS: list(c.tests.glob),
    FC_TEST_PATTERN: c.tests.pattern,
    FC_ACCEPTANCE_DIR: c.tests.acceptance_dir,
    FC_ACCEPTANCE_GLOB: c.tests.acceptance_glob,
    FC_TEST_NO_RUN: c.tests.no_run,
    FC_TEST_RETRY_MAX: String(c.tests.retry_missing),
    FC_TRACE_ID: c.traceability.id,
    FC_ANDROID_NETWORK_MODULES: list(c.android.network_modules),
    FC_ANDROID_NO_LOGGING: onOff(c.android.no_logging),
    FC_TENANT_COLUMN: c.postgres.tenant_column,
    FC_PG_MIGRATE: c.postgres.migrate,
    FC_MODULE_ROOTS: list(c.modules.roots),
    FC_MODULE_ALIASES: JSON.stringify(c.modules.aliases),
    FC_MODULE_OWNERS: onOff(c.modules.owners),
    FC_EVALS: onOff(c.features.evals),
    FC_EVAL_COMMAND: c.evals.command,
    FC_EVAL_RESULTS: c.evals.results,
    FC_EVAL_GOLDEN: c.evals.golden,
    FC_EVAL_MIN_PASS: String(c.evals.min_pass),
    FC_EVAL_SUITES: JSON.stringify(c.evals.suites),
    FC_EVAL_MUST_PASS_TAGS: list(c.evals.must_pass_tags),
    FC_EVAL_NIGHTLY_RUNS: String(c.evals.nightly_runs),
    FC_EVAL_SECRETS: list(c.evals.secrets),
    FC_PRODUCT_CHECK: onOff(c.features.product_check),
    FC_AUTO_LAND: onOff(c.features.auto_land),
    FC_LAND_REQUIRE: list(c.land.require),
    FC_LAND_SPECS: onOff(c.land.specs),
    FC_PRODUCT_SERVICES: c.product.services.join(" "),
    FC_PRODUCT_URL: c.product.url,
    FC_PRODUCT_PAGES: list(c.product.pages),
    FC_PRODUCT_UI_PATHS: list(c.product.ui_paths),
    FC_PRODUCT_SETUP: c.product.setup,
    FC_PRODUCT_STORAGE_STATE: c.product.storage_state,
    FC_PRODUCT_IGNORE_CONSOLE: c.product.ignore_console,
    FC_TOOLS_EXTRA: extraTools(c),
    FC_SECURITY_SECRETS: c.security.secrets,
    FC_SECURITY_DEPENDENCIES: c.security.dependencies,
    FC_SECURITY_CODEQL: c.security.codeql,
    FC_AGENT_COMMANDS: agentCommands(c),
    FC_TIMEOUT_TEST_WRITER: String(c.timeouts.test_writer),
    FC_TIMEOUT_DEVELOPER: String(c.timeouts.developer),
    FC_TIMEOUT_DEBUGGER: String(c.timeouts.debugger),
    FC_TIMEOUT_VERDICT: String(c.timeouts.verdict),
    FC_TIMEOUT_VERIFIER: String(c.timeouts.verifier),
    FC_BUILD_PROVIDER: c.models.build.provider,
    FC_BUILD_MODEL: c.models.build.model,
    FC_MIN_BALANCE: String(c.models.build.min_balance_usd),
    FC_BUILD_HIGH_PROVIDER: c.models.build_high.provider,
    FC_BUILD_HIGH_MODEL: c.models.build_high.model,
    FC_REVIEW_PROVIDER: c.models.review.provider,
    FC_REVIEW_MODEL: c.models.review.model,
    FC_SCHEDULER: c.scheduler.enabled ? "on" : "off",
    FC_MAX_PARALLEL: String(c.scheduler.max_parallel),
    FC_WEB_LANES: String(c.scheduler.web_lanes),
    FC_SHARED_LANES: String(c.scheduler.shared_lanes),
    FC_WEB_PATHS: c.scheduler.web_paths,
    FC_MIN_QUEUE: String(c.scheduler.min_queue),
    FC_FULL_MODE_LABEL: onOff(c.features.full_mode_label),
    FC_SPEC_IN_ACTIONS: onOff(c.features.spec_in_actions),
    FC_WATCHDOG: onOff(c.features.watchdog),
    FC_EVIDENCE: onOff(c.features.evidence),
    FC_DOCS_JOB: onOff(c.features.docs_job),
    FC_ARCHITECTURE_CHECK: onOff(c.features.architecture_check),
    FC_CLAUDE_FIXER: onOff(c.features.claude_fixer),
  };
  return Object.entries(vars).map(([k, v]) => `${k}=${v ?? ""}`);
}

// Core role prompt, then each pack's rules for that role, then the app's overlay.
export function roleFiles(config, role, root = ".") {
  const files = [
    `.factory/core/agents/${role}.md`,
    ...config.packs.map((p) => `.factory/core/packs/${p}/rules/${role}.md`),
    `.factory/overlay/${role}.md`,
  ];
  return files.filter((f) => existsSync(join(root, f)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [cmd, file, role] = process.argv.slice(2);
  const { config, problems } = loadConfig(JSON.parse(readFileSync(file, "utf8") || "null"));
  if (problems.length) {
    for (const p of problems) console.error(`::error::.factory/config.yml: ${p}`);
    process.exit(1);
  }
  const repoName = (process.env.GITHUB_REPOSITORY || "").split("/")[1] || "";
  if (cmd === "env") console.log(envLines(config, repoName).join("\n"));
  else if (cmd === "role-files") console.log(roleFiles(config, role).map((f) => `\`${f}\``).join(", then "));
  else { console.error("usage: config.mjs env|role-files <config.json> [role]"); process.exit(2); }
}
