// Merges a green factory PR the way a merge queue would (decision 0012): bring it up to date with main once,
// wait for the checks on that exact head, then squash-merge only that head. Main may move again while the
// checks run; the PR is not updated a second time, so parallel lanes cannot starve each other.
// Green means: every check passed, every workflow run on the head finished green (a run waiting for approval
// never shows as a check, so land reads the runs too), and a risk-high PR has its gate check: factory/review
// on a build PR, factory/architect on a spec PR. A changes-needed or needs-human label stops it. `require` adds checks that must be present and pass.
// Usage: ai-factory land <pr> [--repo owner/name] [--require <part of a check name>]...
import { migrationsPath } from "./app-env.mjs";
import { renames } from "./renumber-migrations.mjs";

const FAILED = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR", "STALE"]);

// "pass", "fail", "pending" or "none" for a PR's statusCheckRollup.
export function checksState(rollup = []) {
  if (!rollup.length) return "none";
  let pending = false;
  for (const c of rollup) {
    const result = c.__typename === "StatusContext" ? c.state : c.status === "COMPLETED" ? c.conclusion : null;
    if (result === null || result === "PENDING" || result === "EXPECTED") pending = true;
    else if (FAILED.has(result)) return "fail";
  }
  return pending ? "pending" : "pass";
}

const RISK_LABELS = ["risk-high", "risk:high"];
const RUN_FAILED = new Set(["failure", "timed_out", "startup_failure", "cancelled"]);
const WAITING = new Set(["action_required", "waiting"]);

// The latest run of each workflow on the head: "pass", "fail", "pending" or "approval" (a run that waits for
// someone to approve it), with the names behind the answer.
export function runsState(runs = []) {
  const latest = new Map();
  for (const r of runs) {
    const prev = latest.get(r.name);
    if (!prev || new Date(r.created_at) > new Date(prev.created_at)) latest.set(r.name, r);
  }
  const all = [...latest.values()];
  const named = (f) => all.filter(f).map((r) => r.name);
  const approval = named((r) => WAITING.has(r.status) || r.conclusion === "action_required");
  if (approval.length) return { state: "approval", names: approval };
  const failed = named((r) => r.status === "completed" && RUN_FAILED.has(r.conclusion));
  if (failed.length) return { state: "fail", names: failed };
  const pending = named((r) => r.status !== "completed");
  return pending.length ? { state: "pending", names: pending } : { state: "pass", names: [] };
}

// A push by the workflow token (sync-pr.sh) starts no workflows, yet GitHub still records a pull_request run for
// each workflow that listens to it: it waits as action_required and ends "failure" with no jobs ("workflow file
// issue") when the branch is deleted (mycrm, 10 Dec). Such a run, waiting or failed, confirmed to have no jobs, says
// nothing about the PR: an event of the workflow token never starts a run, so there is nothing to approve. Any run
// with a job, or one whose jobs cannot be read, still counts, and a waiting run started by anyone else still stops land.
export const BOT = "github-actions[bot]";
const phantomState = (r) => (r.status === "completed" && r.conclusion === "failure") || WAITING.has(r.status) || r.conclusion === "action_required";
export const maybeJobless = (r) => r.event === "pull_request" && phantomState(r) && (r.triggering_actor?.login ?? r.actor?.login) === BOT;
export function dropJobless(runs = [], jobCount) {
  return runs.filter((r) => !(maybeJobless(r) && jobCount(r.id) === 0));
}

const checkName = (c) => (c.__typename === "StatusContext" ? c.context : `${c.workflowName ? `${c.workflowName} / ` : ""}${c.name}`);
const checkPassed = (c) => (c.__typename === "StatusContext" ? c.state === "SUCCESS" : c.status === "COMPLETED" && c.conclusion === "SUCCESS");

// Check patterns this PR needs besides "everything green": the risk gate of a risk-high PR, plus `require`.
export function requiredChecks({ labels = [], headRefName = "" }, require = []) {
  const out = [...require];
  if (labels.some((l) => RISK_LABELS.includes(l.name ?? l))) {
    if (headRefName.startsWith("spec/")) out.push("factory/architect");
    else out.push("factory/review");
  }
  return out;
}

// Labels that mean a reviewer or a gate said no; they stop land whatever the checks say.
export const BLOCKING_LABELS = ["architect-changes-needed", "review-changes-needed", "needs-human"];
// Factory build PRs auto-land may merge, oldest first: not draft, no hold label, and every check finished green,
// or a passed AI review with the other checks still running (the review often ends before CI; land waits for them).
// Spec PRs stay with a person: merging a spec is the approval of what gets built.
export const HOLD_LABELS = [...BLOCKING_LABELS, "on-hold"];
// With specs (land.specs), spec PRs whose factory/architect status passed are candidates too.
export const ARCHITECT = "factory/architect";
const passedStatus = (p, context) => (p.statusCheckRollup ?? []).some((c) => c.context === context && c.state === "SUCCESS");
export function landCandidates(prs = [], { specs = false } = {}) {
  return prs
    .filter((p) => !p.isDraft && (p.headRefName?.startsWith("factory/") || (specs && p.headRefName?.startsWith("spec/") && passedStatus(p, ARCHITECT))))
    .filter((p) => !(p.labels ?? []).some((l) => HOLD_LABELS.includes(l.name ?? l)))
    .filter((p) => {
      const state = checksState(p.statusCheckRollup);
      const reviewed = passedStatus(p, p.headRefName.startsWith("spec/") ? ARCHITECT : "factory/review");
      return state === "pass" || (state === "pending" && reviewed);
    })
    .map((p) => p.number)
    .sort((a, b) => a - b);
}

export const blockingLabels = (labels = []) => labels.map((l) => l.name ?? l).filter((l) => BLOCKING_LABELS.includes(l));

// Required names (case-insensitive substrings of the check name) with no passing check yet.
export function missingChecks(rollup = [], patterns = []) {
  return patterns.filter((pat) => {
    const want = pat.toLowerCase();
    return !rollup.some((c) => checkName(c).toLowerCase().includes(want) && checkPassed(c));
  });
}

const FIELDS = "state,isDraft,headRefOid,headRefName,baseRefName,labels,mergeStateStatus,statusCheckRollup";

// Migrations this PR adds whose numbers main took after its checks ran (mycrm #236 and #244 both merged a 0034
// within 24 seconds). Read just before the merge; an app without the folder has nothing to check.
export function migrationClash({ repo, gh, pr, base = "main", dir = migrationsPath() }) {
  if (!dir) return [];
  try {
    const onMain = JSON.parse(gh(["api", `repos/${repo}/contents/${dir}?ref=${base}`]) || "[]");
    if (!Array.isArray(onMain)) return [];
    const main = onMain.map((f) => f.path);
    const files = JSON.parse(gh(["pr", "view", String(pr), "--repo", repo, "--json", "files"]) || "{}").files || [];
    const added = files.map((f) => f.path).filter((f) => f.startsWith(`${dir}/`) && !main.includes(f));
    return renames({ main, added });
  } catch {
    return [];
  }
}

const firstLine = (e) => String(e?.stderr || e?.message || e).trim().split("\n")[0];

// ok: merged. wait: not ready yet (checks running, runs waiting for approval, a required check not there, the PR
// moved); auto-land skips it without failing. Any other result is a refusal a person must look at.
export async function land(pr, { repo, gh, require = [], migrations = migrationsPath(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, waitMinutes = 45, startMinutes = 5 }) {
  const view = () => JSON.parse(gh(["pr", "view", String(pr), "--repo", repo, "--json", FIELDS]));
  const jobCount = (id) => {
    try {
      const n = JSON.parse(gh(["api", `repos/${repo}/actions/runs/${id}/jobs?per_page=1`]) || "{}").total_count;
      return typeof n === "number" ? n : -1;
    } catch {
      return -1;
    }
  };
  const runsOf = (sha) => {
    try {
      return dropJobless(JSON.parse(gh(["api", `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`]) || "{}").workflow_runs || [], jobCount);
    } catch {
      return [];
    }
  };
  let p = view();
  if (p.state !== "OPEN") return { ok: false, wait: true, why: `PR #${pr} is ${p.state.toLowerCase()}` };
  if (p.isDraft) return { ok: false, wait: true, why: `PR #${pr} is a draft` };
  const stop = blockingLabels(p.labels);
  if (stop.length) return { ok: false, why: `PR #${pr} is labelled ${stop.join(", ")}: settle it first` };
  for (let i = 0; i < 5 && p.mergeStateStatus === "UNKNOWN"; i++) {
    await sleep(3000);
    p = view();
  }
  if (p.mergeStateStatus === "DIRTY") return { ok: false, why: `PR #${pr} conflicts with main: resolve it (the sync workflow or by hand), then land again` };
  if (p.mergeStateStatus === "BEHIND") {
    log(`#${pr} is behind main: updating it once.`);
    try {
      gh(["pr", "update-branch", String(pr), "--repo", repo]);
    } catch (e) {
      return { ok: false, why: `PR #${pr}: the update from main failed (${firstLine(e)})` };
    }
    const before = p.headRefOid;
    for (let i = 0; i < 20 && p.headRefOid === before; i++) {
      await sleep(3000);
      p = view();
    }
    if (p.headRefOid === before) return { ok: false, wait: true, why: `PR #${pr}: the update did not show up; land again` };
  }
  const head = p.headRefOid;
  const needed = requiredChecks(p, require);
  log(`Waiting for the checks on ${head.slice(0, 7)}${needed.length ? ` (required: ${needed.join(", ")})` : ""}.`);
  const started = Date.now();
  for (;;) {
    const state = checksState(p.statusCheckRollup);
    const runs = runsState(runsOf(head));
    const missing = missingChecks(p.statusCheckRollup, needed);
    const minutes = (Date.now() - started) / 60000;
    const at = head.slice(0, 7);
    if (state === "fail") return { ok: false, why: `PR #${pr}: a check failed on ${at}` };
    if (runs.state === "fail") return { ok: false, why: `PR #${pr}: workflow run(s) failed on ${at}: ${runs.names.join(", ")}` };
    if (runs.state === "approval") return { ok: false, wait: true, why: `PR #${pr}: workflow run(s) on ${at} wait for approval and have not run: ${runs.names.join(", ")}. Approve them in Actions, then land again` };
    if (state === "pass" && runs.state === "pass" && !missing.length) break;
    if (state === "none" && runs.state === "pass" && minutes > startMinutes) return { ok: false, wait: true, why: `PR #${pr}: no checks started on ${at} in ${startMinutes} minutes` };
    if (state === "pass" && runs.state === "pass" && missing.length && minutes > startMinutes) {
      return { ok: false, wait: true, why: `PR #${pr}: required check(s) did not pass on ${at}: ${missing.join(", ")}` };
    }
    if (minutes > waitMinutes) return { ok: false, wait: true, why: `PR #${pr}: checks still running after ${waitMinutes} minutes` };
    await sleep(20000);
    p = view();
    if (p.headRefOid !== head) return { ok: false, wait: true, why: `PR #${pr}: someone pushed during the checks; land again` };
  }
  const clash = migrationClash({ repo, gh, pr, base: p.baseRefName || "main", dir: migrations });
  if (clash.length) {
    const names = clash.map(([from, to]) => `${from.split("/").pop()} -> ${to.split("/").pop()}`).join(", ");
    return { ok: false, why: `PR #${pr}: main now uses this PR's migration number (${names}); the sync workflow renames it, then land again` };
  }
  try {
    gh(["pr", "merge", String(pr), "--repo", repo, "--squash", "--delete-branch", "--match-head-commit", head]);
  } catch (e) {
    return { ok: false, why: `PR #${pr}: the merge failed (${firstLine(e)})` };
  }
  return { ok: true, why: `PR #${pr} merged at ${head.slice(0, 7)}` };
}

// Auto-land: lands each candidate in turn. Exit code 1 only for a refusal; nothing ready, or only PRs still
// waiting, is a quiet 0 (49 of 74 mycrm runs were red, mostly for that, and hid the real refusals).
export async function landReady(prs, { specs = false, require = [], landPr, log = console.log }) {
  const ready = landCandidates(prs, { specs });
  if (!ready.length) {
    log("No factory PR is ready to land.");
    return 0;
  }
  log(`Ready to land: ${ready.map((n) => `#${n}`).join(", ")}`);
  const isSpec = new Set(prs.filter((p) => p.headRefName?.startsWith("spec/")).map((p) => p.number));
  const tally = { merged: 0, waiting: 0, refused: 0 };
  for (const pr of ready) {
    let r;
    try {
      r = await landPr(pr, isSpec.has(pr) ? [...require, ARCHITECT] : require);
    } catch (e) {
      r = { ok: false, why: `PR #${pr}: ${firstLine(e)}` };
    }
    log(r.why);
    tally[r.ok ? "merged" : r.wait ? "waiting" : "refused"]++;
  }
  log(`Merged ${tally.merged}, still waiting ${tally.waiting}, refused ${tally.refused}.`);
  return tally.refused ? 1 : 0;
}
