// The build's gates for a branch built on the desktop (a local Claude builder in a git worktree), so a
// local build is held to the same rules as a factory build in Actions, without trusting the builder:
//   tests committed first (a `test: ...` commit), test files unchanged after that commit, protected paths
//   untouched, tests fail before the implementation (optional), every scenario has a test, the app's
//   check + pack gates + build pass, and the same tests pass after the implementation.
// Usage: ai-factory gates [--base main] [--tests <sha>] [--change <name>] [--no-red] [--rerun] [--post <pr>]
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { envLines } from "./config.mjs";
import { readConfig } from "./doctor.mjs";
import { decideScope, expandScope, scopeSettings } from "./gates-scope.mjs";
import { CORE } from "./onboard.mjs";
import { protectedChanges } from "./protected-paths.mjs";
import { riskOf } from "./risk-tier.mjs";

// Changed gate scripts invalidate cached gates runs.
const CORE_VERSION = createHash("sha256")
  .update(["local-gates.mjs", "factory-eval.mjs", "gates-scope.mjs", "pack-gates.sh"].map((f) => {
    try {
      return readFileSync(join(CORE, "scripts", f), "utf8");
    } catch {
      return "";
    }
  }).join("\n"))
  .digest("hex")
  .slice(0, 12);

const BUF = 64 * 1024 * 1024;
export const TEST_COMMIT = /^test(\([^)]*\))?:/;

export function gitIn(root) {
  return (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: BUF, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

// Runs a shell command line (the app's check, build or test command) and returns { ok, out }.
export function shellIn(root, env) {
  return (cmd) => {
    const r = spawnSync(cmd, { cwd: root, env, shell: process.platform === "win32" ? "bash" : "/bin/bash", encoding: "utf8", maxBuffer: BUF });
    return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  };
}

// The newest `test: ...` commit on the branch.
export function findTestsCommit(git, mergeBase) {
  return findTestCommits(git, mergeBase).at(-1);
}

// Every `test: ...` commit after `since`, oldest first. The first is where the test writer handed over to the
// developer; a later one is a fix round's extra tests, committed before its fix (PulsePath #129).
export function findTestCommits(git, since) {
  return git("log", "--reverse", "--format=%H %s", `${since}..HEAD`)
    .split("\n")
    .filter((l) => l && TEST_COMMIT.test(l.slice(41)))
    .map((l) => l.slice(0, 40));
}

// The test files each test commit added or changed.
export function testFilesOf(git, sha, pattern) {
  return git("diff", "--name-only", "--diff-filter=AM", `${sha}~1`, sha).split("\n").filter((f) => f && pattern.test(f));
}

// The open change, or the archived one (`archive/<date>-<name>`) a local builder made before its PR.
export function resolveChange(root, git, mergeBase, name) {
  const changes = join(root, "openspec", "changes");
  if (name && existsSync(join(changes, name))) return name;
  const archived = existsSync(join(changes, "archive")) ? readdirSync(join(changes, "archive")) : [];
  if (name) {
    const hit = archived.find((d) => d === name || d.endsWith(`-${name}`));
    return hit ? `archive/${hit}` : undefined;
  }
  const added = git("diff", "--name-only", "--diff-filter=A", mergeBase, "HEAD", "--", "openspec/changes")
    .split("\n")
    .map((f) => /^openspec\/changes\/((?:archive\/)?[^/]+)\//.exec(f)?.[1])
    .filter((c) => c && c !== "archive");
  return [...new Set(added)][0];
}

// Tests may be weakened only by editing them after the last test commit that touched them; protected paths
// are checked over the whole branch, so the test writer is held to them too.
export function guard({ git, testsSha, mergeBase, testFiles, config, shaOf = () => testsSha }) {
  const changed = testFiles.filter((f) => {
    try {
      git("diff", "--quiet", shaOf(f), "HEAD", "--", f);
      return false;
    } catch {
      return true;
    }
  });
  const prot = protectedChanges(git("diff", "--name-status", mergeBase, "HEAD"), config.paths.protected, config.paths.migrations);
  if (!changed.length && !prot.length) return { ok: true, text: "pass" };
  return { ok: false, text: `fail (${changed.length ? `tests changed after ${shaOf(changed[0]).slice(0, 7)}: ${changed.join(" ")}` : ""}${changed.length && prot.length ? "; " : ""}${prot.length ? `protected: ${prot.join(" ")}` : ""})` };
}

// Ignored files the red worktree needs to run tests like the main checkout does: installed node_modules
// (npm workspaces keep them at the root and in apps/*, packages/*), the cloned factory core (test commands
// such as the Gradle runner live there) and Gradle's local.properties (SDK path). Without them the tests
// would fail for the wrong reason and red would pass falsely. Returns the links it made: they must be
// removed with unlinkLinks before the worktree is deleted, or deleting it follows them into their targets.
export function prepareWorktree(root, wt) {
  const linked = ["node_modules", ".factory/core", ...["apps", "packages"].flatMap((d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)).map((s) => join(d, s, "node_modules")) : []))];
  const links = [];
  for (const rel of linked) {
    if (existsSync(join(root, rel)) && !existsSync(join(wt, rel)) && existsSync(join(wt, rel, ".."))) {
      symlinkSync(join(root, rel), join(wt, rel), "junction");
      links.push(join(wt, rel));
    }
  }
  if (existsSync(join(root, "local.properties")) && !existsSync(join(wt, "local.properties"))) copyFileSync(join(root, "local.properties"), join(wt, "local.properties"));
  return links;
}

// Removes the links themselves, never what they point to. Returns false if any link is still there.
export function unlinkLinks(links) {
  for (const link of links) {
    try {
      if (!lstatSync(link).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    try {
      unlinkSync(link);
    } catch {
      try {
        rmdirSync(link);
      } catch {}
    }
  }
  return links.every((l) => {
    try {
      lstatSync(l);
      return false;
    } catch {
      return true;
    }
  });
}

// Runs the test writer's tests on the tests commit alone: they must fail there, or they test nothing new.
export function redCheck({ root, git, testsSha, testFiles, config, env, shell = shellIn }) {
  const wt = mkdtempSync(join(tmpdir(), "factory-red-"));
  let links = [];
  try {
    git("worktree", "add", "--detach", wt, testsSha);
    links = prepareWorktree(root, wt);
    const r = shell(wt, env)(`${config.tests.run} ${testFiles.join(" ")}`);
    if (r.ok) return { ok: false, text: "fail (tests already pass without the implementation)" };
    if (new RegExp(config.tests.no_run).test(r.out)) return { ok: false, text: "fail (tests do not run on the tests commit)", out: r.out };
    return { ok: true, text: "pass (tests fail before implementation)" };
  } finally {
    // A link left in place would let the delete below reach the app's node_modules or factory core.
    if (unlinkLinks(links)) {
      try {
        git("worktree", "remove", "--force", wt);
      } catch {
        rmSync(wt, { recursive: true, force: true });
      }
    } else {
      console.error(`gates: could not remove the links in ${wt}; left it in place (remove the links, then the folder)`);
      try {
        git("worktree", "prune");
      } catch {}
    }
  }
}

export function parseMetrics(text = "") {
  return text.split(",").filter(Boolean).map((part) => {
    const [agent, rest = ""] = part.split("=");
    const [tokens, ms] = rest.split("/").map(Number);
    return { agent: agent.trim(), tokens: tokens || 0, duration_ms: ms || 0 };
  });
}

const testCommitsText = (r) => {
  const all = r.testCommits?.length ? r.testCommits : [r.testsSha];
  return all.length > 1 ? `commits ${all.map((c) => c.slice(0, 7)).join(", ")} (the later ones from fix rounds)` : `commit ${all[0].slice(0, 7)}`;
};

// Same table as a factory PR, so the reviewer and the gate read local and factory builds alike.
export function evidence(r, metrics = []) {
  const row = (name, v) => `| ${name} | ${v ?? "not run"} |`;
  const lines = [
    "## Evidence (local build, `ai-factory gates`)",
    "",
    "| Gate | Result |",
    "|---|---|",
    row("Tests written first by a separate agent", r.testsSha ? testCommitsText(r) : "fail (no `test:` commit on the branch)"),
    row("Tests not weakened, protected files untouched", r.guard),
    row("Eval: tests fail before implementation", r.red),
    row("Eval: every scenario has a test with its title", r.coverage),
    row("Eval: same tests pass after implementation", r.green),
    row("Check, pack gates and build", r.gate),
    "",
    `Change: \`${r.change ?? "not found"}\` · test files: ${r.testFiles?.length ?? 0} · base: \`${r.mergeBase?.slice(0, 7) ?? "?"}\``,
    ...(r.scope ? [`Check and build: ${r.scope}`] : []),
    ...(r.reused ? [`Reused the gates run of ${r.reused} on this commit (same settings); \`--rerun\` runs them again.`] : []),
    ...(r.attempts ? [attemptsText(r.attempts), `<!-- factory-gates ${JSON.stringify(r.attempts)} -->`] : []),
  ];
  for (const m of metrics) {
    const json = { ...m, provider: "claude-local", model: m.model ?? "claude-code", cost_usd: 0, cost_source: "subscription", number: r.number ?? 0, workflow: "local build" };
    lines.push("", `Factory metrics: **${m.agent}** · claude-local · subscription · ${m.tokens} tokens · ${Math.round(m.duration_ms / 60000)} min`, `<!-- factory-metrics ${JSON.stringify(json)} -->`);
  }
  if (r.tail) lines.push("", "<details><summary>Gate output (last lines)</summary>", "", "```", r.tail, "```", "</details>");
  return lines.join("\n");
}

const attemptsText = (a) =>
  a.runs <= 1 && !a.failed
    ? "Gates runs on this branch: 1, passed on the first run."
    : `Gates runs on this branch: ${a.runs} (${a.failed} failed${a.first_pass_run ? `, first passing run: ${a.first_pass_run}` : ""}). Failed gates: ${a.failed_gates.join(", ") || "none"}.`;

// The gates that did not pass in a result, by name.
export function failedGates(r) {
  if (!r.testsSha) return ["tests commit"];
  const named = { guard: r.guard, red: r.red ?? "pass", coverage: r.coverageOk ? "pass" : "fail", green: r.green, check: r.gate };
  return Object.entries(named).filter(([, v]) => typeof v !== "string" || !v.startsWith("pass")).map(([k]) => k);
}

// Every fresh gates run is recorded in the worktree's git directory, passing or not, so a laptop build's retries
// are visible on the PR and the control pane (local gates otherwise post only the final, passing run).
function historyFile(git, root) {
  return resolvePath(root, git("rev-parse", "--git-path", "factory-gates-history.json"));
}

export function recordRun(git, root, head, r, ms, now = new Date().toISOString()) {
  const file = historyFile(git, root);
  let all = [];
  try {
    all = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  const failed = failedGates(r);
  all.push({ head, at: now, ok: failed.length === 0, failed, ms });
  writeFileSync(file, JSON.stringify(all.slice(-200)));
}

// The recorded runs on commits of this branch (after the merge base), oldest first.
export function branchAttempts(git, root, mergeBase) {
  let all = [];
  try {
    all = JSON.parse(readFileSync(historyFile(git, root), "utf8"));
  } catch {
    return undefined;
  }
  const onBranch = new Set(git("rev-list", `${mergeBase}..HEAD`).split("\n").filter(Boolean));
  const runs = all.filter((x) => onBranch.has(x.head));
  if (!runs.length) return undefined;
  const firstPass = runs.findIndex((x) => x.ok);
  return {
    runs: runs.length,
    failed: runs.filter((x) => !x.ok).length,
    first_pass_run: firstPass >= 0 ? firstPass + 1 : null,
    failed_gates: [...new Set(runs.flatMap((x) => x.failed))],
    minutes: Math.round(runs.reduce((s, x) => s + (x.ms || 0), 0) / 60000),
  };
}

// Every gate that ran passed; red may be skipped with --no-red.
export const passed = (r) =>
  Boolean(r.testsSha) && r.coverageOk === true && [r.guard, r.green, r.gate, r.red ?? "pass"].every((v) => typeof v === "string" && v.startsWith("pass"));

// Gates results per commit, so `gates --post` after a passing `gates` does not run Gradle again. Kept in the
// worktree's git directory (never committed), keyed by HEAD and a hash of the config and options.
function cacheFile(git, root) {
  return resolvePath(root, git("rev-parse", "--git-path", "factory-gates.json"));
}

export function cachedGates(git, root, head, key) {
  try {
    const all = JSON.parse(readFileSync(cacheFile(git, root), "utf8"));
    return all[head]?.key === key ? all[head] : undefined;
  } catch {
    return undefined;
  }
}

function saveGates(git, root, head, key, r) {
  const file = cacheFile(git, root);
  let all = {};
  try {
    all = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  all[head] = { key, at: new Date().toISOString(), r };
  // Keep the last 20 commits.
  const keep = Object.entries(all).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, 20);
  writeFileSync(file, JSON.stringify(Object.fromEntries(keep)));
}

export function runGates(root, opts = {}, deps = {}) {
  const git = deps.git ?? gitIn(root);
  const { raw, config, problems } = readConfig(root);
  if (problems?.length) throw new Error(problems.join("; "));
  const head = git("rev-parse", "HEAD");
  const key = createHash("sha256").update(JSON.stringify({ raw, base: opts.base, tests: opts.tests, change: opts.change, core: CORE_VERSION })).digest("hex").slice(0, 16);
  if (!opts.rerun && !git("status", "--porcelain")) {
    const hit = cachedGates(git, root, head, key);
    // A cached run without red is not reused when red is asked for.
    if (hit && (opts.red === false || hit.r.red)) return withAttempts(git, root, { ...hit.r, reused: hit.at });
  }
  const release = opts.acquireSlot?.() ?? (() => {});
  const started = Date.now();
  let r;
  try {
    r = runFresh(root, opts, deps, { git, raw, config, head, key });
  } finally {
    release();
  }
  if (r.mergeBase) recordRun(git, root, head, r, Date.now() - started);
  return withAttempts(git, root, r);
}

function withAttempts(git, root, r) {
  const attempts = r.mergeBase ? branchAttempts(git, root, r.mergeBase) : undefined;
  return attempts ? { ...r, attempts } : r;
}

function runFresh(root, opts, deps, { git, raw, config, head, key }) {
  // FACTORY_SLOT (set while the gates hold a build slot) keeps gradle-test.sh from waiting for a second one.
  const env = { ...process.env, ...Object.fromEntries(envLines(config, "").map((l) => l.split(/=(.*)/s).slice(0, 2))), MODE: config.mode };
  const shell = deps.shell ?? shellIn;
  const sh = shell(root, env);

  if (/\.factory\/core\//.test(`${config.tests.run} ${config.commands.check}`) && !existsSync(join(root, ".factory/core"))) {
    throw new Error("the test or check command uses .factory/core/, which is missing: run npm run factory:core (or clone the factory there) first");
  }
  if (git("status", "--porcelain")) throw new Error("the worktree has uncommitted changes; commit them first (the gates check commits)");
  const base = opts.base ?? "main";
  const mergeBase = git("merge-base", base, "HEAD");
  const r = { mergeBase };
  if (opts.tests) {
    const first = git("rev-parse", opts.tests);
    r.testCommits = [first, ...findTestCommits(git, first)];
  } else r.testCommits = findTestCommits(git, mergeBase);
  r.testsSha = r.testCommits[0];
  r.change = resolveChange(root, git, mergeBase, opts.change);
  if (!r.testsSha) return r;

  // All test commits count: the first one's files and any a fix round added later. Each file is guarded from
  // the last test commit that touched it, and each commit's files must fail on that commit (red).
  const pattern = new RegExp(config.tests.pattern);
  const perCommit = r.testCommits.map((sha) => ({ sha, files: testFilesOf(git, sha, pattern) }));
  const lastSha = new Map();
  for (const { sha, files } of perCommit) for (const f of files) lastSha.set(f, sha);
  r.testFiles = [...lastSha.keys()];
  r.guard = guard({ git, testsSha: r.testsSha, mergeBase, testFiles: r.testFiles, config, shaOf: (f) => lastSha.get(f) }).text;

  if (!r.testFiles.length) r.red = r.green = "fail (the tests commit has no test files)";
  else {
    if (opts.red !== false) {
      const runs = perCommit.filter((c) => c.files.length);
      for (const c of runs) {
        const res = (deps.red ?? redCheck)({ root, git, testsSha: c.sha, testFiles: c.files, config, env, shell });
        if (!res.ok) {
          r.red = runs.length > 1 ? res.text.replace(/\)$/, `, test commit ${c.sha.slice(0, 7)})`) : res.text;
          break;
        }
      }
      r.red ??= runs.length > 1 ? `pass (tests fail before implementation, ${runs.length} test commits)` : "pass (tests fail before implementation)";
    }
    const green = sh(`${config.tests.run} ${r.testFiles.join(" ")}`);
    r.green = green.ok ? "pass" : "fail (see the gate output)";
    if (!green.ok) r.tail = green.out.split("\n").slice(-40).join("\n");
  }

  if (r.change) {
    // The change is archived by now: the eval compares its scenarios with the main spec at the base commit.
    env.FC_COVERAGE_BASE = mergeBase;
    const cov = sh(`node "${join(CORE, "scripts/factory-eval.mjs")}" coverage "${r.change}" ${r.testFiles.map((f) => `"${f}"`).join(" ")}`);
    // The eval reports rather than fails (the build reads its report), so judge by the counts.
    const m = /((\d+)\/(\d+) scenarios have a test with their title)/.exec(cov.out);
    const summary = m?.[1];
    r.coverageOk = cov.ok && Boolean(m) && m[2] === m[3] && m[3] !== "0";
    r.coverage = r.coverageOk ? summary : `fail (${summary ?? "see the gate output"})`;
    if (!r.coverageOk) r.tail = [r.tail, cov.out.split("\n").filter((l) => l.startsWith("- missing")).join("\n")].filter(Boolean).join("\n");
  } else r.coverage = "fail (no OpenSpec change found on the branch; pass --change)";

  // Risk decides the scope: a normal-risk change in one module checks and builds that module; CI runs the rest.
  const scope = scopeSettings(config.packs, raw?.scope);
  let risk = { risky: false, reasons: [] };
  if (r.change) {
    try {
      risk = riskOf({ root, change: r.change });
    } catch {}
  }
  const changed = git("diff", "--name-only", mergeBase, "HEAD").split("\n").filter(Boolean);
  const decision = decideScope({ root, changed, risk, scope });
  r.scope = decision.scoped ? `scoped to ${decision.modules.join(", ") || "no module (specs or docs only)"} (${decision.reason}); full suite in CI` : `full (${decision.reason})`;
  const check = decision.scoped ? expandScope(scope.check, decision.modules) : config.commands.check;
  const build = decision.scoped ? (decision.modules.length ? expandScope(scope.build, decision.modules) : "") : config.commands.build;

  const steps = [check, `bash "${join(CORE, "scripts/pack-gates.sh")}"`, build].filter(Boolean);
  for (const cmd of steps) {
    const out = sh(cmd);
    if (!out.ok) {
      r.gate = `fail (\`${cmd.replace(CORE, "<core>")}\`)`;
      r.tail = out.out.split("\n").slice(-40).join("\n");
      break;
    }
  }
  r.gate ??= "pass";
  saveGates(git, root, head, key, r);
  return r;
}
