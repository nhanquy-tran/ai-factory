#!/usr/bin/env node
// npx -y github:nhanquy-tran/ai-factory#v1 <init|setup-repo|doctor> [options]   (docs/adopting.md)
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { doctor, failed, setupRepo } from "./doctor.mjs";
import { evidence, parseMetrics, passed, runGates } from "./local-gates.mjs";
import { FEATURE_CALLERS, REPO, init, writeAgents } from "./onboard.mjs";

const HELP = `AI factory (${REPO})

  init        write the factory files into this app (never overwrites a file)
                --ref v1  --full  --feature watchdog,evidence  --dry-run  --no-install
  setup-repo  create the factory labels and let Actions open pull requests   [--repo owner/name]
  doctor      check the setup; exit 1 on a failure          [--repo owner/name] [--local]
  gates       run the build's gates on a locally built branch; exit 1 on a failure
                --base main  --tests <sha>  --change <name>  --no-red  --post <pr>  --metrics test-writer=tokens/ms,...
  agents      rewrite .claude/agents pointers from .factory/config.yml (models.local)

Run them from the app's root. Order for a new app: init, commit and push, setup-repo, secrets, doctor.`;

export function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) opts._.push(a);
    else if (["--full", "--dry-run", "--local", "--no-install", "--no-red"].includes(a)) opts[a.slice(2)] = true;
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

export function main(argv, root = process.cwd()) {
  const opts = parseArgs(argv);
  const cmd = opts._[0];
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
    const r = runGates(root, { base: opts.base, tests: opts.tests, change: opts.change, red: !opts["no-red"] });
    r.number = opts.post ? Number(opts.post) : undefined;
    const text = evidence(r, parseMetrics(opts.metrics));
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
      }
    }
    console.log(ok ? "\nAll gates passed." : "\nGates failed: fix the build (never the tests) and run again.");
    return ok ? 0 : 1;
  }
  if (cmd === "agents") {
    for (const a of writeAgents(root)) console.log(` wrote ${a}`);
    return 0;
  }
  console.log(HELP);
  return cmd && cmd !== "help" ? 2 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exit(main(process.argv.slice(2), resolve(process.cwd())));
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
}
