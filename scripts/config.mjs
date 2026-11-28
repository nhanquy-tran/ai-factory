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
  risk: { sensitive: [] },
  models: {
    build: { provider: "deepseek", model: "deepseek-v4-pro", min_balance_usd: 5 },
    review: { provider: "anthropic", model: "claude-sonnet-5-5" },
  },
  scheduler: { enabled: true, max_parallel: 3, web_lanes: 2, min_queue: 5 },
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
  },
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function merge(base, over) {
  if (!isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(base?.[k]) ? merge(base[k], v) : v;
  return out;
}

export function loadConfig(raw) {
  const problems = [];
  if (!isObject(raw)) return { config: DEFAULTS, problems: ["config is empty or not a mapping"] };
  const config = merge(DEFAULTS, raw);
  if (!["light", "full"].includes(config.mode)) problems.push(`mode must be light or full, not ${config.mode}`);
  for (const role of ["build", "review"]) {
    if (!["deepseek", "anthropic"].includes(config.models[role].provider)) problems.push(`models.${role}.provider must be deepseek or anthropic`);
  }
  for (const [k, v] of Object.entries(config.commands)) if (/[\n\r]/.test(v)) problems.push(`commands.${k} must be one line`);
  for (const [k, v] of Object.entries(config.features)) if (typeof v !== "boolean") problems.push(`features.${k} must be true or false`);
  return { config, problems };
}

const list = (a) => (a || []).join(",");
const onOff = (v) => (v ? "on" : "off");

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
    FC_BUILD_PROVIDER: c.models.build.provider,
    FC_BUILD_MODEL: c.models.build.model,
    FC_MIN_BALANCE: String(c.models.build.min_balance_usd),
    FC_REVIEW_PROVIDER: c.models.review.provider,
    FC_REVIEW_MODEL: c.models.review.model,
    FC_SCHEDULER: c.scheduler.enabled ? "on" : "off",
    FC_MAX_PARALLEL: String(c.scheduler.max_parallel),
    FC_WEB_LANES: String(c.scheduler.web_lanes),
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
