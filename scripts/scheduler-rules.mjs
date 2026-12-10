// Pure rules of the factory scheduler (factory review of 28 Nov 2026, F4), kept apart so they can be
// tested without gh or git. Adapted from Family Guardian's scheduler (FG ADR 0017).

import { envList, escapeRe, migrationsPath } from "./app-env.mjs";

// Files every UI change appends to (paths.append_only in the app config). A conflict in them is resolved
// by the sync workflow, so they do not stop two web builds from running together.
export const APPEND_ONLY = envList("FC_APPEND_ONLY");

export function parseRefs(text, key) {
  const line = (text || "").split("\n").find((l) => l.toLowerCase().startsWith(`${key.toLowerCase()}:`));
  if (!line) return [];
  return line.slice(key.length + 1).split(/[,\s]+/).map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== "none");
}

export function dependsOn(issueBody, proposal) {
  const numbers = [...parseRefs(issueBody, "Depends on"), ...parseRefs(proposal, "Depends on")]
    .map((d) => Number(d.replace("#", "")))
    .filter(Boolean);
  return [...new Set(numbers)].sort((a, b) => a - b);
}

// A "Depends on" number may be a pull request, not an issue (mycrm #288 named #287's spec PR). The scheduler only
// sees issues, so such a number would never count as merged: a spec/<n> or factory/<n> PR stands for issue n, a
// merged PR of no issue is done, anything else stays. prs: { number, headRefName, state }.
export function resolveDeps(deps, prs, isIssue, self = null) {
  const out = [];
  for (const d of deps) {
    const pr = isIssue(d) ? null : prs.find((p) => p.number === d);
    const owner = pr && /^(?:spec|factory)\/(\d+)$/.exec(pr.headRefName || "");
    const n = owner ? Number(owner[1]) : d;
    if (pr && !owner && pr.state === "MERGED") continue;
    if (n !== self && !out.includes(n)) out.push(n);
  }
  return out;
}

// Database builds have their own lane; migrations that main overtakes are renamed by sync (renumber-migrations.mjs).
// UI work runs in the web lanes; `scheduler.web_paths` (a regex) says what UI work is for the app's stack.
export const DEFAULT_WEB_PATHS = "\\.tsx\\b|apps/web/";
export const webPaths = () => process.env.FC_WEB_PATHS || DEFAULT_WEB_PATHS;

export function laneOf(plan, migrations = migrationsPath(), web = webPaths()) {
  if (migrations && new RegExp(escapeRe(migrations)).test(plan || "")) return "database";
  if (new RegExp(web).test(plan || "")) return "web";
  return "shared";
}

export function laneLimits(webLanes = 2, sharedLanes = 1) {
  return { database: 1, shared: Math.max(1, sharedLanes), web: Math.max(1, webLanes) };
}

// Decides which ready issues start now. `ready` is oldest first; each has number, deps, touches, lane.
// `busy` lists builds that run or wait for the gate: { touches, lane, running }. Only running builds use a lane
// slot: a database build frees its lane once its PR is open (mycrm: holding it until merge serialised half the queue).
// Labels that mark an issue risk-high by hand or from the product map (risk:high).
export const RISK_LABELS = ["risk-high", "risk:high"];

// Whether a build runs on Claude: models.build_high for risky items when it is set, else models.build.
export function onClaude({ risky, buildProvider, highProvider }) {
  return (risky && highProvider ? highProvider : buildProvider) === "anthropic";
}

// `claudePausedUntil` (epoch seconds, 0 = none): a Claude usage limit is active, so builds that run on Claude
// wait and DeepSeek builds go on.
export function plan({ ready, busy, isDone, maxParallel = 3, webLanes = 2, sharedLanes = 1, appendOnly = APPEND_ONLY, claudePausedUntil = 0, migrations = migrationsPath(), isModuleName = () => false }) {
  // Append-only files and the migrations folder never lock: sync merges both sides and renames overtaken migrations,
  // and the database lane orders the builds (mycrm: #77, #119, #126 waited on #75's migrations folder).
  const dir = (migrations || "").replace(/\/+$/, "");
  // Only files and modules lock. Capability names (bare kebab-case, listed for the spec lint and the risk tier) do
  // not: two changes to one capability wait for each other only when they name the same file (owner, 9 Dec 2026).
  const capability = (t) => /^[a-z0-9-]+$/.test(t) && !isModuleName(t);
  const locks = (t) => !appendOnly.includes(t) && !capability(t) && !(dir && (t === dir || t.startsWith(`${dir}/`)));
  const limits = laneLimits(webLanes, sharedLanes);
  const used = { database: 0, shared: 0, web: 0 };
  let running = 0;
  const taken = new Set();
  for (const b of busy) {
    if (b.running) running++;
    if (b.running) used[b.lane]++;
    for (const t of b.touches) if (locks(t)) taken.add(t);
  }
  const decisions = [];
  for (const issue of ready) {
    const waiting = issue.deps.filter((d) => !isDone(d));
    const clash = issue.touches.filter((t) => taken.has(t));
    let start = false;
    let note;
    // `name: null` means no change folder was found: its deps, Touches and lane are unknown, so it never starts blind.
    if (issue.name === null) note = 'waits: no OpenSpec change found (a "spec: ... (#N)" commit or "Implements #N" in a proposal)';
    else if (waiting.length) note = `waits for ${waiting.map((d) => `#${d}`).join(", ")} to be merged`;
    else if (clash.length) note = `waits: ${clash.join(", ")} is being changed by another build`;
    else if (issue.claude && claudePausedUntil) note = `queued: Claude usage limit until ${new Date(claudePausedUntil * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    else if (running >= maxParallel) note = "queued: parallel limit";
    else if (used[issue.lane] >= limits[issue.lane]) note = `queued: ${issue.lane} lane full`;
    else {
      start = true;
      note = `build started (${issue.lane} lane)`;
      running++;
      used[issue.lane]++;
      for (const t of issue.touches) if (locks(t)) taken.add(t);
    }
    decisions.push({ number: issue.number, start, note });
  }
  return decisions;
}

// The builders should never wait for specs: below the minimum, the state issue asks for more.
export function queueNote(readyCount, minQueue = 5) {
  return readyCount >= minQueue
    ? `Queue: ${readyCount} approved specs waiting (minimum ${minQueue}).`
    : `**Queue low: ${readyCount} approved specs waiting, minimum ${minQueue}. Approve ${minQueue - readyCount} more specs so builds do not stop.**`;
}

// Spec starting for `autopilot` issues (features.spec_in_actions, from FG ADR 0017). on-hold comes first:
// an issue on hold is never started, whatever else it is labelled.
export const STATE_LABELS = ["on-hold", "needs-spec", "spec-in-progress", "spec-review", "ready", "build-now", "in-progress", "in-review", "needs-human"];

export function stateOf(labelNames) {
  return STATE_LABELS.find((l) => labelNames.includes(l)) || "new";
}

// An issue that a hand-made PR already closes must not get factory work as well (FG #154-#157 were specified twice).
export function coveredBy(issue, prs) {
  const closes = new RegExp(String.raw`\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+#${issue}\b`, "i");
  const pr = prs.find(
    (p) => ["OPEN", "MERGED"].includes(p.state) && !/^(factory|spec)\//.test(p.headRefName) && closes.test(p.body || ""),
  );
  return pr ? pr.number : null;
}

// A dependency's spec is approved once it is merged (issue closed) or its issue is ready or later.
export const specApproved = (issue) => issue?.state === "CLOSED" || ["ready", "build-now", "in-progress", "in-review"].some((l) => issue?.labelNames.includes(l));

// Decides which new `autopilot` issues (oldest first, each { number, labelNames, deps }) get `needs-spec` now.
// `running` is the agent jobs already running (builds and specs); a started spec counts against maxParallel.
export function planSpecs({ autopilot, byNumber, prs = [], running = 0, maxParallel = 3 }) {
  const decisions = [];
  let active = running;
  for (const issue of autopilot) {
    if (stateOf(issue.labelNames) !== "new") continue;
    const covering = coveredBy(issue.number, prs);
    const waiting = issue.deps.filter((d) => !specApproved(byNumber.get(d)));
    let start = false;
    let note;
    if (covering) note = `covered by PR #${covering}: no factory work started`;
    else if (waiting.length) note = `waits for specs of ${waiting.map((d) => `#${d}`).join(", ")}`;
    else if (active >= maxParallel) note = "queued: parallel limit";
    else {
      start = true;
      active++;
      note = "spec started";
    }
    decisions.push({ number: issue.number, start, note });
  }
  return decisions;
}

// Critical path first: ready issues ordered by how many open issues wait on them, directly or through others,
// then oldest first (mycrm: #73, #96 and #65 each unblocked 3 to 5 stories). `graph` is every open issue's
// { number, deps }; `ready` items need `number`. Returns a new array, each item with `unblocks`.
export function byUnblocking(ready, graph) {
  const dependents = new Map();
  for (const { number, deps } of graph) for (const d of deps || []) dependents.set(d, [...(dependents.get(d) || []), number]);
  const count = (n) => {
    const seen = new Set();
    const stack = [...(dependents.get(n) || [])];
    while (stack.length) {
      const m = stack.pop();
      if (seen.has(m) || m === n) continue;
      seen.add(m);
      stack.push(...(dependents.get(m) || []));
    }
    return seen.size;
  };
  return ready.map((r) => ({ ...r, unblocks: count(r.number) })).sort((a, b) => b.unblocks - a.unblocks || a.number - b.number);
}
