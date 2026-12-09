// Merges a green factory PR the way a merge queue would (decision 0012): bring it up to date with main once,
// wait for the checks on that exact head, then squash-merge only that head. Main may move again while the
// checks run; the PR is not updated a second time, so parallel lanes cannot starve each other.
// Usage: ai-factory land <pr> [--repo owner/name]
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

const FIELDS = "state,isDraft,headRefOid,mergeStateStatus,statusCheckRollup";

export async function land(pr, { repo, gh, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, waitMinutes = 45, startMinutes = 5 }) {
  const view = () => JSON.parse(gh(["pr", "view", String(pr), "--repo", repo, "--json", FIELDS]));
  let p = view();
  if (p.state !== "OPEN") return { ok: false, why: `PR #${pr} is ${p.state.toLowerCase()}` };
  if (p.isDraft) return { ok: false, why: `PR #${pr} is a draft` };
  for (let i = 0; i < 5 && p.mergeStateStatus === "UNKNOWN"; i++) {
    await sleep(3000);
    p = view();
  }
  if (p.mergeStateStatus === "DIRTY") return { ok: false, why: `PR #${pr} conflicts with main: resolve it (the sync workflow or by hand), then land again` };
  if (p.mergeStateStatus === "BEHIND") {
    log(`#${pr} is behind main: updating it once.`);
    gh(["pr", "update-branch", String(pr), "--repo", repo]);
    const before = p.headRefOid;
    for (let i = 0; i < 20 && p.headRefOid === before; i++) {
      await sleep(3000);
      p = view();
    }
    if (p.headRefOid === before) return { ok: false, why: `PR #${pr}: the update did not show up; land again` };
  }
  const head = p.headRefOid;
  log(`Waiting for the checks on ${head.slice(0, 7)}.`);
  const started = Date.now();
  for (;;) {
    const state = checksState(p.statusCheckRollup);
    const minutes = (Date.now() - started) / 60000;
    if (state === "fail") return { ok: false, why: `PR #${pr}: a check failed on ${head.slice(0, 7)}` };
    if (state === "pass") break;
    if (state === "none" && minutes > startMinutes) return { ok: false, why: `PR #${pr}: no checks started on ${head.slice(0, 7)} in ${startMinutes} minutes` };
    if (minutes > waitMinutes) return { ok: false, why: `PR #${pr}: checks still running after ${waitMinutes} minutes` };
    await sleep(20000);
    p = view();
    if (p.headRefOid !== head) return { ok: false, why: `PR #${pr}: someone pushed during the checks; land again` };
  }
  gh(["pr", "merge", String(pr), "--repo", repo, "--squash", "--delete-branch", "--match-head-commit", head]);
  return { ok: true, why: `PR #${pr} merged at ${head.slice(0, 7)}` };
}
