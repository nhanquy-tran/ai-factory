// Factory scheduler (factory review of 28 Nov 2026, F4): starts builds for `ready` issues as soon as
// their dependencies are merged and a lane is free, so builders never sit idle while approved specs
// wait, and writes the "Factory state" issue with the queue depth. With features.spec_in_actions
// (FC_SPEC_IN_ACTIONS=on) it also starts specs for `autopilot` issues whose dependencies have approved specs,
// counted against MAX_PARALLEL like builds (from Family Guardian's scheduler).
// Env: GH_TOKEN, GITHUB_REPOSITORY, MAX_PARALLEL, WEB_LANES, MIN_QUEUE, DRY_RUN, FC_SPEC_IN_ACTIONS.
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { riskOf } from "./risk-tier.mjs";
import { RISK_LABELS, byUnblocking, dependsOn, laneOf, resolveDeps, onClaude, parseRefs, plan, planSpecs, queueNote } from "./scheduler-rules.mjs";
import { isModule, specRules } from "./spec-lint.mjs";
import { untilFrom } from "./usage-limit.mjs";

const repo = process.env.GITHUB_REPOSITORY;
const maxParallel = Number(process.env.MAX_PARALLEL || 3);
const webLanes = Number(process.env.WEB_LANES || 2);
const sharedLanes = Number(process.env.SHARED_LANES || process.env.FC_SHARED_LANES || 1);
const minQueue = Number(process.env.MIN_QUEUE || 5);
const dryRun = process.env.DRY_RUN === "1";
const specsInActions = process.env.FC_SPEC_IN_ACTIONS === "on";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
const ghJson = (...args) => JSON.parse(gh(...args) || "null");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

// The build's own lookup (change-for.sh): the folder the spec commit "spec: ... (#N)" added, else the proposal
// that says "Implements #N" (specs merged in a batch). Without it, deps, Touches and the lane would be unknown.
function changeFolderFor(issue) {
  try {
    return execFileSync("bash", [join(import.meta.dirname, "change-for.sh"), String(issue)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim() || null;
  } catch {
    return null;
  }
}

function changeOf(issue) {
  const name = changeFolderFor(issue);
  const read = (f) => {
    const p = name && `openspec/changes/${name}/${f}`;
    return p && existsSync(p) ? readFileSync(p, "utf8") : "";
  };
  const proposal = read("proposal.md");
  const text = [proposal, read("design.md"), read("tasks.md")].join("\n");
  return { name, proposal, touches: parseRefs(proposal, "Touches"), lane: laneOf(text) };
}

const issues = ghJson("issue", "list", "--repo", repo, "--state", "all", "--limit", "300", "--json", "number,title,state,labels,body");
const byNumber = new Map(issues.map((i) => [i.number, { ...i, labelNames: i.labels.map((l) => l.name) }]));
const open = [...byNumber.values()].filter((i) => i.state === "OPEN");
const has = (i, ...labels) => labels.some((l) => i.labelNames.includes(l));
const isDone = (n) => byNumber.get(n)?.state === "CLOSED";
const prs = ghJson("pr", "list", "--repo", repo, "--state", "all", "--limit", "300", "--json", "number,headRefName,state,body");
const depsOf = (number, body, proposal) => resolveDeps(dependsOn(body, proposal), prs, (n) => byNumber.has(n), number);

const busy = open
  .filter((i) => has(i, "build-now", "in-progress", "in-review"))
  .map((i) => ({ number: i.number, running: has(i, "build-now", "in-progress"), ...changeOf(i.number) }));

// Builds stopped by a Claude usage limit (label usage-limit) go back to the queue once the limit resets; until
// then every build that would run on Claude waits.
const now = Math.floor(Date.now() / 1000);
let claudePausedUntil = 0;
const resumed = [];
for (const i of open.filter((x) => has(x, "usage-limit"))) {
  const until = untilFrom(ghJson("issue", "view", String(i.number), "--repo", repo, "--json", "comments").comments.map((c) => c.body));
  if (until > now) {
    claudePausedUntil = Math.max(claudePausedUntil, until);
    continue;
  }
  resumed.push(i.number);
  i.labelNames = i.labelNames.filter((l) => l !== "usage-limit");
  if (!dryRun) gh("issue", "edit", String(i.number), "--repo", repo, "--remove-label", "usage-limit", "--add-label", "ready");
  if (!i.labelNames.includes("ready")) i.labelNames.push("ready");
}

const riskyIssue = (i, change) => {
  if (has(i, ...RISK_LABELS)) return true;
  try {
    return Boolean(change.name && riskOf({ change: change.name, labels: i.labelNames }).risky);
  } catch {
    return false;
  }
};
const buildProvider = process.env.VAR_BUILD_PROVIDER || process.env.FC_BUILD_PROVIDER || "deepseek";
const highProvider = process.env.FC_BUILD_HIGH_PROVIDER || "";

const ready = open
  .filter((i) => has(i, "ready") && !has(i, "on-hold", "build-now", "in-progress", "in-review", "needs-human", "usage-limit"))
  .sort((a, b) => a.number - b.number)
  .map((i) => {
    const change = changeOf(i.number);
    const claude = onClaude({ risky: riskyIssue(i, change), buildProvider, highProvider });
    return { number: i.number, title: i.title, deps: depsOf(i.number, i.body, change.proposal), ...change, claude };
  });

// Specs being written use an agent slot too (only when the factory writes specs in Actions).
const specsRunning = specsInActions ? open.filter((i) => has(i, "needs-spec", "spec-in-progress") && !has(i, "on-hold")).length : 0;
// Critical path first: every open issue's dependencies, from its change when it has one, else from its body.
const graph = open.filter((i) => !isDone(i.number)).map((i) => {
  const r = ready.find((x) => x.number === i.number);
  return { number: i.number, deps: r ? r.deps : depsOf(i.number, i.body, changeOf(i.number).proposal) };
});
const ordered = byUnblocking(ready, graph);
const moduleRules = specRules();
const decisions = plan({ ready: ordered, busy, isDone, maxParallel: maxParallel - specsRunning, webLanes, sharedLanes, claudePausedUntil, isModuleName: (t) => isModule(t, moduleRules) });
const actions = resumed.map((n) => `#${n}: back in the queue after the Claude usage limit`);
for (const d of decisions.filter((x) => x.start)) {
  actions.push(`#${d.number}: build dispatched`);
  if (dryRun) continue;
  gh("issue", "edit", String(d.number), "--repo", repo, "--remove-label", "ready", "--add-label", "build-now");
  gh("workflow", "run", "factory-build.yml", "--repo", repo, "--ref", "main", "-f", `issue=${d.number}`);
}

let specDecisions = [];
if (specsInActions) {
  const autopilot = open
    .filter((i) => has(i, "autopilot"))
    .sort((a, b) => a.number - b.number)
    .map((i) => ({ number: i.number, labelNames: i.labelNames, deps: depsOf(i.number, i.body, null) }));
  const running = busy.filter((b) => b.running).length + actions.length + specsRunning;
  specDecisions = planSpecs({ autopilot, byNumber, prs, running, maxParallel });
  for (const d of specDecisions.filter((x) => x.start)) {
    actions.push(`#${d.number}: spec dispatched`);
    if (dryRun) continue;
    gh("issue", "edit", String(d.number), "--repo", repo, "--add-label", "needs-spec");
    gh("workflow", "run", "factory-spec.yml", "--repo", repo, "--ref", "main", "-f", `issue=${d.number}`);
  }
}

const waiting = decisions.filter((d) => !d.start).length;
const row = (n, title, lane, note) => `| #${n} | ${String(title).replace(/\|/g, "/").slice(0, 60)} | ${lane} | ${note} |`;
const body = [
  "Factory state, written by the scheduler (`factory-scheduler.yml`). Read this first in every new session.",
  "",
  `Updated: ${new Date().toISOString()} · running builds: ${busy.filter((b) => b.running).length + decisions.filter((d) => d.start).length} of ${maxParallel} · web lanes: ${webLanes} · shared lanes: ${sharedLanes}` +
    (specsInActions ? ` · specs: ${specsRunning + specDecisions.filter((d) => d.start).length}` : ""),
  "",
  queueNote(waiting, minQueue),
  ...(claudePausedUntil ? ["", `**Claude usage limit: builds on Claude wait until ${new Date(claudePausedUntil * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC; DeepSeek builds go on.**`] : []),
  "",
  "| Issue | Title | Lane | Scheduler note |",
  "|---|---|---|---|",
  ...busy.map((b) => row(b.number, byNumber.get(b.number).title, b.lane, b.running ? "building" : "waiting for the gate")),
  ...ordered.map((r) => row(r.number, r.title, r.lane, decisions.find((d) => d.number === r.number).note + (r.unblocks ? ` (unblocks ${r.unblocks})` : ""))),
  ...specDecisions.map((d) => row(d.number, byNumber.get(d.number).title, "spec", d.note)),
  ...(busy.length || ready.length || specDecisions.length ? [] : ["| - | nothing building or ready | | |"]),
  "",
  "## Actions this run",
  ...(actions.length ? actions.map((a) => `- ${a}`) : ["- none"]),
].join("\n");

console.log(body);
if (!dryRun) {
  gh("label", "create", "factory-state", "--repo", repo, "--color", "0E8A16", "--description", "Written by the factory scheduler", "--force");
  const existing = ghJson("issue", "list", "--repo", repo, "--label", "factory-state", "--state", "open", "--json", "number");
  if (existing.length) gh("issue", "edit", String(existing[0].number), "--repo", repo, "--body", body);
  else gh("issue", "create", "--repo", repo, "--title", "Factory state", "--label", "factory-state", "--body", body);
}
