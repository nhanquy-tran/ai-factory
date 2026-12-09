// Health check of an app's factory setup. Local checks read the checkout; remote checks ask GitHub through
// `gh` (secrets, labels, Actions permissions). Each result is { level: "ok" | "warn" | "fail", msg }.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { DEFAULTS, loadConfig } from "./config.mjs";
import { BASE_CALLERS, CORE, FEATURE_CALLERS, GRADLE_TESTS, LABELS, LIGHT_ROLES, REPO } from "./onboard.mjs";

const ok = (msg) => ({ level: "ok", msg });
const warn = (msg) => ({ level: "warn", msg });
const fail = (msg) => ({ level: "fail", msg });

export function readConfig(root) {
  const path = join(root, ".factory/config.yml");
  if (!existsSync(path)) return { problems: [".factory/config.yml is missing (run init)"] };
  let raw;
  try {
    raw = parse(readFileSync(path, "utf8"));
  } catch (e) {
    return { problems: [`.factory/config.yml is not valid YAML: ${e.message.split("\n")[0]}`] };
  }
  const { config, problems } = loadConfig(raw);
  return { raw, config, problems };
}

// Every `ai-factory/.github/workflows/x.yml@REF` and `factory_ref: REF` in the app's workflows.
export function workflowRefs(root) {
  const dir = join(root, ".github/workflows");
  const refs = [];
  if (!existsSync(dir)) return refs;
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const text = readFileSync(join(dir, f), "utf8");
    for (const m of text.matchAll(/ai-factory\/\.github\/workflows\/[\w.-]+@([\w.-]+)/g)) refs.push({ file: f, ref: m[1] });
    for (const m of text.matchAll(/factory_ref:\s*["']?([\w.-]+)/g)) refs.push({ file: f, ref: m[1] });
  }
  return refs;
}

export function localChecks(root) {
  const out = [];
  const { raw, config, problems } = readConfig(root);
  if (problems.length) return [...problems.map(fail)];
  out.push(ok(`config: ${config.name || "(no name)"}, mode ${config.mode}, packs [${config.packs.join(", ")}]`));
  const ref = String(raw.factory ?? "v1");

  for (const p of config.packs) if (!existsSync(join(CORE, "packs", p))) out.push(fail(`pack ${p} does not exist in the factory (have: ${readdirSync(join(CORE, "packs")).join(", ")})`));

  const pkg = existsSync(join(root, "package.json")) ? JSON.parse(readFileSync(join(root, "package.json"), "utf8")) : {};
  for (const [k, cmd] of Object.entries(config.commands)) {
    if (/--workspace|(^|\s)-w\s/.test(cmd || "")) continue;
    for (const m of (cmd || "").matchAll(/npm run ([\w:.-]+)/g)) {
      if (!pkg.scripts?.[m[1]]) out.push(fail(`commands.${k} runs "npm run ${m[1]}", which package.json does not define`));
    }
  }
  if (!config.commands.check) out.push(fail("commands.check is empty: the build has no gate"));
  if (!pkg.scripts?.["factory:core"]) out.push(warn('package.json has no "factory:core" script (desktop agents need it)'));
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (!allDeps["@fission-ai/openspec"]) out.push(fail("@fission-ai/openspec is not a dev dependency: spec validation and archive fail in Actions"));
  if (!existsSync(join(root, "openspec/specs"))) out.push(fail("openspec/specs/ is missing"));

  if (config.packs.includes("nextjs-supabase")) {
    const appDir = join(root, config.paths.web_root, "app");
    if (!existsSync(appDir)) out.push(fail(`paths.web_root is ${config.paths.web_root}, but ${config.paths.web_root}/app does not exist (the wiring check reads it)`));
    if (config.paths.migrations && existsSync(join(root, "supabase")) && !existsSync(join(root, config.paths.migrations))) out.push(warn(`paths.migrations ${config.paths.migrations} does not exist yet`));
  }

  if (config.packs.includes("node-postgres")) {
    if (config.paths.migrations === DEFAULTS.paths.migrations) out.push(fail("paths.migrations is the Supabase default: set it to the numbered migrations folder, e.g. packages/db/migrations (packs/node-postgres/README.md)"));
    else if (!existsSync(join(root, config.paths.migrations))) out.push(warn(`paths.migrations ${config.paths.migrations} does not exist yet`));
    if (config.packs.includes("nextjs-supabase")) out.push(warn("node-postgres and nextjs-supabase both check migrations: keep one"));
  }

  if (config.features.evals && config.evals.golden && !existsSync(join(root, config.evals.golden))) {
    out.push(warn(`evals.golden ${config.evals.golden} does not exist yet: the golden-set guard has nothing to protect`));
  }
  if (config.features.product_check && !["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].some((f) => existsSync(join(root, f)))) {
    out.push(fail("features.product_check is on but there is no compose file at the root: the product check runs docker compose up"));
  }

  if (config.packs.includes("android-compose")) {
    if (!existsSync(join(root, "gradlew"))) out.push(fail("gradlew is missing: the gates run ./gradlew (commit the Gradle wrapper)"));
    if (config.tests.run === DEFAULTS.tests.run) out.push(fail(`tests.run is the Vitest default in a Gradle app: set tests.run to ${GRADLE_TESTS.run} and tests.glob (packs/android-compose/README.md)`));
    const setupFile = join(root, ".github/actions/setup/action.yml");
    if (existsSync(setupFile) && !/setup-java/.test(readFileSync(setupFile, "utf8"))) out.push(warn("the setup action installs no JDK: use packs/android-compose/setup-action.yml"));
  }

  const wf = (f) => join(root, ".github/workflows", f);
  const want = [...BASE_CALLERS, ...Object.entries(FEATURE_CALLERS).filter(([k]) => config.features[k]).map(([, f]) => f)];
  // factory-security.yml (CodeQL) came with v1.8; apps onboarded before it get a warning, not a failure.
  const optional = ["factory-sync.yml", "factory-security.yml", ...(config.scheduler.enabled ? [] : ["factory-scheduler.yml"])];
  const missingCallers = want.filter((f) => !existsSync(wf(f)));
  const hard = missingCallers.filter((f) => !optional.includes(f));
  const soft = missingCallers.filter((f) => optional.includes(f));
  if (hard.length) out.push(fail(`workflow callers missing: ${hard.join(", ")}`));
  else out.push(ok(`${want.length - soft.length} workflow callers present`));
  if (soft.length) out.push(warn(`optional callers missing: ${soft.join(", ")} (sync keeps factory PRs up to date with main; security runs CodeQL on a public repo)`));

  const refs = workflowRefs(root);
  const wrong = refs.filter((r) => r.ref !== ref);
  if (wrong.length) out.push(fail(`factory refs differ from config (factory: ${ref}): ${wrong.map((r) => `${r.file}@${r.ref}`).join(", ")}`));
  else if (refs.length) out.push(ok(`all ${refs.length} factory refs pin ${ref}`));

  if (!existsSync(wf("ci.yml"))) out.push(fail(".github/workflows/ci.yml is missing: the build dispatches it"));
  else {
    const ci = readFileSync(wf("ci.yml"), "utf8");
    if (!/^\s*workflow_dispatch:/m.test(ci)) out.push({ ...fail("ci.yml has no workflow_dispatch trigger: factory PRs get no CI unless the FACTORY_TOKEN secret is set"), token: true });
    if (!ci.includes(`${REPO}/.github/workflows/checks.yml`)) out.push(fail("ci.yml has no factory job (checks.yml): no spec gate or pack CI"));
    const perms = /^permissions:\n((?:[ \t]+.*\n?)*)/m.exec(ci);
    if (perms && !/pull-requests:\s*(read|write)/.test(perms[1])) out.push(fail("ci.yml permissions lack pull-requests: read (the spec gate reads PR labels)"));
  }

  const setup = join(root, ".github/actions/setup/action.yml");
  if (!existsSync(setup)) out.push(fail(".github/actions/setup/action.yml is missing: every factory job calls it"));
  else if (!/ignore-scripts:/.test(readFileSync(setup, "utf8"))) out.push(warn("setup action has no ignore-scripts input (the evidence workflow passes it)"));

  const gi = existsSync(join(root, ".gitignore")) ? readFileSync(join(root, ".gitignore"), "utf8") : "";
  if (!/^\/?\.factory\/core\/?$/m.test(gi)) out.push(fail(".gitignore does not ignore .factory/core/ (the cloned core would be committed)"));

  const agents = LIGHT_ROLES.filter((r) => !existsSync(join(root, ".claude/agents", `${r}.md`)));
  if (agents.length) out.push(warn(`desktop agent pointers missing: ${agents.join(", ")}`));
  if (existsSync(join(root, ".factory/core/scripts")) && !existsSync(join(root, ".factory/core/node_modules/yaml"))) {
    out.push(warn(".factory/core has no dependencies: scripts run by hand ignore .factory/config.yml. Run `npm --prefix .factory/core ci --omit=dev` once"));
  }
  if (pkg.scripts?.["factory:core"] && !pkg.scripts["factory:core"].includes("npm --prefix .factory/core ci")) {
    out.push(warn('package.json "factory:core" does not install the core\'s dependencies: append ` && npm --prefix .factory/core ci --omit=dev --no-audit --no-fund --silent`'));
  }
  return out;
}

const REQUIRED_SECRETS = (config) => {
  const providers = [config.models.build.provider, config.models.review.provider];
  return [...new Set(providers.map((p) => (p === "deepseek" ? "DEEPSEEK_API_KEY" : "CLAUDE_API_KEY")))];
};

const defaultGh = (args, input) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });

export function remoteChecks(repo, config, gh = defaultGh) {
  const out = [];
  const json = (args) => JSON.parse(gh(args) || "null");
  let info;
  try {
    info = json(["repo", "view", repo, "--json", "visibility,defaultBranchRef,viewerPermission"]);
  } catch (e) {
    return [fail(`cannot read ${repo} with gh: ${String(e.message).split("\n")[0]}`)];
  }
  out.push(ok(`${repo} is ${info.visibility.toLowerCase()}, default branch ${info.defaultBranchRef.name}`));
  const listPath = join(CORE, "dashboard/projects.json");
  const listed = existsSync(listPath) && JSON.parse(readFileSync(listPath, "utf8")).some((p) => p.repo.toLowerCase() === repo.toLowerCase());
  if (!listed) out.push(warn(`${repo} is not in ${REPO} dashboard/projects.json: add it so the control pane shows it and the factory CI checks it`));
  if (info.defaultBranchRef.name !== "main") out.push(fail("default branch is not main (the callers and scheduler assume main)"));
  if (info.visibility !== "PUBLIC") out.push(warn("private repo: Actions minutes are billed; a failed payment blocks every factory run"));

  try {
    const secrets = new Set(json(["secret", "list", "--repo", repo, "--json", "name"]).map((s) => s.name));
    // A Claude Code subscription token (`claude setup-token`) stands in for the Claude API key.
    if (secrets.has("CLAUDE_CODE_OAUTH_TOKEN")) secrets.add("CLAUDE_API_KEY");
    for (const s of REQUIRED_SECRETS(config)) out.push(secrets.has(s) ? ok(`secret ${s} set`) : fail(`secret ${s} is missing: gh secret set ${s} --repo ${repo} (or CLAUDE_CODE_OAUTH_TOKEN from \`claude setup-token\` for Claude)`));
    if (secrets.has("FACTORY_TOKEN")) out.push({ ...ok("secret FACTORY_TOKEN set (factory pushes start workflows)"), hasToken: true });
    else if (info.visibility === "PUBLIC") out.push(warn("no FACTORY_TOKEN: in a public repo the PR's own CI waits for your approval (the build's dispatched CI still runs); a PAT in FACTORY_TOKEN removes the wait"));
    if (!secrets.has("CLAUDE_API_KEY")) out.push(warn("CLAUDE_API_KEY is not set: the architect review skips"));
  } catch {
    out.push(warn("cannot list secrets (needs admin on the repo)"));
  }

  try {
    const labels = new Set(json(["label", "list", "--repo", repo, "--limit", "200", "--json", "name"]).map((l) => l.name));
    const missing = Object.keys(LABELS).filter((l) => !labels.has(l));
    out.push(missing.length ? fail(`labels missing: ${missing.join(", ")} (run setup-repo)`) : ok("factory labels present"));
  } catch {
    out.push(warn("cannot list labels"));
  }

  try {
    const perms = json(["api", `repos/${repo}/actions/permissions/workflow`]);
    out.push(perms.can_approve_pull_request_reviews ? ok("Actions may create pull requests") : { ...fail("Actions may not create pull requests: the build cannot open its PR without FACTORY_TOKEN (run setup-repo)"), token: true });
  } catch {
    out.push(warn("cannot read the Actions workflow permissions"));
  }
  return out;
}

// Creates the labels and lets Actions open pull requests. Returns what it did.
export function setupRepo(repo, gh = defaultGh) {
  const done = [];
  for (const [name, [color, description]] of Object.entries(LABELS)) {
    gh(["label", "create", name, "--repo", repo, "--color", color, "--description", description, "--force"]);
    done.push(`label ${name}`);
  }
  // Free on every repo: Dependabot alerts. Public repos also get secret scanning and push protection.
  try {
    gh(["api", "-X", "PUT", `repos/${repo}/vulnerability-alerts`]);
    done.push("Dependabot alerts on");
  } catch {
    done.push("could not turn on Dependabot alerts (needs admin)");
  }
  try {
    const info = JSON.parse(gh(["repo", "view", repo, "--json", "visibility"]) || "{}");
    if (info.visibility === "PUBLIC") {
      const body = JSON.stringify({ security_and_analysis: { secret_scanning: { status: "enabled" }, secret_scanning_push_protection: { status: "enabled" } } });
      gh(["api", "-X", "PATCH", `repos/${repo}`, "--input", "-"], body);
      done.push("secret scanning and push protection on");
    }
  } catch {
    done.push("could not turn on secret scanning (needs admin)");
  }
  const perms = JSON.parse(gh(["api", `repos/${repo}/actions/permissions/workflow`]));
  if (!perms.can_approve_pull_request_reviews) {
    gh(["api", "-X", "PUT", `repos/${repo}/actions/permissions/workflow`, "-f", `default_workflow_permissions=${perms.default_workflow_permissions}`, "-F", "can_approve_pull_request_reviews=true"]);
    done.push("Actions may create pull requests");
  }
  return done;
}

// Local and remote checks; with a FACTORY_TOKEN the checks that only matter for the workflow token pass.
export function doctor(root, { repo, local = false, gh = defaultGh } = {}) {
  const results = localChecks(root);
  const { config } = readConfig(root);
  if (!local && repo && config) results.push(...remoteChecks(repo, config, gh));
  else if (!local) results.push(warn("no GitHub repo found; remote checks skipped (use --repo)"));
  if (results.some((r) => r.hasToken)) {
    for (const r of results) if (r.token && r.level === "fail") Object.assign(r, { level: "ok", msg: `${r.msg.split(":")[0]}: fine, FACTORY_TOKEN is set` });
  } else if (local) {
    for (const r of results) if (r.token && r.level === "fail") Object.assign(r, { level: "warn", msg: `${r.msg} (secrets not checked locally)` });
  }
  return results;
}

export const failed =(results) => results.some((r) => r.level === "fail");
