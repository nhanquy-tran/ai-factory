// Onboards an app onto the factory: detects its layout, writes .factory/config.yml, the workflow callers,
// the setup action, agent pointers, skills, OpenSpec folders and ignore rules. Idempotent: an existing file
// is never overwritten, so a second run only fills what is missing. See docs/adopting.md.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { loadConfig } from "./config.mjs";

export const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = "nhanquy-tran/ai-factory";
export const OPENSPEC = "@fission-ai/openspec@2.1.0";

export const BASE_CALLERS = [
  "factory-architect.yml",
  "factory-build.yml",
  "factory-review.yml",
  "factory-router.yml",
  "factory-scheduler.yml",
  "factory-security.yml",
  "factory-spec-approved.yml",
  "factory-sync.yml",
];
export const FEATURE_CALLERS = {
  spec_in_actions: "factory-spec.yml",
  watchdog: "factory-watchdog.yml",
  evidence: "factory-evidence.yml",
  docs_job: "factory-docs.yml",
  architecture_check: "factory-architecture.yml",
  claude_fixer: "claude.yml",
  product_check: "factory-product.yml",
  evals: "factory-evals.yml",
  auto_land: "factory-land.yml",
};
export const LIGHT_ROLES = ["architect", "debugger", "developer", "quality-reviewer", "spec-reviewer", "spec-writer", "test-writer"];
export const FULL_ROLES = [...LIGHT_ROLES, "verifier", "docs-writer", "architecture-steward"];
export const LABELS = {
  ready: ["0E8A16", "Spec approved; the factory may build it"],
  "build-now": ["1D76DB", "Build this issue now"],
  "in-progress": ["FBCA04", "The factory is building it"],
  "in-review": ["5319E7", "Factory PR waiting for review"],
  "needs-human": ["D93F0B", "The factory stopped; a person decides"],
  "on-hold": ["C5DEF5", "Do not build yet"],
  spec: ["BFD4F2", "OpenSpec change PR"],
  factory: ["000000", "Made or handled by the AI factory"],
  // Labels the workflows add along the way; created up front so no step fails on a missing label (mycrm #7, #13).
  autopilot: ["0E8A16", "The factory writes the spec too"],
  "needs-spec": ["C2E0C6", "Waiting for a spec"],
  "spec-in-progress": ["FEF2C0", "The spec writer is working on it"],
  "spec-review": ["D4C5F9", "Spec PR waiting for review"],
  "risk-high": ["B60205", "Risk tier high: architect review on the spec, two review stages on the build"],
  "test-arbitrated": ["E99695", "A test was changed after arbitration; check it"],
  "review-changes-needed": ["D93F0B", "AI reviewer asked for changes on the latest commit"],
  "review-overruled": ["0E8A16", "The owner overruled the AI review on this commit (medium and low findings only)"],
  "architect-changes-needed": ["D93F0B", "Architect asked for design changes before the spec is merged"],
  "usage-limit": ["FBCA04", "Stopped by a Claude usage limit; the scheduler re-queues it after the reset"],
  "migration-approved": ["0E8A16", "The owner approved a destructive migration"],
  "evals-approved": ["0E8A16", "The owner approved removing or changing golden eval cases"],
  "factory-state": ["EDEDED", "The scheduler's Factory state issue"],
  architecture: ["C5DEF5", "Architecture review"],
  docs: ["C5DEF5", "Documentation update"],
};

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const titleCase = (s) => s.replace(/^@[^/]+\//, "").split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

function workspaceDirs(root, pkg) {
  const globs = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
  const dirs = [];
  for (const g of globs) {
    if (g.endsWith("/*")) {
      const base = join(root, g.slice(0, -2));
      if (existsSync(base)) for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory()) dirs.push(join(g.slice(0, -2), d.name));
    } else dirs.push(g);
  }
  return dirs.filter((d) => existsSync(join(root, d, "package.json")));
}

const deps = (pkg) => ({ ...pkg.dependencies, ...pkg.devDependencies });

const GRADLE_FILES = ["settings.gradle.kts", "settings.gradle", "gradlew"];
export const isGradle = (root) => GRADLE_FILES.some((f) => existsSync(join(root, f)));

// The test settings a Gradle (Android) app needs; the npm defaults live in config.mjs.
export const GRADLE_TESTS = {
  run: "bash .factory/core/packs/android-compose/gradle-test.sh",
  glob: ["**/src/test/**/*.kt"],
  acceptance_dir: "app/src/test/kotlin/acceptance",
  acceptance_glob: "*Test.kt",
  no_run: "No test files found|No tests found for given includes|e: .*Expecting",
};

// Reads settings.gradle(.kts) and folders; never runs Gradle.
function detectGradle(root) {
  const settingsFile = ["settings.gradle.kts", "settings.gradle"].map((f) => join(root, f)).find(existsSync);
  const settings = settingsFile ? readFileSync(settingsFile, "utf8") : "";
  const name = /rootProject\.name\s*=\s*["']([^"']+)["']/.exec(settings)?.[1] ?? root.split(/[\\/]/).pop();
  const includes = [...settings.matchAll(/^\s*include\s*\(?([^)\n]*)/gm)].map((m) => m[1]).join(" ");
  const modules = [...includes.matchAll(/["']:([\w.-]+)/g)].map((m) => m[1]);
  const pkgPath = join(root, "package.json");
  const pkg = existsSync(pkgPath) ? readJson(pkgPath) : {};
  return {
    kind: "gradle",
    name: titleCase(name),
    description: pkg.description ?? "",
    packs: ["android-compose"],
    commands: { check: "./gradlew testDebugUnitTest lintDebug", build: "./gradlew assembleDebug", typecheck: "./gradlew compileDebugKotlin", lint_fix: "" },
    paths: {
      migrations: "",
      web_root: existsSync(join(root, "app/src/main")) ? "app/src/main" : ".",
      sources: modules.length ? [...new Set(modules)] : ["app"],
    },
    tests: GRADLE_TESTS,
    tools: { allow: ["Bash(./gradlew:*)"] },
    hasOpenspec: Boolean(deps(pkg)["@fission-ai/openspec"]),
  };
}

// An npm app wins when its package.json has scripts of its own; a Gradle app may keep a tools-only one.
const npmApp = (root) => {
  const p = join(root, "package.json");
  return existsSync(p) && Object.keys(readJson(p).scripts ?? {}).some((k) => k !== "factory:core");
};

// Reads package.json files (or the Gradle settings) and folders; never runs anything.
export function detect(root) {
  if (isGradle(root) && !npmApp(root)) return detectGradle(root);
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) throw new Error(`no package.json, settings.gradle(.kts) or gradlew in ${root}: the factory supports npm and Gradle projects`);
  const pkg = readJson(pkgPath);
  const scripts = pkg.scripts ?? {};
  const all = [{ dir: ".", pkg }, ...workspaceDirs(root, pkg).map((dir) => ({ dir, pkg: readJson(join(root, dir, "package.json")) }))];

  const next = all.find((w) => deps(w.pkg).next);
  const webDir = next?.dir ?? ".";
  const srcApp = join(webDir, "src", "app");
  const webRoot = existsSync(join(root, srcApp)) ? join(webDir, "src") : webDir;
  const packs = [];
  const supabase = existsSync(join(root, "supabase"));
  const pgDir = ["packages/db/migrations", "db/migrations", "migrations"].find((d) => existsSync(join(root, d)));
  if (next || supabase) packs.push("nextjs-supabase");
  else if (pgDir || all.some((w) => deps(w.pkg).pg || deps(w.pkg).postgres)) packs.push("node-postgres");
  if (all.some((w) => deps(w.pkg).wxt)) packs.push("extension-wxt");

  const run = (name) => (scripts[name] ? `npm run ${name}` : "");
  // Without a check script, chain what exists so the build gate is never tests alone.
  const check = run("check:ci") || run("check") || ["typecheck", "lint", "test"].map(run).filter(Boolean).join(" && ") || "npm test";
  const eslintDir = webDir === "." ? "" : `cd ${webDir.replace(/\\/g, "/")} && `;
  return {
    kind: "npm",
    name: titleCase(pkg.name || root.split(/[\\/]/).pop()),
    description: pkg.description ?? "",
    packs,
    commands: {
      check,
      build: run("build"),
      typecheck: run("typecheck"),
      lint_fix: all.some((w) => deps(w.pkg).eslint) ? `${eslintDir}npx eslint --fix .` : "",
    },
    paths: {
      migrations: supabase ? "supabase/migrations" : packs.includes("node-postgres") ? pgDir ?? "packages/db/migrations" : "",
      web_root: webRoot.replace(/\\/g, "/").replace(/^\.\/?/, "") || ".",
      sources: all.length > 1 ? [...new Set(all.slice(1).map((w) => w.dir.split(/[\\/]/)[0]))] : ["src"],
    },
    hasOpenspec: Boolean(deps(pkg)["@fission-ai/openspec"]),
  };
}

const q = (s) => (/^[\w./-]+$/.test(s) ? s : JSON.stringify(s));

export function configYaml(d, ref = "v1") {
  const lines = [
    `# AI factory settings for ${d.name}. Every key is optional; docs: https://github.com/${REPO}/blob/main/docs/adopting.md`,
    `factory: ${ref}`,
    `name: ${q(d.name)}`,
    `packs: [${d.packs.join(", ")}]`,
    "mode: light",
    "commands:",
    ...Object.entries(d.commands).filter(([, v]) => v).map(([k, v]) => `  ${k}: ${q(v)}`),
    "paths:",
    ...(d.paths.migrations ? [`  migrations: ${d.paths.migrations}`] : []),
    `  web_root: ${q(d.paths.web_root)}`,
    "  protected: [docs/, .github/, .factory/, .env]",
    `  sources: [${d.paths.sources.join(", ")}]`,
    ...(d.tests
      ? [
          "tests:",
          ...Object.entries(d.tests).map(([k, v]) => `  ${k}: ${Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(", ")}]` : JSON.stringify(v)}`),
          "tools:",
          `  allow: [${d.tools.allow.map((x) => JSON.stringify(x)).join(", ")}]`,
          "# Gradle compiles modules on every test run; give the agents more time than the npm defaults (15, 25, 15, 10, 10).",
          "timeouts: { test_writer: 35, developer: 50, debugger: 30, verdict: 15, verifier: 15 }",
        ]
      : []),
    "risk:",
    "  sensitive: []   # capabilities that always get the architect and two review stages, e.g. [auth, payments]",
    "models:",
    "  build: { provider: deepseek, model: deepseek-v4-pro, min_balance_usd: 5 }",
    "  review: { provider: anthropic, model: claude-sonnet-5-5 }",
    "# Builds run when an issue gets `build-now` or the build is dispatched; turn the scheduler on once a pilot build passed.",
    "scheduler: { enabled: false, max_parallel: 3, web_lanes: 2, min_queue: 5 }",
    'dashboard: { colour: "#2457d6" }',
  ];
  return lines.join("\n") + "\n";
}

const CALL_RE = new RegExp(`(${REPO.replace("/", "\\/")}\\/\\.github\\/workflows\\/[\\w.-]+)@v1\\b`, "g");
export const withRef = (text, ref) => (ref === "v1" ? text : text.replace(CALL_RE, `$1@${ref}`).replace(/factory_ref: v1\b/g, `factory_ref: ${ref}`));

export function ciJob(ref = "v1") {
  return withRef(
    [
      "  # Factory checks from nhanquy-tran/ai-factory: spec gate on spec/* PRs and the stack pack's CI checks.",
      "  factory:",
      `    uses: ${REPO}/.github/workflows/checks.yml@v1`,
      "    with:",
      "      factory_ref: v1",
    ].join("\n") + "\n",
    ref,
  );
}

export function ciYaml(d, ref = "v1") {
  const steps = [d.commands.check, d.commands.build].filter(Boolean).map((c) => `      - run: ${c}`);
  return [
    "name: CI",
    "",
    "on:",
    "  pull_request:",
    "  push:",
    "    branches: [main]",
    "  # The factory dispatches CI on its branch: PRs opened with the workflow token start no workflows.",
    "  workflow_dispatch:",
    "",
    "concurrency:",
    "  group: ci-${{ github.ref }}",
    "  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
    "",
    "permissions:",
    "  contents: read",
    "  pull-requests: read",
    "",
    "jobs:",
    "  check:",
    "    runs-on: ubuntu-latest",
    `    timeout-minutes: ${d.kind === "gradle" ? 30 : 15}`,
    "    steps:",
    "      - uses: actions/checkout@v5",
    "      - uses: ./.github/actions/setup",
    ...steps,
    "",
    ciJob(ref),
  ].join("\n");
}

// Adds what the factory needs to an existing ci.yml: a workflow_dispatch trigger (the build dispatches CI),
// pull-requests: read (the spec gate reads labels) and the factory job, appended when `jobs:` is the last
// top-level key. Anything it cannot place safely comes back as a problem to fix by hand.
export function patchCi(text, ref = "v1") {
  let out = text;
  const problems = [];
  if (!/^\s+workflow_dispatch:/m.test(out)) {
    if (/^on:[ \t]*\n/m.test(out)) out = out.replace(/^on:[ \t]*\n/m, (m) => `${m}  workflow_dispatch:\n`);
    else problems.push("ci.yml `on:` is not a mapping; add a workflow_dispatch trigger by hand");
  }
  const perms = /^permissions:[ \t]*\n((?:[ \t]+.*\n)*)/m.exec(out);
  if (perms && !/pull-requests:/.test(perms[1])) out = out.replace(/^permissions:[ \t]*\n/m, (m) => `${m}  pull-requests: read\n`);
  if (!out.includes(`${REPO}/.github/workflows/checks.yml`)) {
    const top = [...out.matchAll(/^([A-Za-z_][\w-]*):/gm)].map((m) => m[1]);
    if (top.at(-1) === "jobs") out = out.replace(/\n*$/, "\n\n") + ciJob(ref);
    else problems.push("jobs: is not the last top-level key in ci.yml; add the factory job by hand");
  }
  return { text: out, changed: out !== text, problem: problems.join("; ") || undefined };
}

// model: the Claude Code model for this role on the desktop (models.local in the config), e.g. sonnet.
export function agentStub(role, packs, model) {
  const packFiles = packs.map((p) => `\`.factory/core/packs/${p}/rules/${role}.md\` if it exists`);
  const files = [`\`.factory/core/agents/${role}.md\``, ...packFiles, `\`.factory/overlay/${role}.md\` if it exists`];
  return [
    "---",
    `name: ${role}`,
    `description: The ${role} of the AI factory (${REPO}). Use for this role on the desktop.`,
    ...(model ? [`model: ${model}`] : []),
    "---",
    "",
    `Follow these files exactly, in this order: ${files.join(", then ")}.`,
    "",
    "If `.factory/core/` is missing, run `npm run factory:core` first (it clones the factory at the version in `.factory/config.yml`).",
    "",
  ].join("\n");
}

// Rewrites the factory's desktop agent pointers from the config (packs, models.local). Only files that are
// factory pointers (they name the factory repo) or missing light roles are written; an app's own agents stay.
export function writeAgents(root) {
  const path = join(root, ".factory/config.yml");
  if (!existsSync(path)) throw new Error(".factory/config.yml is missing (run init)");
  const { config, problems } = loadConfig(parse(readFileSync(path, "utf8")));
  if (problems.length) throw new Error(problems.join("; "));
  const dir = join(root, ".claude/agents");
  const present = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)) : [];
  const roles = [...new Set([...LIGHT_ROLES, ...Object.keys(config.models.local), ...present])];
  const written = [];
  for (const role of roles) {
    const file = join(dir, `${role}.md`);
    if (existsSync(file) && !readFileSync(file, "utf8").includes(REPO)) continue;
    if (!existsSync(join(CORE, "agents", `${role}.md`))) continue;
    const text = agentStub(role, config.packs, config.models.local[role]);
    // A Windows checkout has CRLF; only a real change counts as a write.
    if (existsSync(file) && readFileSync(file, "utf8").replace(/\r\n?/g, "\n") === text) continue;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    written.push(`.claude/agents/${role}.md`);
  }
  return written;
}

// The core's one runtime dependency (yaml) lets its scripts read .factory/config.yml when run by hand.
const coreScript = (ref) =>
  `node -e "require('fs').rmSync('.factory/core',{recursive:true,force:true})" && git clone -q --depth 1 --branch ${ref} https://github.com/${REPO} .factory/core && npm --prefix .factory/core ci --omit=dev --no-audit --no-fund --silent`;

function openspecConfig(d) {
  return [
    "schema: spec-driven",
    "",
    "context: |",
    `  ${d.name}${d.description ? `: ${d.description}` : ""}.`,
    "  Read CLAUDE.md and docs/decisions/ before writing any artifact. Prefer the simplest design that works.",
    "",
    "rules:",
    "  proposal:",
    "    - Keep proposals under 400 words",
    "    - Always state what is out of scope",
    "    - Link the GitHub issue number the change implements",
    "  specs:",
    "    - Every requirement has at least one scenario written as GIVEN/WHEN/THEN that a test can verify",
    "  tasks:",
    "    - The first task of every change writes or updates the tests for the scenarios",
    "    - The last task runs the check command and fixes all failures",
    "",
  ].join("\n");
}

const CLAUDE_SECTION = (ref) => `
## AI factory

This app is built by the AI factory (https://github.com/${REPO}, pinned to \`${ref}\` in \`.factory/config.yml\`). Run \`npm run factory:core\` once on the desktop; agent prompts are core, then pack rules, then \`.factory/overlay/<role>.md\`. Health check: \`npx -y github:${REPO}#${ref} doctor\`.
`;

// Every action is { path, why, write(root) } and runs only when its file is missing or needs an addition.
export function plan(root, opts = {}) {
  const ref = opts.ref ?? "v1";
  const d = opts.detected ?? detect(root);
  const features = opts.features ?? [];
  const roles = opts.full ? FULL_ROLES : LIGHT_ROLES;
  const actions = [];
  const missing = (p) => !existsSync(join(root, p));
  const create = (path, why, content) => {
    if (missing(path)) actions.push({ path, why, write: () => put(root, path, content()) });
  };

  create(".factory/config.yml", "factory settings", () => configYaml(d, ref).replace("mode: light", opts.full ? "mode: full" : "mode: light") + (features.length ? `features: { ${features.map((f) => `${f}: true`).join(", ")} }\n` : ""));
  for (const f of [...BASE_CALLERS, ...features.map((k) => FEATURE_CALLERS[k]).filter(Boolean)]) {
    create(`.github/workflows/${f}`, "workflow caller", () => withRef(readFileSync(join(CORE, "templates/app/.github/workflows", f), "utf8"), ref));
  }
  const setupTemplate = d.kind === "gradle" ? "packs/android-compose/setup-action.yml" : "templates/app/.github/actions/setup/action.yml";
  create(".github/actions/setup/action.yml", "setup action the workflows call", () => readFileSync(join(CORE, setupTemplate), "utf8"));

  const ci = ".github/workflows/ci.yml";
  if (missing(ci)) actions.push({ path: ci, why: "CI with the factory checks", write: () => put(root, ci, ciYaml(d, ref)) });
  else {
    const res = patchCi(readFileSync(join(root, ci), "utf8"), ref);
    if (res.changed) actions.push({ path: ci, why: "factory job, dispatch trigger and permissions added to CI", write: () => put(root, ci, res.text) });
    if (res.problem) actions.push({ path: ci, why: res.problem, manual: true, write: () => {} });
  }

  for (const role of roles) create(`.claude/agents/${role}.md`, "desktop agent pointer", () => agentStub(role, d.packs));
  const skills = join(CORE, "templates/app/skills");
  for (const s of readdirSync(skills)) {
    if (s === "add-migration" && !d.packs.includes("nextjs-supabase")) continue;
    const path = `.claude/skills/${s}`;
    if (missing(path)) actions.push({ path, why: "skill", write: () => cpSync(join(skills, s), join(root, path), { recursive: true }) });
  }

  create("openspec/config.yaml", "OpenSpec settings", () => openspecConfig(d));
  create("openspec/specs/.gitkeep", "OpenSpec source of truth", () => "");
  create("openspec/changes/archive/.gitkeep", "OpenSpec archive", () => "");
  create(".factory/overlay/README.md", "where app rules for each agent go", () => "# Overlays\n\nApp rules for an agent role go in `<role>.md` here (for example `spec-writer.md`). The prompt is the core role, then each pack's rules, then this overlay.\n");

  const gi = join(root, ".gitignore");
  const giText = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const giAdd = [".factory/core/", ".factory/tmp/", ...(d.kind === "gradle" ? ["node_modules/"] : [])].filter((l) => !giText.split(/\r?\n/).includes(l));
  if (giAdd.length) actions.push({ path: ".gitignore", why: "ignore the cloned core", write: () => writeFileSync(gi, giText.replace(/\n*$/, giText ? "\n\n" : "") + `# AI factory core, cloned at run time (npm run factory:core)\n${giAdd.join("\n")}\n`) });

  const pkgPath = join(root, "package.json");
  // A Gradle app without one gets a tools-only package.json: the factory:core script and the OpenSpec CLI.
  if (!existsSync(pkgPath)) {
    actions.push({ path: "package.json", why: "tools-only package.json (factory:core, OpenSpec CLI)", write: () => {
      const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
      const tools = { name: slug, private: true, description: "Tools for the AI factory only; the app builds with Gradle.", scripts: { "factory:core": coreScript(ref) } };
      writeFileSync(pkgPath, JSON.stringify(tools, null, 2) + "\n");
    } });
  }
  const pkg = existsSync(pkgPath) ? readJson(pkgPath) : { scripts: { "factory:core": coreScript(ref) } };
  if (!pkg.scripts?.["factory:core"]) {
    actions.push({ path: "package.json", why: "npm run factory:core", write: () => {
      const p = readJson(pkgPath);
      p.scripts = { ...p.scripts, "factory:core": coreScript(ref) };
      writeFileSync(pkgPath, JSON.stringify(p, null, 2) + "\n");
    } });
  }
  if (!d.hasOpenspec) {
    const action = { path: "package.json", why: `dev dependency ${OPENSPEC} (npm install)`, install: true };
    action.write = () => {
      if (opts.install === false) return;
      try {
        execFileSync("npm", ["install", "-D", "--save-exact", OPENSPEC, "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
      } catch {
        Object.assign(action, { manual: true, why: `npm install failed; fix the app's dependencies, then run npm install -D --save-exact ${OPENSPEC}` });
      }
    };
    actions.push(action);
  }

  const claude = join(root, "CLAUDE.md");
  if (existsSync(claude) && !readFileSync(claude, "utf8").includes(REPO)) {
    actions.push({ path: "CLAUDE.md", why: "pointer to the factory", write: () => writeFileSync(claude, readFileSync(claude, "utf8").replace(/\n*$/, "\n") + CLAUDE_SECTION(ref)) });
  }
  return actions;
}

function put(root, path, content) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

export function init(root, opts = {}) {
  const actions = plan(root, opts);
  if (!opts.dryRun) for (const a of actions) a.write();
  return actions.map(({ path, why, manual }) => ({ path: relative(root, join(root, path)).replace(/\\/g, "/"), why, manual: Boolean(manual) }));
}
