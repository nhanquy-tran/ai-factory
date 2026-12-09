#!/usr/bin/env node
// npx -y github:nhanquy-tran/ai-factory#v1 <init|setup-repo|doctor> [options]   (docs/adopting.md)
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { doctor, failed, setupRepo } from "./doctor.mjs";
import { collect, postUsage, prForChange, sessionDirs } from "./claude-usage.mjs";
import { ARCHITECT, land, landCandidates } from "./land.mjs";
import { evidence, passed, runGates } from "./local-gates.mjs";
import { CORE, FEATURE_CALLERS, REPO, init, writeAgents } from "./onboard.mjs";
import { acquire, runInSlot } from "./slot.mjs";
import { readConfig } from "./doctor.mjs";

const BUF = 64 * 1024 * 1024;
const ghRun = (args, input) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: BUF, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });

// Claude Code work on the repo from this laptop's transcripts, oldest first.
function laptopRecords(repo) {
  const name = repo.split("/")[1];
  return sessionDirs(name).flatMap((s) => collect(s, name)).sort((a, b) => String(a.last).localeCompare(String(b.last)));
}

// Posts the laptop runs not yet on GitHub. Project-level work (lead session, spec batches) goes on `fallback`,
// by default the repo's Factory state issue (label factory-state).
function postLaptopUsage(repo, fallback, records = laptopRecords(repo)) {
  const issue = fallback ?? (Number(ghRun(["issue", "list", "--repo", repo, "--label", "factory-state", "--state", "all", "--limit", "1", "--json", "number", "--jq", ".[0].number"]).trim()) || undefined);
  const prs = JSON.parse(ghRun(["pr", "list", "--repo", repo, "--state", "all", "--limit", "500", "--json", "number,headRefName"]) || "[]");
  for (const r of records) if (!r.number && r.role === "developer") r.number = prForChange(r.description, prs);
  return postUsage(records, { repo, fallback: issue, gh: ghRun });
}

// Board labels for a local build, the same columns a factory build moves through.
export function setStage(issue, stage, repo, gh = ghRun) {
  const add = stage === "building" ? "in-progress" : "in-review";
  const remove = stage === "building" ? ["ready", "build-now", "needs-human"] : ["ready", "build-now", "in-progress"];
  gh(["issue", "edit", String(issue), "--repo", repo, "--add-label", add, ...remove.flatMap((l) => ["--remove-label", l])]);
  if (stage === "building") gh(["issue", "comment", String(issue), "--repo", repo, "--body", "Local build started on the desktop (Claude Code, `factory-local-build`)."]);
}

const HELP = `AI factory (${REPO})

  init        write the factory files into this app (never overwrites a file)
                --ref v1  --full  --feature watchdog,evidence  --dry-run  --no-install
  setup-repo  create the factory labels and let Actions open pull requests   [--repo owner/name]
  doctor      check the setup; exit 1 on a failure          [--repo owner/name] [--local]
  gates       run the build's gates on a locally built branch; exit 1 on a failure
                --base main  --tests <sha>  --change <name>  --no-red  --rerun  --post <pr> (evidence, review, in-review label, laptop steps)
  agents      rewrite .claude/agents pointers from .factory/config.yml (models.local)
  eval        the spec gate or coverage eval with the app's settings   spec <change> | coverage <change> <tests...>
  land        merge a green PR like a merge queue: update it from main once, wait for its checks, squash-merge that head
                <pr> [--repo owner/name] [--require security,e2e] (checks that must be present and pass;
                risk-high PRs always need factory/review, or the architect on a spec PR; runs awaiting approval stop it)
  start       mark an issue as being built locally (board column in-progress)   <issue>
  slot        run a heavy command when a build slot is free (at most local.max_builds at once, all worktrees)
                [--max N] -- <command...>     e.g. slot -- ./gradlew :feature:today:testDebugUnitTest
  usage       Claude Code work on this repo at public API prices, from the laptop's transcripts
                --post (comments factory-metrics for the control pane)  --issue <n> (for project-level work)

Run them from the app's root. Order for a new app: init, commit and push, setup-repo, secrets, doctor.`;

export function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) opts._.push(a);
    else if (["--full", "--dry-run", "--local", "--no-install", "--no-red", "--rerun"].includes(a)) opts[a.slice(2)] = true;
    // An option with no value (last, or followed by another option) is a switch: `usage --post --issue 39`.
    else if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) opts[a.slice(2)] = true;
    else opts[a.slice(2)] = argv[++i];
  }
  return opts;
}

function originRepo(root) {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/.exec(url)?.[1];
  } catch {
    return undefined;
  }
}

const ICON = { ok: "  ok  ", warn: " warn ", fail: " FAIL " };
const print = (results) => results.forEach((r) => console.log(`${ICON[r.level]} ${r.msg}`));

// local.max_builds from the app's config; 2 when there is none.
function maxBuilds(root, opts) {
  if (opts.max !== undefined) return Number(opts.max);
  try {
    return readConfig(root).config?.local?.max_builds ?? 2;
  } catch {
    return 2;
  }
}

const shellQuote = (a) => (/^[\w./:=@%+,-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);

export function main(argv, root = process.cwd()) {
  const dash = argv.indexOf("--");
  const rest = dash >= 0 ? argv.slice(dash + 1) : [];
  const opts = parseArgs(dash >= 0 ? argv.slice(0, dash) : argv);
  const cmd = opts._[0];
  if (cmd === "slot") {
    if (!rest.length) throw new Error("usage: ai-factory slot [--max N] -- <command...>");
    return runInSlot(root, maxBuilds(root, opts), rest.map(shellQuote).join(" "));
  }
  if (cmd === "init") {
    const features = (opts.feature ?? "").split(",").filter(Boolean);
    const unknown = features.filter((f) => !FEATURE_CALLERS[f]);
    if (unknown.length) throw new Error(`unknown feature ${unknown.join(", ")}; known: ${Object.keys(FEATURE_CALLERS).join(", ")}`);
    const actions = init(root, { ref: opts.ref, full: opts.full, features, dryRun: opts["dry-run"], install: !opts["no-install"] });
    if (!actions.length) console.log("Nothing to do: every factory file is already there.");
    for (const a of actions) console.log(`${a.manual ? "  TODO" : opts["dry-run"] ? "  plan" : " wrote"} ${a.path}  (${a.why})`);
    console.log(`\nNext: review .factory/config.yml, commit and push, then\n  npx -y github:${REPO}#${opts.ref ?? "v1"} setup-repo\n  gh secret set DEEPSEEK_API_KEY   and   gh secret set CLAUDE_API_KEY\n  npx -y github:${REPO}#${opts.ref ?? "v1"} doctor`);
    return 0;
  }
  if (cmd === "setup-repo") {
    const repo = opts.repo ?? originRepo(root);
    if (!repo) throw new Error("no --repo and no GitHub origin remote");
    for (const d of setupRepo(repo)) console.log(` done  ${d}`);
    return 0;
  }
  if (cmd === "doctor") {
    const results = doctor(root, { repo: opts.repo ?? originRepo(root), local: opts.local });
    print(results);
    console.log(failed(results) ? "\nNot ready: fix the FAIL lines." : "\nReady for the factory.");
    return failed(results) ? 1 : 0;
  }
  if (cmd === "gates") {
    if (opts.post === true) throw new Error("gates --post needs the PR number: gates --post <pr>");
    // The gates hold one build slot while they run red, green, check and build (not for a reused result).
    const r = runGates(root, { base: opts.base, tests: opts.tests, change: opts.change, red: !opts["no-red"], rerun: Boolean(opts.rerun), acquireSlot: () => acquire(root, maxBuilds(root, opts), { label: "gates" }) });
    r.number = opts.post ? Number(opts.post) : undefined;
    // --metrics is no longer used: the agents' steps come from Claude Code's transcripts (below).
    if (opts.metrics) console.log("Note: --metrics is ignored; the laptop steps are posted from Claude Code's transcripts.");
    const text = evidence(r);
    console.log(text);
    const ok = passed(r);
    if (opts.post) {
      const repo = opts.repo ?? originRepo(root);
      const args = ["pr", "comment", String(opts.post), "--body-file", "-", ...(repo ? ["--repo", repo] : [])];
      execFileSync("gh", args, { input: text, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "inherit", "inherit"] });
      // A clean local build asks for the factory's AI review (models.review; DeepSeek keeps a second model family).
      if (ok) {
        try {
          execFileSync("gh", ["workflow", "run", "factory-review.yml", "-f", `pr=${opts.post}`, ...(repo ? ["--repo", repo] : [])], { maxBuffer: 64 * 1024 * 1024, stdio: "inherit" });
        } catch {
          console.log("Could not dispatch factory-review.yml; run it from the Actions tab.");
        }
        // The issues the PR closes move to the in-review column, as a factory build's would.
        try {
          const closes = JSON.parse(ghRun(["pr", "view", String(opts.post), "--json", "closingIssuesReferences", ...(repo ? ["--repo", repo] : [])])).closingIssuesReferences ?? [];
          for (const i of closes) setStage(i.number, "review", repo);
        } catch {
          console.log("Could not move the linked issue to in-review.");
        }
      }
      // The test writer, developer and any fix rounds ran on this laptop: put them on the control pane now.
      try {
        for (const d of postLaptopUsage(repo)) console.log(` ${d}`);
      } catch (e) {
        console.log(`Could not post the laptop steps (${e.message.split("\n")[0]}); run ai-factory usage --post later.`);
      }
    }
    console.log(ok ? "\nAll gates passed." : "\nGates failed: fix the build (never the tests) and run again.");
    return ok ? 0 : 1;
  }
  if (cmd === "agents") {
    for (const a of writeAgents(root)) console.log(` wrote ${a}`);
    return 0;
  }
  if (cmd === "eval") {
    // The spec gate and coverage eval by hand. This package has the core's dependencies, so the eval
    // loads the app's .factory/config.yml itself.
    const r = spawnSync(process.execPath, [join(CORE, "scripts/factory-eval.mjs"), ...opts._.slice(1)], { cwd: root, stdio: "inherit", env: process.env });
    return r.status ?? 1;
  }
  if (cmd === "land" && opts.ready) {
    const repo = opts.repo ?? originRepo(root);
    if (!repo) throw new Error("usage: ai-factory land --ready [--repo owner/name] [--require a,b] [--specs]");
    const require = String(opts.require === true ? "" : opts.require ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const prs = JSON.parse(ghRun(["pr", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json", "number,headRefName,isDraft,labels,statusCheckRollup"]));
    const ready = landCandidates(prs, { specs: opts.specs === true || opts.specs === "true" });
    const isSpec = new Set(prs.filter((p) => p.headRefName.startsWith("spec/")).map((p) => p.number));
    console.log(ready.length ? `Ready to land: ${ready.map((n) => `#${n}`).join(", ")}` : "No factory PR is ready to land.");
    return (async () => {
      let failed = 0;
      for (const pr of ready) {
        const r = await land(pr, { repo, gh: (args) => ghRun(args), require: isSpec.has(pr) ? [...require, ARCHITECT] : require });
        console.log(r.why);
        if (!r.ok) failed++;
      }
      return failed ? 1 : 0;
    })();
  }
  if (cmd === "land") {
    const repo = opts.repo ?? originRepo(root);
    const pr = Number(opts._[1]);
    if (!repo || !pr) throw new Error("usage: ai-factory land <pr> [--repo owner/name]");
    const require = String(opts.require ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return land(pr, { repo, gh: (args) => ghRun(args), require }).then((r) => {
      console.log(r.why);
      return r.ok ? 0 : 1;
    });
  }
  if (cmd === "start") {
    const repo = opts.repo ?? originRepo(root);
    const issue = Number(opts._[1]);
    if (!repo || !issue) throw new Error("usage: ai-factory start <issue> [--repo owner/name]");
    setStage(issue, "building", repo);
    console.log(`#${issue} is in-progress on the control pane.`);
    return 0;
  }
  if (cmd === "usage") {
    const repo = opts.repo ?? originRepo(root);
    if (!repo) throw new Error("no --repo and no GitHub origin remote");
    const records = laptopRecords(repo);
    const sum = (rs) => rs.reduce((s, r) => s + r.usd, 0);
    console.log(`Claude Code work on ${repo} from this laptop's transcripts, at public API prices (subscription: not billed)\n`);
    for (const role of [...new Set(records.map((r) => r.role))]) {
      const rs = records.filter((r) => r.role === role);
      console.log(`  ${role.padEnd(12)} ${String(rs.length).padStart(3)} runs  ≈$${sum(rs).toFixed(2)}`);
    }
    console.log(`  ${"total".padEnd(12)} ${String(records.length).padStart(3)} runs  ≈$${sum(records).toFixed(2)}`);
    if (records.some((r) => !r.priced)) console.log("\nSome runs used a model without a price; they count as $0.");
    if (opts.post) {
      const done = postLaptopUsage(repo, opts.issue ? Number(opts.issue) : undefined, records);
      for (const d of done) console.log(` ${d}`);
      console.log(done.length ? "" : "\nNothing new to post.");
    }
    return 0;
  }
  console.log(HELP);
  return cmd && cmd !== "help" ? 2 : 0;
}

// The exit code of a command, awaited: some commands (land) finish asynchronously. Both entry points use it.
export async function run(argv, root = process.cwd()) {
  try {
    return await main(argv, root);
  } catch (e) {
    console.error(`error: ${e.message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(await run(process.argv.slice(2), resolve(process.cwd())));
}
