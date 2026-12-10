"use strict";

const P = window.ProjectsCore;
const API = "https://api.github.com";
const TOKEN_KEY = "factory-dashboard-token";
const ADDED_KEY = "factory-dashboard-projects";
const LAST_KEY = "factory-dashboard-last-project";
const DEFAULT_PROJECTS = [
  { name: "Family Guardian", repo: "nhanquy-tran/family-guardian", colour: "#2457d6" },
  { name: "Waypoint", repo: "nhanquy-tran/waypoint", colour: "#2f8f6b" },
  { name: "Family Chores", repo: "nhanquy-tran/family-chores", colour: "#b0602c" },
  { name: "PulsePath", repo: "nhanquy-tran/pulsepath", colour: "#0f7b6c" },
  { name: "mycrm", repo: "nhanquy-tran/mycrm", colour: "#7a4cc2" },
];
const COLUMNS = ["needs-spec", "spec-in-progress", "spec-review", "ready", "in-progress", "in-review", "needs-human"];
const TRUSTED_AUTHORS = ["OWNER", "MEMBER", "COLLABORATOR"];

// The selected project. `info` holds per-repo overview data (counts, spend, lock) for the project menu.
const project = { base: DEFAULT_PROJECTS, list: [], repo: "", sets: P.workflowSets([]), setsReady: false, info: new Map() };
const freshState = () => ({ issues: [], pulls: [], runs: [], history: [], metrics: [], reviews: new Map(), gates: [], models: [], linked: new Map(), byNumber: new Map(), loadedAt: 0, repo: "" });
const state = freshState();
// Keyed by repo, so switching never mixes projects.
const shaCache = new Map();
const workflowCache = new Map();
// The last full load of each project, so switching back within 2 minutes costs no API calls.
const snapshots = new Map();

// ---------- helpers ----------

function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
function setToken(value) {
  try { value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
}

class Raw { constructor(s) { this.s = s; } }
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function toHtml(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(toHtml).join("");
  if (v === null || v === undefined || v === false) return "";
  return esc(v);
}
// Tagged template: every interpolated value is escaped unless it is already html`...` output.
function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += toHtml(v) + strings[i + 1]; });
  return new Raw(out);
}
function put(id, content) { document.getElementById(id).innerHTML = toHtml(content); }

const $ = (id) => document.getElementById(id);
const money = (n) => "$" + (n || 0).toFixed(2);
function duration(ms) {
  if (ms < 60000) return `${Math.round(ms / 1000)} s`;
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
function age(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
function startOfWeek() {
  const d = new Date(startOfToday());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const ghUrl = (path) => `https://github.com/${project.repo}/${path}`;

// ---------- GitHub API ----------

async function gh(path, { method = "GET", body, raw = false } = {}) {
  const headers = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-cache" });
  const left = res.headers.get("x-ratelimit-remaining");
  if (left !== null) {
    const reset = new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000);
    const at = reset.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    $("rate").textContent = `GitHub API: ${left} left (resets ${at})`;
    $("rate").title = `${left} of ${res.headers.get("x-ratelimit-limit")} GitHub API requests left this hour`;
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).message || msg; } catch { /* not json */ }
    if (res.status === 403 && left === "0") msg = "rate limit reached, add a token or wait";
    const err = new Error(`${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  return raw ? text : text ? JSON.parse(text) : null;
}

async function ghPages(path, maxPages) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const items = await gh(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

// Responses for a fixed commit never change, so they are cached for the life of the page.
async function ghBySha(shaKey, path, opts) {
  const key = `${project.repo}:${shaKey}`;
  if (!shaCache.has(key)) shaCache.set(key, gh(path, opts).catch((e) => { shaCache.delete(key); throw e; }));
  return shaCache.get(key);
}

// ---------- data ----------

function parseMetrics(comments) {
  const out = [];
  for (const c of comments) {
    const trusted = TRUSTED_AUTHORS.includes(c.author_association) || c.user?.login === "github-actions[bot]";
    const m = trusted && /<!-- factory-metrics (\{.*?\}) -->/.exec(c.body || "");
    if (!m) continue;
    try {
      const data = JSON.parse(m[1]);
      // Lines the old `gates --post --metrics` wrote ($0, no times): `ai-factory usage` posts the real steps.
      if (data.provider === "claude-local" && data.cost_source === "subscription") continue;
      out.push({ ...data, target: Number(c.issue_url.split("/").pop()), at: data.at || c.created_at, url: c.html_url });
    } catch { /* malformed comment */ }
  }
  return out;
}

// `ai-factory gates` runs on a laptop build's PR: { runs, failed, first_pass_run, failed_gates }, newest per PR.
function parseGatesRuns(comments) {
  const out = new Map();
  for (const c of comments) {
    const trusted = TRUSTED_AUTHORS.includes(c.author_association) || c.user?.login === "github-actions[bot]";
    const m = trusted && /<!-- factory-gates (\{.*?\}) -->/.exec(c.body || "");
    if (!m) continue;
    try {
      out.set(Number(c.issue_url.split("/").pop()), JSON.parse(m[1]));
    } catch { /* malformed comment */ }
  }
  return out;
}

// Reviewer comments, newest first per PR. Verdict from the hidden factory-review marker, else from the text.
function parseReview(c) {
  if (c.user?.login !== "github-actions[bot]" || /factory-metrics/.test(c.body || "") || !/Verdict:|factory-review/.test(c.body || "")) return null;
  const body = c.body || "";
  let data = null;
  const m = /<!-- factory-review (\{[^}]*\}) -->/.exec(body);
  if (m) { try { data = JSON.parse(m[1]); } catch { /* fall back to the text */ } }
  const verdict = data?.verdict || (/verdict:[* ]*changes needed/i.test(body) ? "changes-needed" : /verdict:[* ]*looks good/i.test(body) ? "looks-good" : "unknown");
  const findingsText = body.split(/human check/i)[0];
  const findings = data ? (data.high || 0) + (data.medium || 0) + (data.low || 0) : (findingsText.match(/^\s*\d+\.\s/gm) || []).length;
  return { verdict, findings, at: c.created_at, url: c.html_url, body: body.replace(/<!-- factory-review[^>]*-->/, "").trim() };
}

function parseReviews(comments) {
  const map = new Map();
  for (const c of comments) {
    const review = parseReview(c);
    if (!review) continue;
    const n = Number(c.issue_url.split("/").pop());
    map.set(n, [...(map.get(n) || []), review].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)));
  }
  return map;
}

// The newest review at a moment (for example at the merge), or the newest overall.
function reviewAt(prNumber, iso) {
  return (state.reviews.get(prNumber) || []).find((r) => !iso || Date.parse(r.at) <= Date.parse(iso)) || null;
}

// Which issue a PR belongs to and as what: spec/<n> and factory/<n> branches; a local build's
// feat/<n>-<slug> or fix/<n>-<slug> branch, or failing that a "Closes #<n>" in its body, counts as the build PR.
function prOwner(pr) {
  const m = /^(spec|factory)\/(\d+)$/.exec(pr.head.ref);
  if (m) return { kind: m[1], n: Number(m[2]) };
  const local = /^(?:feat|fix)\/(\d+)(?:-|$)/.exec(pr.head.ref) || /\b(?:closes|fixes|resolves)\s+#(\d+)\b/i.exec(pr.body || "");
  return local && !pr.head.ref.startsWith("spec/") ? { kind: "factory", n: Number(local[1]) } : null;
}

function linkPulls() {
  state.linked = new Map();
  for (const pr of state.pulls) {
    const link = prOwner(pr);
    if (!link) continue;
    const entry = state.linked.get(link.n) || {};
    if (!entry[link.kind] || pr.number > entry[link.kind].number) entry[link.kind] = pr;
    state.linked.set(link.n, entry);
  }
}

// Maps an issue or PR number to the issue it belongs to.
function issueOf(number) {
  const pr = state.pulls.find((p) => p.number === number);
  return (pr && prOwner(pr)?.n) || number;
}

// The project's workflows, read once per repo: they decide which runs count as agent runs and what the Workflow tab draws.
async function loadWorkflows(repo) {
  if (!workflowCache.has(repo)) {
    workflowCache.set(repo, gh(`/repos/${repo}/actions/workflows?per_page=100`).then((r) => P.workflowSets(r.workflows))
      .catch((e) => { workflowCache.delete(repo); throw e; }));
  }
  return workflowCache.get(repo);
}

let loadSeq = 0;
async function load() {
  const repo = project.repo;
  const seq = ++loadSeq;
  const stale = () => seq !== loadSeq || repo !== project.repo;
  $("status").textContent = "Loading…";
  $("banner").hidden = true;
  try {
    const sets = await loadWorkflows(repo);
    if (stale()) return;
    project.sets = sets;
    project.setsReady = true;
    renderWorkflow();
    const [items, pulls, runs, comments, history] = await Promise.all([
      ghPages(`/repos/${repo}/issues?state=all`, 3),
      ghPages(`/repos/${repo}/pulls?state=all`, 2),
      gh(`/repos/${repo}/actions/runs?per_page=100`).then((r) => r.workflow_runs),
      ghPages(`/repos/${repo}/issues/comments?sort=created&direction=desc`, 3),
      Promise.all(sets.history.map((w) => gh(`/repos/${repo}/actions/workflows/${w}/runs?per_page=100&exclude_pull_requests=true`)
        .then((r) => r.workflow_runs).catch(() => []))).then((lists) => lists.flat()),
    ]);
    if (stale()) return;
    state.repo = repo;
    state.issues = items.filter((i) => !i.pull_request);
    state.byNumber = new Map(items.map((i) => [i.number, i]));
    state.pulls = pulls;
    state.runs = runs.filter((r) => P.runIn(r, sets.shown) && r.conclusion !== "skipped");
    state.metrics = parseMetrics(comments);
    state.gatesRuns = parseGatesRuns(comments);
    state.reviews = parseReviews(comments);
    state.gates = parseGates(comments);
    state.history = history.filter((r) => r.conclusion !== "skipped");
    linkPulls();
    state.models = buildIssueModels();
    state.loadedAt = Date.now();
    snapshots.set(repo, { state: { ...state }, sets, at: state.loadedAt });
    renderAll();
    setInfo(repo, { locked: false, reason: "", counts: P.projectCounts(state.issues, state.pulls), spend: P.spendSince(state.metrics, Date.now() - WEEK_MS), spendKnown: true, at: Date.now() });
    $("status").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    await Promise.all([renderSpecs(), renderLander(), renderFirstPass().catch((e) => put("first-pass", sectionNote(`Could not measure first pass: ${e.message}`))),
      renderWaits().catch((e) => put("waits", sectionNote(`Could not measure the waits: ${e.message}`)))]);
  } catch (e) {
    if (stale()) return;
    snapshots.delete(repo);
    const reason = P.accessFromError(e.status);
    if (reason) {
      setInfo(repo, { locked: true, reason, at: Date.now() });
      showBanner(`🔒 ${projectName(repo)} (${repo}): ${reason}.`);
      renderLocked(reason);
    } else showBanner(`Could not load ${repo}: ${e.message}`);
    $("status").textContent = "";
  }
}

function renderAll() {
  renderBoard();
  renderRuns();
  renderCost();
  renderHealth();
  renderWorkflow();
}

// Shows a project's last full load when it is under 2 minutes old; false when it has to be loaded again.
function restoreSnapshot(repo) {
  const snap = snapshots.get(repo);
  if (!snap || !P.isFresh(snap.at, Date.now())) return false;
  Object.assign(state, snap.state);
  project.sets = snap.sets;
  project.setsReady = true;
  renderAll();
  $("status").textContent = `Updated ${new Date(snap.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  renderSpecs().catch((e) => showBanner(`Could not load: ${e.message}`));
  renderLander().catch((e) => showBanner(`Could not load the lander: ${e.message}`));
  renderFirstPass().catch((e) => put("first-pass", sectionNote(`Could not measure first pass: ${e.message}`)));
  renderWaits().catch((e) => put("waits", sectionNote(`Could not measure the waits: ${e.message}`)));
  return true;
}

function showBanner(text) {
  $("banner").textContent = text;
  $("banner").hidden = false;
}

// ---------- board ----------

function prLink(kind, pr) {
  if (!pr) return "";
  const st = pr.merged_at ? "merged" : pr.state;
  return html`<a href="${pr.html_url}" target="_blank" rel="noopener">${kind} #${pr.number}</a> <span class="st-${st}">${st}</span>`;
}

function prChip(kind, pr) {
  if (!pr) return "";
  const st = pr.merged_at ? "merged" : pr.state;
  const review = reviewAt(pr.number, pr.merged_at);
  const flag = review && review.verdict === "changes-needed" ? html`<span class="verdict bad" title="AI review: changes needed (${review.findings} findings)">!</span>` : "";
  return html`<a class="pr st-${st}" href="${pr.html_url}" target="_blank" rel="noopener" title="${kind} PR #${pr.number}: ${st}">${kind[0].toUpperCase()}#${pr.number}${flag}</a>`;
}

function issueCard(issue) {
  const labels = issue.labels.map((l) => l.name);
  const areas = labels.filter((l) => l.startsWith("area:") || l === "bug").map((l) => l.replace("area:", ""));
  const prs = state.linked.get(issue.number) || {};
  const acts = [];
  if (issue.state === "open" && getToken()) {
    if (!labels.some((l) => COLUMNS.includes(l)) && !labels.includes("human-task")) {
      acts.push(html`<button class="small" data-act="label" data-n="${issue.number}" data-label="needs-spec" title="Add label needs-spec">needs-spec</button>`);
    }
    if (labels.includes("ready")) {
      acts.push(html`<button class="small" data-act="label" data-n="${issue.number}" data-label="build-now" title="Add label build-now">build-now</button>`);
    }
    for (const pr of [prs.spec, prs.factory]) {
      if (pr && pr.state === "open") acts.push(html`<button class="small primary" data-act="merge" data-n="${pr.number}">Merge #${pr.number}</button>`);
    }
    acts.push(html`<button class="small icon" data-act="comment" data-n="${issue.number}" title="Comment on #${issue.number}" aria-label="Comment">💬</button>`);
  }
  return html`<div class="card">
    <div class="title" title="${issue.title}"><a href="${issue.html_url}" target="_blank" rel="noopener">#${issue.number}</a> ${issue.title}</div>
    <div class="meta">
      ${areas.map((a) => html`<span class="chip">${a}</span>`)}
      <span title="Created ${issue.created_at}">${age(issue.created_at)}</span>
      ${prChip("spec", prs.spec)}${prChip("factory", prs.factory)}
      ${acts.length ? html`<span class="acts">${acts}</span>` : ""}
    </div>
  </div>`;
}

function renderBoard() {
  const cols = new Map([["backlog", []], ...COLUMNS.map((c) => [c, []]), ["done", []], ["human-task", []]]);
  for (const issue of state.issues) {
    const labels = issue.labels.map((l) => l.name);
    if (issue.state === "closed") cols.get("done").push(issue);
    else if (labels.includes("human-task")) cols.get("human-task").push(issue);
    else cols.get([...COLUMNS].reverse().find((c) => labels.includes(c)) || "backlog").push(issue);
  }
  cols.set("done", cols.get("done").sort((a, b) => Date.parse(b.closed_at) - Date.parse(a.closed_at)).slice(0, 15));
  for (const [name, list] of cols) if (name !== "done") list.sort((a, b) => a.number - b.number);

  // Empty columns collapse to a thin strip; busy columns get more width so their cards flow into a grid.
  put("board-cols", [...cols].map(([name, list]) => html`<div class="col${list.length ? "" : " empty"}${name === "human-task" ? " human" : ""}"${list.length ? html` style="flex-grow:${Math.min(3, Math.ceil(list.length / 5))}"` : ""}>
    <h4><span>${name}</span><span class="count">${list.length}</span></h4>
    ${list.length ? html`<div class="list">${list.map(issueCard)}</div>` : ""}
  </div>`));
}

// ---------- specs ----------

function taskProgress(md) {
  const done = (md.match(/^\s*- \[[xX]\]/gm) || []).length;
  const todo = (md.match(/^\s*- \[ \]/gm) || []).length;
  return { done, total: done + todo };
}

async function changeFolderOf(pr) {
  const files = await ghBySha(`files:${pr.number}:${pr.head.sha}`, `/repos/${project.repo}/pulls/${pr.number}/files?per_page=100`);
  for (const f of files) {
    const m = /^openspec\/changes\/([^/]+)\//.exec(f.filename);
    if (m && m[1] !== "archive") return m[1];
  }
  return null;
}

async function readTasks(folder, sha, archived) {
  const path = archived ? `openspec/changes/archive/${archived}/tasks.md` : `openspec/changes/${folder}/tasks.md`;
  try {
    const url = `/repos/${project.repo}/contents/${path}${sha ? `?ref=${sha}` : ""}`;
    const md = sha ? await ghBySha(`tasks:${sha}:${path}`, url, { raw: true }) : await gh(url, { raw: true });
    return taskProgress(md);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

async function renderSpecs() {
  const allSpecPrs = state.pulls.filter((p) => p.labels.some((l) => l.name === "spec") && (p.state === "open" || p.merged_at));
  const { items: specPrs, pager } = pageOf("specs", allSpecPrs);
  const repo = project.repo;
  // Task progress costs about two calls per spec PR: without a token (60 calls an hour, shared by every project) it is skipped.
  const deep = !!getToken();
  const [active, archive] = deep ? await Promise.all([
    gh(`/repos/${repo}/contents/openspec/changes`).catch(() => []),
    gh(`/repos/${repo}/contents/openspec/changes/archive`).catch(() => []),
  ]) : [[], []];
  const activeNames = active.filter((e) => e.type === "dir" && e.name !== "archive").map((e) => e.name);
  const archivedNames = archive.filter((e) => e.type === "dir").map((e) => e.name);

  const rows = await Promise.all(specPrs.map(async (pr) => {
    const folder = deep ? await changeFolderOf(pr).catch(() => null) : null;
    const issueNo = issueOf(pr.number);
    const factory = (state.linked.get(issueNo) || {}).factory;
    let where = "main";
    let progress = null;
    if (folder) {
      // Live progress: open factory branch first, then the open spec branch, then main, then the archive.
      if (factory && factory.state === "open") { where = `factory/${issueNo}`; progress = await readTasks(folder, factory.head.sha); }
      else if (pr.state === "open") { where = `spec/${issueNo}`; progress = await readTasks(folder, pr.head.sha); }
      else if (activeNames.includes(folder)) progress = await readTasks(folder, null);
      else {
        const arch = archivedNames.find((n) => n.endsWith(`-${folder}`));
        where = "archived";
        if (arch) progress = await readTasks(folder, null, arch);
      }
    }
    return { pr, folder, issueNo, where: deep ? where : "", progress };
  }));
  if (repo !== project.repo) return;

  put("specs-body", rows.length ? html`<table>
    <thead><tr><th>PR</th><th>Issue</th><th>Change</th><th>Tasks</th><th>Read from</th><th></th></tr></thead>
    <tbody>${rows.map(specRow)}</tbody></table>${pager}
    ${deep ? "" : html`<p class="muted small">Change folders and task progress need a token (about two API calls per spec PR).</p>`}` : html`<p class="muted">No spec PRs yet.</p>`);
}

function specRow({ pr, folder, issueNo, where, progress }) {
  const issue = issueNo && state.byNumber.get(issueNo);
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const canMerge = pr && pr.state === "open" && getToken();
  return html`<tr>
    <td>${pr ? prLink("spec", pr) : html`<span class="muted">none</span>`}</td>
    <td class="wrap">${issue ? html`<a href="${issue.html_url}" target="_blank" rel="noopener">#${issue.number}</a> ${issue.title}` : ""}</td>
    <td><code>${folder || "?"}</code></td>
    <td>${progress ? html`<span class="progress"><span style="width:${pct}%"></span></span>${progress.done}/${progress.total}` : html`<span class="muted">n/a</span>`}</td>
    <td class="muted">${where}</td>
    <td>${canMerge ? html`<button class="small primary" data-act="merge" data-n="${pr.number}">Merge</button>` : ""}</td>
  </tr>`;
}

// ---------- lander ----------

// Without a token the check states cost two calls per open PR out of 60 an hour, so only a few are read and the
// section does not refresh by itself. With a token one GraphQL query and one REST call read everything, every 10 s
// while the section is on screen.
const LANDER_FREE_PRS = 4;
const LANDER_MS = 10000;
const LANDER_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    config: object(expression: "HEAD:.factory/config.yml") { ... on Blob { text } }
    open: pullRequests(states: OPEN, first: 50, orderBy: { field: CREATED_AT, direction: ASC }) {
      nodes { number title url isDraft headRefName labels(first: 20) { nodes { name } }
        commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
          __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } } }
    }
    merged: pullRequests(states: MERGED, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number title url headRefName mergedAt }
    }
    building: issues(states: OPEN, labels: ["in-progress"], first: 20) { nodes { number title url } }
  }
}`;

const lander = { busy: false, visible: false, timer: 0, at: 0 };

async function landerData(repo) {
  const runs = await gh(`/repos/${repo}/actions/workflows/factory-land.yml/runs?per_page=20`)
    .then((r) => r.workflow_runs.filter((x) => x.conclusion !== "skipped"))
    .catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  if (getToken()) {
    const [owner, name] = repo.split("/");
    const res = await gh("/graphql", { method: "POST", body: { query: LANDER_QUERY, variables: { owner, name } } });
    if (res.errors) throw new Error(res.errors.map((e) => e.message).join("; "));
    const r = res.data.repository;
    const prs = r.open.nodes.map((p) => ({
      number: p.number, headRefName: p.headRefName, draft: p.isDraft, labels: p.labels.nodes, known: true,
      checks: LanderCore.checksFromRollup(p.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes || []),
      link: { html_url: p.url, number: p.number, state: "open" }, title: p.title,
    }));
    const landed = r.merged.nodes.map((p) => ({ number: p.number, headRefName: p.headRefName, mergedAt: p.mergedAt, link: { html_url: p.url, number: p.number, merged_at: p.mergedAt } }));
    return { runs, prs, landed, building: r.building.nodes.map((i) => ({ number: i.number, title: i.title, html_url: i.url })), specs: LanderCore.landSpecsOn(r.config?.text || "") };
  }
  const config = await gh(`/repos/${repo}/contents/.factory/config.yml`, { raw: true }).catch(() => "");
  const specs = LanderCore.landSpecsOn(typeof config === "string" ? config : "");
  const open = state.pulls.filter((p) => p.state === "open" && (p.head.ref.startsWith("factory/") || (specs && p.head.ref.startsWith("spec/"))));
  const deep = open.length <= LANDER_FREE_PRS;
  const prs = await Promise.all(open.map(async (p) => {
    const [status, checkRuns] = deep ? await Promise.all([
      gh(`/repos/${repo}/commits/${p.head.sha}/status`).then((r) => r.statuses).catch(() => []),
      gh(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`).then((r) => r.check_runs).catch(() => []),
    ]) : [[], []];
    return { number: p.number, headRefName: p.head.ref, draft: p.draft, labels: p.labels, checks: LanderCore.checksOf(status, checkRuns), link: p, known: deep };
  }));
  const landed = state.pulls.filter((p) => p.merged_at).map((p) => ({ number: p.number, headRefName: p.head.ref, mergedAt: p.merged_at, link: p }));
  const building = state.issues.filter((i) => i.state === "open" && i.labels.some((l) => l.name === "in-progress"));
  return { runs, prs, landed, building, specs };
}

async function renderLander() {
  const repo = project.repo;
  if (lander.busy) return;
  lander.busy = true;
  try {
    const d = await landerData(repo);
    if (repo !== project.repo) return;
    drawLander(d);
    lander.at = Date.now();
  } finally {
    lander.busy = false;
  }
}

function drawLander({ runs, prs, landed, building, specs }) {
  const v = LanderCore.landerView(prs, runs || [], { specs });
  const recent = landed.filter((p) => p.headRefName.startsWith("factory/") || (specs && p.headRefName.startsWith("spec/")))
    .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt)).slice(0, 5);
  const lastText = v.last ? `${v.last.conclusion} ${age(v.last.updated_at)} ago` : "none yet";
  put("lander-tiles", runs === null ? "" : [
    tile(v.active ? "Landing" : "Idle", v.active ? html`run started ${age(v.active.run_started_at || v.active.created_at)} ago` : `last run: ${lastText}`),
    tile(String(v.queue.length + (v.landing ? 1 : 0)), "ready for the lander"),
    tile(String(v.waiting.length), "waiting for checks or review"),
    tile(String(v.blocked.length), "blocked"),
  ]);

  const kindOf = (p) => (p.headRefName.startsWith("spec/") ? "spec" : "build");
  const usOf = (p) => {
    const issue = state.byNumber.get(issueOf(p.number)) || state.byNumber.get(Number(p.headRefName.split("/")[1]));
    return issue ? html`<a href="${issue.html_url}" target="_blank" rel="noopener">#${issue.number}</a> ${issue.title}` : (p.title || "");
  };
  const table = (rows, first) => html`<div class="table-wrap"><table>
    <thead><tr><th>${first}</th><th>PR</th><th>User story</th><th>Why</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
  const row = (cell, p, why) => html`<tr><td>${cell}</td><td>${prLink(kindOf(p), p.link)}</td><td class="wrap">${usOf(p)}</td><td class="wrap muted">${why}</td></tr>`;

  const live = getToken() ? `Refreshes every ${LANDER_MS / 1000} s while this section is on screen` : "Add a token to refresh this section every 10 s";
  const parts = [html`<p class="muted small">${specs ? "Spec PRs land too once the architect review passes (land.specs). " : ""}${live}. Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</p>`];
  if (runs === null) parts.push(html`<p class="muted">Auto-land is not set up here: turn on <code>features.auto_land</code> and add <code>.github/workflows/factory-land.yml</code> (<code>init --feature auto_land</code>). Below is what it would see.</p>`);
  parts.push(html`<h3>In the lander</h3>`);
  parts.push(v.landing
    ? table([row(html`<span class="st-in_progress">landing</span>`, v.landing, html`${v.landing.why} · <a href="${v.active.html_url}" target="_blank" rel="noopener">run</a>`)], "Now")
    : html`<p class="muted">${v.active ? html`A <a href="${v.active.html_url}" target="_blank" rel="noopener">land run</a> is in progress with nothing ready: it ends without merging.` : "Nothing is landing now."}</p>`);
  parts.push(html`<h3>Queue (next into the lander, oldest first)</h3>`);
  parts.push(v.queue.length ? table(v.queue.map((p, i) => row(String(i + 1), p, p.why)), "#") : html`<p class="muted">No PR is ready.</p>`);
  parts.push(html`<h3>Waiting for checks or a review</h3>`);
  parts.push(v.waiting.length ? table(v.waiting.map((p) => row(html`<span class="st-queued">waiting</span>`, p, p.known ? p.why : "check states need a token")), "State") : html`<p class="muted">None.</p>`);
  parts.push(html`<h3>Blocked (a person or a fix is needed)</h3>`);
  parts.push(v.blocked.length ? table(v.blocked.map((p) => row(html`<span class="st-failure">blocked</span>`, p, p.why)), "State") : html`<p class="muted">None.</p>`);
  parts.push(html`<h3>In build (they join the queue when their PR opens)</h3>`);
  parts.push(building.length ? html`<ul class="plain">${building.map((i) => html`<li><a href="${i.html_url}" target="_blank" rel="noopener">#${i.number}</a> ${i.title}</li>`)}</ul>` : html`<p class="muted">None.</p>`);
  parts.push(html`<h3>Recently landed</h3>`);
  parts.push(recent.length ? html`<ul class="plain">${recent.map((p) => html`<li>${prLink(kindOf(p), p.link)} ${usOf(p)} <span class="muted">${age(p.mergedAt)} ago</span></li>`)}</ul>` : html`<p class="muted">None yet.</p>`);
  put("lander-body", parts);
}

// Live refresh: only with a token, while the section is on screen and the tab is visible.
function landerTick() {
  if (!lander.visible || document.hidden || !getToken() || !state.repo || state.repo !== project.repo) return;
  if (Date.now() - lander.at < LANDER_MS - 500) return;
  renderLander().catch(() => {});
}
new IntersectionObserver((entries) => {
  lander.visible = entries.some((e) => e.isIntersecting);
  landerTick();
}).observe(document.getElementById("lander"));
setInterval(landerTick, LANDER_MS);
document.addEventListener("visibilitychange", landerTick);

// ---------- runs ----------

function runMs(run) {
  const start = Date.parse(run.run_started_at || run.created_at);
  const end = run.status === "completed" ? Date.parse(run.updated_at) : Date.now();
  return Math.max(0, end - start);
}

function renderRuns() {
  const today = startOfToday();
  const week = startOfWeek();
  const agentRuns = state.runs.filter((r) => P.runIn(r, project.sets.agent));
  const sum = (from) => agentRuns.filter((r) => Date.parse(r.run_started_at) >= from).reduce((s, r) => s + runMs(r), 0);
  const running = state.runs.filter((r) => r.status !== "completed").length;
  put("agent-time", [
    tile(duration(sum(today)), "agent time today"),
    tile(duration(sum(week)), "agent time this week"),
    tile(String(running), "runs in progress"),
  ]);

  const costByRun = new Map();
  for (const m of state.metrics) costByRun.set(m.run_id, (costByRun.get(m.run_id) || 0) + (m.cost_usd || 0));
  const canAct = !!getToken();
  const { items, pager } = pageOf("runs", state.runs);
  put("runs-body", html`<table>
    <thead><tr><th>Workflow</th><th>Branch</th><th>Event</th><th>Result</th><th>Started</th><th class="num">Duration</th><th class="num">Cost</th><th></th></tr></thead>
    <tbody>${items.map((r) => {
      const st = r.status === "completed" ? r.conclusion : r.status;
      const failed = ["failure", "cancelled", "timed_out"].includes(r.conclusion);
      return html`<tr>
        <td><a href="${r.html_url}" target="_blank" rel="noopener">${r.name}</a></td>
        <td>${r.head_branch}</td>
        <td class="muted">${r.event}</td>
        <td class="st-${st}">${st}</td>
        <td title="${r.run_started_at}">${age(r.run_started_at)} ago</td>
        <td class="num">${duration(runMs(r))}</td>
        <td class="num">${costByRun.has(r.id) ? money(costByRun.get(r.id)) : ""}</td>
        <td>${failed && canAct ? html`<button class="small" data-act="rerun" data-run="${r.id}" data-name="${r.name}">Re-run failed</button>` : ""}</td>
      </tr>`;
    })}</tbody></table>${pager}`);
}

const PAGE_SIZE = 20;
const pages = { specs: 0, runs: 0, cost: 0, health: 0 };

// Returns the current page of a list (newest first) and the pager controls for it.
function pageOf(key, list) {
  const count = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  pages[key] = Math.min(pages[key], count - 1);
  const start = pages[key] * PAGE_SIZE;
  const end = Math.min(list.length, start + PAGE_SIZE);
  const pager = list.length > PAGE_SIZE ? html`<div class="pager">
    <span class="muted">${start + 1}–${end} of ${list.length}</span>
    <button type="button" class="small" data-act="page" data-key="${key}" data-to="${pages[key] - 1}"${pages[key] === 0 ? html` disabled` : ""}>Previous</button>
    <span>Page ${pages[key] + 1} of ${count}</span>
    <button type="button" class="small" data-act="page" data-key="${key}" data-to="${pages[key] + 1}"${pages[key] >= count - 1 ? html` disabled` : ""}>Next</button>
  </div>` : "";
  return { items: list.slice(start, end), pager };
}

function tile(value, label) {
  return html`<div class="tile"><div class="v">${value}</div><div class="l">${label}</div></div>`;
}

// ---------- per-issue model (cost, health, timeline) ----------

// The steps of one issue in workflow order. Agent steps come from metrics comments and runs; wait steps from PR times.
const STEPS = [
  { key: "spec", label: "Spec writer", phase: "spec", kind: "agent" },
  { key: "spec-review", label: "AI review", phase: "spec", kind: "review" },
  { key: "spec-fix", label: "Fixes", phase: "spec", kind: "fix" },
  { key: "spec-gate", label: "Spec gate", phase: "spec", kind: "wait" },
  { key: "queue", label: "Queue", phase: "build", kind: "wait" },
  { key: "tests", label: "Test writer", phase: "build", kind: "agent" },
  { key: "dev", label: "Developer", phase: "build", kind: "agent" },
  { key: "verify", label: "Verifier", phase: "build", kind: "agent" },
  { key: "build-review", label: "AI review", phase: "build", kind: "review" },
  { key: "build-fix", label: "Debug, fixes", phase: "build", kind: "fix" },
  { key: "lead", label: "Lead (desktop)", phase: "build", kind: "agent" },
  { key: "build-gate", label: "Build gate", phase: "build", kind: "wait" },
];
const AGENT_STEPS = STEPS.filter((s) => s.kind !== "wait");
// Reviewers (reviewer, spec-reviewer, quality-reviewer) and fix rounds (fixer, debugger) are placed by their target.
// `lead` is a local build's lead session (planning, gating, merging), posted by `ai-factory usage`.
const AGENT_STEP = { "spec-writer": "spec", architect: "spec-review", "test-writer": "tests", developer: "dev", verifier: "verify", lead: "lead" };
const stepLabel = (key) => {
  const s = STEPS.find((x) => x.key === key);
  return s.kind === "wait" ? s.label : `${s.label} (${s.phase})`;
};

function short(ms) {
  if (ms === null || ms === undefined) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
const sumOf = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);

// Claude Gate comments, written by the interactive Claude session that takes the gates (ADR 0013).
function parseGates(comments) {
  return comments
    .filter((c) => TRUSTED_AUTHORS.includes(c.author_association) && /^Gate \(Claude\)/.test(c.body || ""))
    .map((c) => {
      const first = c.body.split("\n")[0];
      return { target: Number(c.issue_url.split("/").pop()), at: Date.parse(c.created_at), url: c.html_url, approved: /approved/i.test(first) && !/changes needed/i.test(first), round: /changes needed|fix first/i.test(first), text: first.slice(0, 200) };
    });
}

// Finds the issue a run without metrics belongs to: "#n" in the run name, else a PR or issue with the run's title.
function runTarget(run) {
  const title = run.display_title || "";
  const pr = state.pulls.find((p) => p.title === title);
  if (pr) return pr.number;
  const issue = state.issues.find((i) => i.title === title);
  if (issue) return issue.number;
  const m = /#(\d+)\)?$/.exec(title);
  return m ? Number(m[1]) : null;
}

function buildIssueModels() {
  const models = new Map();
  const model = (n) => {
    if (!models.has(n)) models.set(n, { n, acts: [], gates: [], prs: state.linked.get(n) || {} });
    return models.get(n);
  };
  const isBuildPr = (n, target) => (state.linked.get(n) || {}).factory?.number === target;
  const afterSpec = (n, t) => {
    const merged = (state.linked.get(n) || {}).spec?.merged_at;
    return !!merged && t > Date.parse(merged);
  };
  const measured = new Set();
  const failedRuns = new Set(state.history.filter((r) => ["failure", "timed_out", "cancelled"].includes(r.conclusion)).map((r) => r.id));

  for (const m of state.metrics) {
    const n = issueOf(m.target);
    const end = Date.parse(m.at);
    const onBuild = isBuildPr(n, m.target) || (m.target === n && afterSpec(n, end));
    const step = AGENT_STEP[m.agent] || (/reviewer$/.test(m.agent) ? (isBuildPr(n, m.target) ? "build-review" : "spec-review")
      : m.agent === "debugger" || onBuild ? "build-fix" : "spec-fix");
    measured.add(`${m.run_id}:${m.agent === "fixer" ? "fix" : "factory"}`);
    model(n).acts.push({ step, start: end - (m.duration_ms || 0), end, cost: m.cost_usd || 0, turns: m.turns || 0, run: m.run_id, attempt: m.run_attempt || 1, ok: !m.is_error && !failedRuns.has(m.run_id), url: m.url, agent: m.agent, local: m.provider === "claude-local" });
  }

  // Runs that posted no metrics: @claude fix rounds (before they were measured) and factory runs that failed early.
  const liveRuns = new Map(live.runs.map((r) => [r.id, r]));
  for (const run of state.history) {
    const fix = run.path.endsWith("claude.yml");
    if (measured.has(`${run.id}:${fix ? "fix" : "factory"}`) || liveRuns.has(run.id)) continue;
    const target = runTarget(run);
    if (!target) continue;
    const n = issueOf(target);
    if (!state.byNumber.has(n)) continue;
    const start = Date.parse(run.run_started_at || run.created_at);
    const end = run.status === "completed" ? Date.parse(run.updated_at) : Date.now();
    let step = run.path.endsWith("factory-spec.yml") ? "spec" : "tests";
    if (fix) {
      const specMerged = model(n).prs.spec?.merged_at;
      step = isBuildPr(n, target) || (target === n && specMerged && start > Date.parse(specMerged)) ? "build-fix" : "spec-fix";
    }
    model(n).acts.push({ step, start, end, cost: null, turns: null, run: run.id, attempt: run.run_attempt || 1, ok: run.conclusion === "success" || run.status !== "completed", url: run.html_url, agent: fix ? "@claude" : run.name, unmeasured: true });
  }

  // The agent step running right now in the open issue's runs (live refresh); its metrics comment comes when it ends.
  for (const r of live.runs) {
    if (live.n === null || !r.agentStep || r.status !== "in_progress") continue;
    if (state.metrics.some((m) => m.run_id === r.id && m.agent === r.agentKey && Date.parse(m.at) >= r.stepStart)) continue;
    model(live.n).acts.push({ step: r.agentStep, start: r.stepStart, end: Date.now(), cost: null, turns: null, run: r.id, attempt: r.attempt, ok: true, url: r.url, agent: r.agentName, live: true });
  }

  for (const g of state.gates) {
    const n = issueOf(g.target);
    model(n).gates.push({ ...g, phase: isBuildPr(n, g.target) ? "build" : model(n).prs.spec?.merged_at && g.at > Date.parse(model(n).prs.spec.merged_at) ? "build" : "spec" });
  }

  for (const m of models.values()) deriveIssue(m);
  const issueNumbers = new Set(state.issues.map((i) => i.number));
  return [...models.values()].filter((m) => issueNumbers.has(m.n)).sort((a, b) => b.n - a.n);
}

// Waits: gate = from the last agent activity of a phase to the PR merge; queue = spec merged to first build activity.
function deriveIssue(m) {
  const now = Date.now();
  const t = (iso) => (iso ? Date.parse(iso) : null);
  const { spec, factory } = m.prs;
  m.acts.sort((a, b) => a.start - b.start);
  const inPhase = (phase) => m.acts.filter((a) => STEPS.find((s) => s.key === a.step).phase === phase);
  const lastEnd = (acts, until) => Math.max(0, ...acts.filter((a) => !until || a.end <= until).map((a) => a.end));

  m.waits = {};
  const specMerged = t(spec?.merged_at);
  const buildActs = inPhase("build");
  if (spec) {
    const from = Math.max(t(spec.created_at), lastEnd(inPhase("spec"), specMerged));
    m.waits["spec-gate"] = { start: t(spec.created_at), from, end: specMerged || (spec.state === "open" ? now : t(spec.closed_at)), open: !specMerged };
  }
  if (specMerged) {
    const firstBuild = buildActs.length ? buildActs[0].start : t(factory?.created_at);
    m.waits.queue = { start: specMerged, from: specMerged, end: firstBuild || now, open: !firstBuild };
  }
  if (factory) {
    const merged = t(factory.merged_at);
    const from = Math.max(t(factory.created_at), lastEnd(buildActs, merged));
    m.waits["build-gate"] = { start: t(factory.created_at), from, end: merged || (factory.state === "open" ? now : t(factory.closed_at)), open: !merged };
  }

  m.stepMs = {};
  m.stepCost = {};
  m.stepCount = {};
  for (const s of STEPS) {
    const acts = m.acts.filter((a) => a.step === s.key);
    m.stepCount[s.key] = acts.length;
    m.stepMs[s.key] = s.kind === "wait" ? (m.waits[s.key] ? m.waits[s.key].end - m.waits[s.key].from : null) : acts.length ? sumOf(acts, (a) => a.end - a.start) : null;
    m.stepCost[s.key] = acts.some((a) => a.cost !== null) ? sumOf(acts, (a) => a.cost) : null;
  }
  m.claudeMs = sumOf(m.acts, (a) => a.end - a.start);
  m.cost = sumOf(m.acts, (a) => a.cost);
  m.rework = LiveCore.reworkCost(m.acts);
  m.unmeasured = m.acts.filter((a) => a.unmeasured).length;
  m.start = Math.min(...m.acts.map((a) => a.start), spec ? t(spec.created_at) : Infinity);
  const end = LiveCore.issueEnd(state.issues.find((i) => i.number === m.n), factory);
  m.done = end !== null;
  m.end = m.done ? end : now;
  m.e2e = Number.isFinite(m.start) ? m.end - m.start : null;
  m.waitMs = sumOf(Object.values(m.waits), (w) => w.end - w.from);

  // Attempts at a phase: an Actions run holds all its steps; on the laptop each sub-agent is its own run, so a
  // test writer plus a developer is one attempt and a second developer is a retry.
  const runsOf = (steps) => {
    const acts = m.acts.filter((a) => steps.includes(a.step));
    const actions = new Set(acts.filter((a) => !a.local).map((a) => a.run)).size;
    const local = Math.max(0, ...steps.map((s) => acts.filter((a) => a.local && a.step === s).length));
    return actions + local;
  };
  const reruns = [...new Map(m.acts.map((a) => [a.run, a.attempt])).values()].reduce((s, x) => s + x - 1, 0);
  m.retry = {
    spec: Math.max(0, runsOf(["spec"]) - 1),
    build: Math.max(0, runsOf(["tests", "dev"]) - 1),
    specFix: m.stepCount["spec-fix"],
    buildFix: m.stepCount["build-fix"],
    reruns,
    // Failed `ai-factory gates` runs before the passing one on a laptop build's PR.
    localGates: (state.gatesRuns?.get((state.linked.get(m.n) || {}).factory?.number) || {}).failed || 0,
    specGateRounds: m.gates.filter((g) => g.phase === "spec" && g.round).length,
    buildGateRounds: m.gates.filter((g) => g.phase === "build" && g.round).length,
  };
  m.retries = m.retry.spec + m.retry.build + m.retry.specFix + m.retry.buildFix + m.retry.reruns + m.retry.localGates;
}

function issueButton(m) {
  const issue = state.byNumber.get(m.n);
  return html`<button type="button" class="link" data-act="issue" data-n="${m.n}" title="Show the timeline of #${m.n}">#${m.n}</button> ${issue ? issue.title : ""}`;
}

function phaseHeader(steps, extra) {
  const spec = steps.filter((s) => s.phase === "spec").length;
  const build = steps.length - spec;
  return html`<tr class="group"><th></th><th colspan="${spec}" class="phase spec">Spec</th><th colspan="${build}" class="phase build">Build</th><th colspan="${extra}"></th></tr>`;
}

// ---------- cost ----------

function renderCost() {
  const ms = state.metrics;
  const total = (list) => list.reduce((s, m) => s + (m.cost_usd || 0), 0);
  const since = (from) => ms.filter((m) => Date.parse(m.at) >= from);
  const done = state.models.filter((m) => m.done && m.cost);
  // Laptop builds run on a Claude subscription: their cost is an estimate at API prices, not a bill.
  const local = (list) => list.filter((m) => m.cost_source === "api-equivalent");
  const paid = (list) => list.filter((m) => m.cost_source !== "api-equivalent");
  put("cost-tiles", [
    tile(money(total(paid(since(startOfToday())))), "paid today (API)"),
    tile(money(total(paid(since(startOfWeek())))), "paid this week (API)"),
    tile(money(total(paid(ms))), "paid total (API)"),
    tile(`≈${money(total(local(since(startOfWeek()))))}`, "laptop this week (Claude subscription, at API prices)"),
    tile(`≈${money(total(local(ms)))}`, "laptop total (Claude subscription, at API prices)"),
    tile(done.length ? money(sumOf(done, (m) => m.cost) / done.length) : "—", "per issue done end to end"),
    tile(done.length ? `${Math.round((sumOf(done, (m) => m.rework) / sumOf(done, (m) => m.cost)) * 100)}%` : "—", "rework share (fix rounds, rebuilds)"),
    tile(deniedText(since(startOfWeek())), "denied tool calls per agent run, this week"),
  ]);
  const rows = state.models.filter((m) => m.acts.length);
  if (!rows.length) {
    put("cost-issues", html`<p class="muted">No metrics yet. They appear after the next factory run that includes the metrics step.</p>`);
    return;
  }
  const { items, pager } = pageOf("cost", rows);
  const stepTotal = (key) => sumOf(rows, (m) => m.stepCost[key]);
  put("cost-issues", html`<table class="steps">
    <thead>${phaseHeader(AGENT_STEPS, 2)}
      <tr><th>Issue</th>${AGENT_STEPS.map((s) => html`<th class="num ${s.phase}">${s.label}</th>`)}<th class="num" title="Fix rounds and repeated writer runs, included in the total">Rework</th><th class="num">Total</th></tr></thead>
    <tbody>${items.map((m) => html`<tr data-issue="${m.n}">
      <td class="wrap">${issueButton(m)}</td>
      ${AGENT_STEPS.map((s) => html`<td class="num ${s.phase}">${m.stepCost[s.key] === null ? (m.stepCount[s.key] ? html`<span class="muted" title="Ran before its cost was measured">n/a</span>` : "") : money(m.stepCost[s.key])}</td>`)}
      <td class="num">${m.rework ? money(m.rework) : ""}</td>
      <td class="num"><strong>${money(m.cost)}</strong></td>
    </tr>`)}</tbody>
    <tfoot><tr><td>Total, all ${rows.length} issues</td>
      ${AGENT_STEPS.map((s) => html`<td class="num ${s.phase}">${money(stepTotal(s.key))}</td>`)}
      <td class="num">${money(sumOf(rows, (m) => m.rework))}</td>
      <td class="num">${money(sumOf(rows, (m) => m.cost))}</td></tr></tfoot></table>${pager}`);
}

function deniedText(metrics) {
  const v = LiveCore.deniedPerRun(metrics);
  return v === null ? "—" : v.toFixed(1);
}

// ---------- factory health ----------

function median(xs) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
}

function renderHealth() {
  const rows = state.models.filter((m) => (m.acts.length || m.prs.spec) && LiveCore.isFactoryWork(state.issues.find((i) => i.number === m.n)));
  const done = rows.filter((m) => m.done);
  const mergedPrs = rows.flatMap((m) => [m.prs.spec, m.prs.factory]).filter((pr) => pr?.merged_at);
  const mergedReviews = mergedPrs.map((pr) => reviewAt(pr.number, pr.merged_at)).filter(Boolean);
  const claudeDone = sumOf(done, (m) => m.claudeMs);
  put("health-tiles", [
    tile(`${done.length}`, "issues done end to end"),
    tile(done.length ? short(median(done.map((m) => m.e2e))) : "—", "median end to end"),
    tile(done.length ? short(median(done.map((m) => m.claudeMs))) : "—", "median Claude agent time per issue"),
    tile(claudeDone ? `${Math.round((claudeDone / sumOf(done, (m) => m.e2e)) * 100)}%` : "—", "of end to end spent running agents"),
    tile(rows.length ? (sumOf(rows, (m) => m.retries) / rows.length).toFixed(1) : "—", "retries per issue (reruns, fix rounds)"),
    tile(`${mergedReviews.filter((r) => r.verdict === "changes-needed").length}/${mergedReviews.length}`, "PRs merged over an AI \"changes needed\""),
    tile(done.length ? `${(sumOf(done, (m) => m.retry.specGateRounds) / done.length).toFixed(1)} / ${(sumOf(done, (m) => m.retry.buildGateRounds) / done.length).toFixed(1)}` : "—", "gate fix rounds per issue (spec / build)"),
  ]);

  const cell = (m, s) => {
    const v = m.stepMs[s.key];
    if (v === null) return html`<td class="num ${s.phase}"></td>`;
    const count = m.stepCount[s.key];
    const open = s.kind === "wait" && m.waits[s.key]?.open;
    return html`<td class="num ${s.phase}${s.kind === "wait" ? " wait" : ""}" title="${open ? "still waiting" : ""}">${short(v)}${open ? "…" : ""}${count > 1 ? html` <span class="muted">×${count}</span>` : ""}</td>`;
  };
  const { items, pager } = pageOf("health", rows);
  const total = (f) => sumOf(rows, f);
  put("health-issues", rows.length ? html`<table class="steps">
    <thead>${phaseHeader(STEPS, 3)}
      <tr><th>Issue</th>${STEPS.map((s) => html`<th class="num ${s.phase}">${s.label}</th>`)}<th class="num">Claude time</th><th class="num">Retries</th><th class="num">End to end</th></tr></thead>
    <tbody>${items.map((m) => html`<tr data-issue="${m.n}">
      <td class="wrap">${issueButton(m)}</td>
      ${STEPS.map((s) => cell(m, s))}
      <td class="num">${short(m.claudeMs)}</td>
      <td class="num">${m.retries || ""}</td>
      <td class="num"><strong>${m.e2e === null ? "" : short(m.e2e)}</strong>${m.done ? "" : html` <span class="muted" title="Not done yet: time so far">running</span>`}</td>
    </tr>`)}</tbody>
    <tfoot><tr><td>Total, all ${rows.length} issues</td>
      ${STEPS.map((s) => html`<td class="num ${s.phase}">${total((m) => m.stepMs[s.key]) ? short(total((m) => m.stepMs[s.key])) : "—"}</td>`)}
      <td class="num">${short(total((m) => m.claudeMs))}</td>
      <td class="num">${total((m) => m.retries)}</td>
      <td class="num" title="Includes the time so far of issues not merged yet">${short(total((m) => m.e2e))}</td></tr></tfoot></table>${pager}` : html`<p class="muted">No issue has gone through the factory yet.</p>`);
}

// ---------- first pass per build model ----------

// With a token: 3 GraphQL calls for the last 60 merged PRs, 1 for their build issues, 1 for main; kept 10 minutes per repo.
const FIRST_PASS_PAGES = 3;
const FIRST_PASS_MS = 10 * 60000;
const firstPassCache = new Map();

async function firstPassData(repo) {
  const hit = firstPassCache.get(repo);
  if (hit && Date.now() - hit.at < FIRST_PASS_MS) return hit.data;
  const [owner, name] = repo.split("/");
  const query = async (q, variables) => {
    const res = await gh("/graphql", { method: "POST", body: { query: q, variables: { owner, name, ...variables } } });
    if (res.errors) throw new Error(res.errors.map((e) => e.message).join("; "));
    return res.data.repository;
  };
  const prs = [];
  let cursor = null;
  for (let page = 0; page < FIRST_PASS_PAGES; page++) {
    const r = await query(FirstPassCore.PR_QUERY, { first: 20, cursor });
    prs.push(...r.pullRequests.nodes);
    if (!r.pullRequests.pageInfo.hasNextPage) break;
    cursor = r.pullRequests.pageInfo.endCursor;
  }
  const numbers = [...new Set(prs.map(FirstPassCore.buildIssue).filter(Boolean))];
  const [issues, main] = await Promise.all([
    numbers.length ? query(FirstPassCore.issuesQuery(numbers), {}) : {},
    query(FirstPassCore.MAIN_QUERY, { cursor: null }).then((r) => r.defaultBranchRef?.target?.history?.nodes || []),
  ]);
  const data = prs.filter((p) => FirstPassCore.buildIssue(p))
    .map((p) => FirstPassCore.classify(p, issues[`i${FirstPassCore.buildIssue(p)}`]?.comments.nodes || [], main));
  firstPassCache.set(repo, { at: Date.now(), data });
  return data;
}

async function renderFirstPass() {
  const repo = project.repo;
  if (!getToken()) {
    put("first-pass", html`<p class="muted">Add a token to measure it (GitHub GraphQL needs one).</p>`);
    return;
  }
  const results = await firstPassData(repo);
  if (repo !== project.repo) return;
  const rows = FirstPassCore.rateByModel(results);
  put("first-pass", rows.length ? html`<table class="steps">
    <thead><tr><th>Build model</th><th class="num">Build PRs</th><th class="num">First pass</th><th class="num">Rate</th><th>Not first pass because</th></tr></thead>
    <tbody>${rows.map((g) => html`<tr>
      <td>${g.model}</td><td class="num">${g.prs}</td><td class="num">${g.firstPass}</td><td class="num"><strong>${Math.round(g.rate * 100)}%</strong></td>
      <td class="wrap">${Object.entries(g.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "—"}</td>
    </tr>`)}</tbody></table>` : html`<p class="muted">No merged factory build PR in the last 60 merged PRs.</p>`);
}

// ---------- waits from spec to merge ----------

// With a token: 3 GraphQL calls for the last 60 issues, 2 for 200 PRs, 1 for the Factory state edits, 1 REST call for
// the last 100 scheduler runs; kept 10 minutes per repo. Rules are in wait-core.js, shared with scripts/wait-times.mjs.
const WAIT_ISSUE_PAGES = 3;
const WAIT_PR_PAGES = 2;
const waitCache = new Map();

async function waitData(repo) {
  const hit = waitCache.get(repo);
  if (hit && Date.now() - hit.at < FIRST_PASS_MS) return hit.data;
  const [owner, name] = repo.split("/");
  const query = async (q, variables) => {
    const res = await gh("/graphql", { method: "POST", body: { query: q, variables: { owner, name, ...variables } } });
    if (res.errors) throw new Error(res.errors.map((e) => e.message).join("; "));
    return res.data.repository;
  };
  const paged = async (q, key, pages) => {
    const out = [];
    let cursor = null;
    for (let page = 0; page < pages; page++) {
      const conn = (await query(q, { cursor }))[key];
      out.push(...conn.nodes);
      if (!conn.pageInfo.hasNextPage) break;
      cursor = conn.pageInfo.endCursor;
    }
    return out;
  };
  const [issues, prs, stateRepo, runs] = await Promise.all([
    paged(WaitCore.ISSUES_QUERY, "issues", WAIT_ISSUE_PAGES),
    paged(WaitCore.PRS_QUERY, "pullRequests", WAIT_PR_PAGES),
    query(WaitCore.STATE_QUERY, {}),
    gh(`/repos/${repo}/actions/workflows/factory-scheduler.yml/runs?status=success&per_page=100`)
      .then((r) => r.workflow_runs.map((x) => ({ at: x.run_started_at }))).catch(() => []),
  ]);
  const data = WaitCore.breakdown({ issues, prs, stateIssue: stateRepo.issues.nodes[0] || null, runs });
  waitCache.set(repo, { at: Date.now(), data });
  return data;
}

async function renderWaits() {
  const repo = project.repo;
  if (!getToken()) {
    put("waits", html`<p class="muted">Add a token to measure it (GitHub GraphQL needs one).</p>`);
    return;
  }
  const b = await waitData(repo);
  if (repo !== project.repo) return;
  if (!b.rows.length) {
    put("waits", html`<p class="muted">No issue with a spec or build PR in the last 60 issues.</p>`);
    return;
  }
  const steps = WaitCore.STEPS.map((s) => {
    const xs = b.rows.map((r) => r.steps[s.key]).filter((x) => x !== null);
    return { ...s, n: xs.length, median: median(xs), total: b.totals[s.key] };
  });
  const queue = sumOf(Object.values(b.causes), (x) => x);
  const causes = Object.entries(b.causes).sort((a, c) => c[1] - a[1]);
  put("waits", html`<table class="steps">
    <thead><tr><th>Step</th><th class="num">Issues</th><th class="num">Median</th><th class="num">Total</th></tr></thead>
    <tbody>${steps.map((s) => html`<tr><td>${s.label}</td><td class="num">${s.n}</td><td class="num">${s.n ? short(s.median) : "—"}</td><td class="num">${short(s.total)}</td></tr>`)}</tbody></table>
    <table class="steps">
    <thead><tr><th>Queue cause</th><th class="num">Total</th><th class="num">Share</th><th class="num" title="Issues where this was the longest part of the queue">Longest for</th></tr></thead>
    <tbody>${causes.map(([cause, v]) => html`<tr><td>${cause}</td><td class="num">${short(v)}</td><td class="num">${queue ? Math.round((v / queue) * 100) : 0}%</td><td class="num">${b.rows.filter((r) => r.longest === cause).length}</td></tr>`)}</tbody></table>
    <p class="muted small">${b.covered.runs} scheduler runs, ${b.covered.withNotes} with their notes kept.</p>`);
}

// ---------- issue timeline ----------

function tickStep(spanMs) {
  const minutes = [1, 2, 5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 10080];
  const maxTicks = window.innerWidth < 720 ? 3 : 8;
  return (minutes.find((m) => spanMs / (m * 60000) <= maxTicks) || 10080) * 60000;
}

function gantt(m) {
  const t0 = m.start;
  const t1 = Math.max(m.end, ...m.acts.map((a) => a.end));
  const total = Math.max(60000, t1 - t0);
  const pct = (t) => ((t - t0) / total) * 100;
  const multiDay = new Date(t0).toDateString() !== new Date(t1).toDateString();
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...(multiDay ? { weekday: "short" } : {}) });
  const step = tickStep(total);
  const ticks = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);

  const bar = (start, end, cls, title, url) => {
    const style = `left:${pct(start).toFixed(2)}%;width:${Math.max(0.5, pct(end) - pct(start)).toFixed(2)}%`;
    return url
      ? html`<a class="bar ${cls}" style="${style}" title="${title}" href="${url}" target="_blank" rel="noopener"></a>`
      : html`<span class="bar ${cls}" style="${style}" title="${title}"></span>`;
  };
  const rows = STEPS.map((s) => {
    let marks = [];
    if (s.kind === "wait") {
      const w = m.waits[s.key];
      if (w) {
        marks.push(bar(w.start, w.end, "pr-open", `${s.label}: PR open ${short(w.end - w.start)}`));
        marks.push(bar(w.from, w.end, "wait", `${s.label}: waiting ${short(w.end - w.from)}${w.open ? " so far" : ""}`));
      }
      for (const g of m.gates.filter((x) => x.phase === s.phase && s.key !== "queue")) {
        marks.push(html`<a class="gate ${g.approved ? "ok" : "no"}" style="left:${pct(g.at).toFixed(2)}%" href="${g.url}" target="_blank" rel="noopener" title="${clock(g.at)} ${g.text}"></a>`);
      }
    } else {
      marks = m.acts.filter((a) => a.step === s.key).map((a) => bar(a.start, a.end, `${s.kind} ${s.phase}${a.ok ? "" : " failed"}${a.live ? " live" : ""}`,
        `${stepLabel(s.key)} · ${clock(a.start)} · ${short(a.end - a.start)}${a.cost !== null ? ` · ${money(a.cost)}` : ""}${a.turns ? ` · ${a.turns} turns` : ""}${a.attempt > 1 ? ` · attempt ${a.attempt}` : ""}${a.ok ? "" : " · failed"}`, a.url));
    }
    const ms = m.stepMs[s.key];
    return html`<div class="g-row${marks.length ? "" : " none"}">
      <div class="g-label"><span class="${s.phase}">${s.label}</span><span class="muted">${ms === null ? "" : short(ms)}</span></div>
      <div class="g-track">${marks}</div>
    </div>`;
  });
  return html`<div class="gantt">
    <div class="g-row g-axis"><div class="g-label"></div><div class="g-track">${ticks.map((t) => html`<span style="left:${pct(t).toFixed(2)}%">${clock(t)}</span>`)}</div></div>
    ${rows}
    <div class="g-row g-axis end"><div class="g-label"></div><div class="g-track"><span style="left:0">${clock(t0)} start</span><span class="right">${m.done ? "done" : "now"} ${clock(m.end)}</span></div></div>
  </div>
  <p class="legend small muted"><span class="bar agent spec"></span> agent <span class="bar review spec"></span> AI review <span class="bar fix spec"></span> fix round <span class="bar wait"></span> waiting on gate or queue <span class="bar pr-open"></span> PR open <span class="gate ok"></span> gate approved <span class="gate no"></span> gate: changes <span class="bar agent spec failed"></span> failed</p>`;
}

function issueDetail(n, { keepScroll = false } = {}) {
  const m = state.models.find((x) => x.n === n);
  const issue = state.byNumber.get(n);
  if (!m || !issue) return;
  const r = m.retry;
  const retryParts = [
    r.spec && `${r.spec} extra spec run${r.spec > 1 ? "s" : ""}`,
    r.specFix && `${r.specFix} spec fix round${r.specFix > 1 ? "s" : ""}`,
    r.build && `${r.build} extra build attempt${r.build > 1 ? "s" : ""}`,
    r.buildFix && `${r.buildFix} build fix round${r.buildFix > 1 ? "s" : ""}`,
    r.reruns && `${r.reruns} job re-run${r.reruns > 1 ? "s" : ""}`,
    r.localGates && `${r.localGates} failed gates run${r.localGates > 1 ? "s" : ""} on the laptop`,
  ].filter(Boolean);
  const gates = [r.specGateRounds && `${r.specGateRounds} spec gate round${r.specGateRounds > 1 ? "s" : ""} with changes`, r.buildGateRounds && `${r.buildGateRounds} build gate round${r.buildGateRounds > 1 ? "s" : ""} with changes`].filter(Boolean);
  $("issue-title").textContent = `#${n} ${issue.title}`;
  const dlg = $("issue-dialog");
  const scrollers = () => [dlg, dlg.querySelector(".dialog-body"), dlg.querySelector(".activities")];
  const scrolled = scrollers().map((el) => el?.scrollTop || 0);
  const when = (t) => new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  // One list of agent activities and gate decisions, newest first.
  const rows = [
    ...m.acts.map((a) => ({ at: a.start, row: html`<tr>
        <td>${stepLabel(a.step)}</td><td>${a.agent}</td>
        <td>${when(a.start)}</td>
        <td class="num">${short(a.end - a.start)}</td>
        <td class="num">${a.live ? "" : a.cost === null ? html`<span class="muted">n/a</span>` : money(a.cost)}</td>
        <td class="num">${a.turns ?? ""}</td>
        <td><a href="${a.url}" target="_blank" rel="noopener" class="${a.live ? "st-in_progress" : a.ok ? "st-success" : "st-failure"}">${a.live ? "running" : a.ok ? "ok" : "failed"}</a>${a.attempt > 1 ? html` <span class="muted">attempt ${a.attempt}</span>` : ""}</td>
      </tr>` })),
    ...m.gates.map((g) => ({ at: g.at, row: html`<tr><td>${g.phase === "spec" ? "Spec gate" : "Build gate"}</td><td>Claude</td>
        <td>${when(g.at)}</td><td></td><td></td><td></td>
        <td><a href="${g.url}" target="_blank" rel="noopener" class="${g.approved ? "st-success" : "st-open"}">${g.approved ? "approved" : "changes"}</a></td></tr>` })),
  ].sort((a, b) => b.at - a.at).map((x) => x.row);
  put("issue-body", html`
    <div id="issue-live" class="live-line" aria-live="polite"></div>
    <p class="small"><a href="${issue.html_url}" target="_blank" rel="noopener">Issue on GitHub</a>
      ${m.prs.spec ? html` · ${prLink("spec", m.prs.spec)}` : ""}${m.prs.factory ? html` · ${prLink("build", m.prs.factory)}` : ""}</p>
    <div class="tiles">
      ${tile(m.e2e === null ? "—" : short(m.e2e), m.done ? "end to end, first activity to done" : "so far, not done yet")}
      ${tile(short(m.claudeMs) || "0s", "Claude agent time")}
      ${tile(short(m.waitMs) || "0s", "waiting on gates and queue")}
      ${tile(String(m.retries), "retries")}
      ${tile(money(m.cost), m.unmeasured ? "cost (some runs not measured)" : "cost")}
    </div>
    ${gantt(m)}
    <p class="small">${retryParts.length ? `Retries: ${retryParts.join(", ")}.` : "No retries: every step passed on the first run."}${gates.length ? ` Claude gate: ${gates.join(", ")}.` : ""}</p>
    <div class="act-head"><h3>Activities <span class="muted small">newest first</span></h3>
      <details class="small muted"><summary>How times are measured</summary>Agent times are the Claude Code run time from each step's metrics comment. Runs without one (older @claude fix rounds, factory runs that failed early) use the GitHub run time and have no cost. Waits run from the last agent activity of a phase to the merge.</details></div>
    <div class="table-wrap activities"><table>
      <thead><tr><th>Step</th><th>Agent</th><th>Started</th><th class="num">Time</th><th class="num">Cost</th><th class="num">Turns</th><th>Result</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`);
  if (!dlg.open) dlg.showModal();
  if (keepScroll) scrollers().forEach((el, i) => { if (el) el.scrollTop = scrolled[i]; });
  startLive(n);
  renderLiveLine();
}

// ---------- factory workflow ----------

const KINDS = {
  human: "Owner",
  auto: "Automation",
  agent: "AI agent",
  eval: "Eval (deterministic)",
  check: "Quality gate",
  gate: "Decision gate",
};

// The factory as documented in docs/factory.md (ADR 0013, ADR 0017). `labels` link live issues to a node.
const FLOW = [
  { phase: "Plan", nodes: [
    { id: "issue", kind: "human", title: "Write the issue", who: "Owner",
      what: "One user-visible outcome, acceptance criteria as bullets, an area label and a `Depends on:` line. Label `autopilot` to let the scheduler run it, or `needs-spec` to start now.",
      labels: ["autopilot"] },
    { id: "scheduler", kind: "auto", title: "Scheduler", who: "Factory 6, every 30 min and on merges",
      what: "Picks `autopilot` issues in dependency order. Starts a spec when its dependencies are specified and a build when they are merged and no other build touches the same files.",
      pass: "At most 3 agent jobs in parallel (FACTORY_MAX_PARALLEL)." },
    { id: "router", kind: "auto", title: "Router", who: "Factory 0",
      what: "Turns labels into runs: `needs-spec` starts the spec writer, `build-now` starts a build.",
      fail: "Refuses `build-now` on an issue without an approved spec: removes the label and comments.",
      labels: ["needs-spec"] },
  ] },
  { phase: "Spec", nodes: [
    { id: "spec-writer", kind: "agent", title: "Spec writer", who: "spec-writer agent (Opus)",
      what: "Reads the current behaviour in `openspec/specs/` and writes an OpenSpec change: proposal, design, tasks and spec deltas with GIVEN/WHEN/THEN scenarios.",
      labels: ["spec-in-progress"] },
    { id: "spec-eval", kind: "eval", title: "Spec eval", who: "factory-eval.mjs spec",
      what: "Checks the change before anyone reads it.",
      pass: "All files exist, every requirement has scenarios, every scenario has WHEN and THEN, tasks.md names a test file, `openspec validate --strict` passes.",
      fail: "Adds `needs-human`; the result is in the PR's evidence table." },
    { id: "spec-review", kind: "agent", title: "AI review, stage 1", who: "spec-reviewer agent (Factory 4)",
      what: "Reviews the spec against the issue, the ADRs and the learnings.",
      pass: "Verdict \"looks good\": green `factory/review` status.",
      fail: "\"Changes needed\": red status and `review-changes-needed` label." },
    { id: "architect", kind: "agent", title: "Architect review", who: "architect agent (Opus, risky specs only, ADR 0022)",
      what: "Runs when the risk tier is high (migration or new data, new or sensitive capability, 3+ capabilities, new dependency, new ADR, privacy/security label). Reviews the design against the architecture, ADRs, open changes and existing code.",
      pass: "\"Architect verdict: looks good\" comment.",
      fail: "\"Changes needed\": `architect-changes-needed` label; the spec gate has it fixed before merging.",
      labels: ["risk-high"] },
    { id: "gate1", kind: "gate", title: "Gate 1: approve spec", who: "Claude, on the owner's behalf (ADR 0013)",
      what: "Critical review: issue fit, testable scenarios, failure paths, privacy, security, dependencies.",
      pass: "No high or medium findings: Claude merges the spec PR, Factory 2 labels the issue `ready`.",
      fail: "Asks for fixes with `@claude`, then the review runs again.",
      loop: "max 3 fix rounds, then escalates to the owner",
      labels: ["spec-review", "ready"] },
  ] },
  { phase: "Build", nodes: [
    { id: "test-writer", kind: "agent", title: "Test writer", who: "test-writer agent",
      what: "Writes the tests from the scenarios before any code: visible tests named after each scenario, plus hidden acceptance tests in `acceptance/<change>/`.",
      labels: ["in-progress"] },
    { id: "evals-first", kind: "eval", title: "Tests fail first", who: "Workflow",
      what: "Proves the tests test something, and hides the acceptance tests from the developer.",
      pass: "Visible and hidden tests run and fail (not a syntax error), every scenario has a test with its title, hidden tests are removed from the tree." },
    { id: "developer", kind: "agent", title: "Developer", who: "developer agent",
      what: "Implements until the tests pass. It cannot edit tests, applied migrations, architecture docs or `.env`. Lint is auto-fixed afterwards." },
    { id: "gates", kind: "check", title: "Build gates", who: "Workflow",
      what: "Deterministic gates on the developer's work.",
      pass: "Tests not weakened (diff check), `npm run check` and `npm run build` pass, the test writer's tests pass.",
      fail: "Starts the debugger." },
    { id: "debugger", kind: "agent", title: "Debugger", who: "debugger agent, only when a gate fails",
      what: "Finds the root cause first, then fixes the code, or a test that is wrong by the spec (label `test-arbitrated`). The gates run again afterwards.",
      loop: "once per build, at most 3 fix attempts inside it" },
    { id: "hidden", kind: "eval", title: "Hidden acceptance tests", who: "Workflow",
      what: "Restores the tests the developer never saw and runs them.",
      pass: "All hidden acceptance tests pass.",
      fail: "Adds `needs-human`." },
    { id: "verifier", kind: "agent", title: "Verifier", who: "verifier agent",
      what: "Checks the build against the OpenSpec change for completeness, correctness and coherence and writes VERIFY.md.",
      pass: "`VERIFY: PASS`: the change is archived into `openspec/specs/`.",
      fail: "Adds `needs-human`." },
    { id: "pr", kind: "auto", title: "PR with evidence", who: "open-factory-pr.sh",
      what: "Opens `factory/<n>` with an evidence table: model, wall time and the result of every eval and gate.",
      fail: "Any failed eval or gate adds `needs-human`.",
      labels: ["needs-human"] },
  ] },
  { phase: "Review", nodes: [
    { id: "ci", kind: "check", title: "CI", who: "GitHub Actions",
      what: "Typecheck, lint, unit tests, build, gitleaks, migration checks and CodeQL on the PR.",
      pass: "All checks green; branch protection blocks the merge otherwise." },
    { id: "review1", kind: "agent", title: "AI review, stage 1", who: "spec-reviewer agent",
      what: "Does the PR do exactly what the spec says? Scenario to test to code.",
      pass: "No high or medium findings: stage 2 runs.",
      fail: "Red `factory/review` status, `review-changes-needed`." },
    { id: "review2", kind: "agent", title: "AI review, stage 2", who: "quality-reviewer agent",
      what: "Correctness bugs, simplicity and maintainability. Comments only, never approves." },
    { id: "gate2", kind: "gate", title: "Gate 2: approve build", who: "Claude, on the owner's behalf (ADR 0013)",
      what: "Reads the evidence, CI, the Vercel preview and the diff against spec and issue, and runs it where possible.",
      pass: "No high or medium findings: Claude merges and the issue closes.",
      fail: "Fix with `@claude`, or change the spec and rebuild.",
      loop: "max 2 build attempts. Always escalates privacy or security ADRs, destructive migrations, new services or secrets, and items over about $10",
      labels: ["in-review"] },
  ] },
  { phase: "Run", nodes: [
    { id: "docs", kind: "agent", title: "Docs update", who: "docs-writer agent (Factory 7, nightly)",
      what: "Applies the \"Docs to update\" notes of merged changes to `docs/` in a docs PR." },
    { id: "steward", kind: "agent", title: "Architecture check", who: "architecture-steward agent (Factory 9, weekly)",
      what: "Looks at the whole system once a week: drift from the architecture and ADRs, cross-feature gaps, duplication, hot spots. Posts one `architecture` issue with at most 5 findings.",
      labels: ["architecture"] },
    { id: "watchdog", kind: "auto", title: "Watchdog", who: "Factory 5, every 30 min",
      what: "Restarts stalled agent runs and unblocks factory and spec PRs that conflict with main.",
      loop: "max 2 restarts, then `needs-human`" },
    { id: "learn", kind: "human", title: "Learn loop", who: "Owner and Claude",
      what: "When a gate catches something an earlier step should have caught, it goes into factory-learnings.md and becomes a rule in the agent's file." },
  ] },
];
// The workflow files a step needs (any of them). Steps without files are human or always-on steps.
const BUILD_FILES = ["factory-build.yml"];
const REVIEW_FILES = ["factory-review.yml"];
const STEP_FILES = {
  scheduler: ["factory-scheduler.yml"], router: ["factory-router.yml"],
  "spec-writer": ["factory-spec.yml"], "spec-eval": ["factory-spec.yml"], "spec-review": REVIEW_FILES, architect: ["factory-architect.yml", ...REVIEW_FILES],
  "test-writer": BUILD_FILES, "evals-first": BUILD_FILES, developer: BUILD_FILES, gates: BUILD_FILES, debugger: BUILD_FILES, hidden: BUILD_FILES, verifier: BUILD_FILES, pr: BUILD_FILES,
  ci: ["ci.yml"], review1: REVIEW_FILES, review2: REVIEW_FILES,
  docs: ["factory-docs.yml"], steward: ["factory-architecture.yml"], watchdog: ["factory-watchdog.yml"],
};
const ALWAYS_STEPS = ["issue", "learn"];
const FLOW_ALL = FLOW.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, needs: STEP_FILES[n.id], always: ALWAYS_STEPS.includes(n.id) })) }));
const flowView = { selected: "gate1", kind: "" };

// The phases and steps of the selected project, from the workflow files it has.
function projectFlow() {
  const flow = P.filterFlow(FLOW_ALL, project.sets.files);
  return { flow, nodes: flow.flatMap((p, pi) => p.nodes.map((n) => ({ ...n, phase: p.phase, phaseIndex: pi }))) };
}

function flowIssues(node) {
  return state.issues.filter((i) => i.state === "open" && (node.labels || []).some((l) => i.labels.some((x) => x.name === l)));
}

function renderWorkflow() {
  if (!project.setsReady) {
    put("workflow-filter", "");
    put("workflow-flow", html`<p class="muted">Loading the workflows of ${project.repo}…</p>`);
    put("workflow-detail", "");
    return;
  }
  const { flow: FLOW, nodes: FLOW_NODES } = projectFlow();
  if (!FLOW_NODES.some((n) => n.needs)) {
    put("workflow-filter", "");
    put("workflow-flow", html`<p class="muted">${project.repo} has none of the factory workflows (factory-spec.yml, factory-build.yml, factory-review.yml…).</p>`);
    put("workflow-detail", "");
    return;
  }
  const node = FLOW_NODES.find((n) => n.id === flowView.selected) || FLOW_NODES[0];
  const at = FLOW_NODES.indexOf(node);
  const route = FLOW_NODES.filter((n) => !flowView.kind || n.kind === flowView.kind || n === node);
  const prev = route[route.indexOf(node) - 1];
  const next = route[route.indexOf(node) + 1];
  put("workflow-filter", [
    html`<button type="button" class="chip-btn${flowView.kind ? "" : " on"}" data-act="flow-kind" data-kind="">All steps</button>`,
    Object.entries(KINDS).map(([k, label]) => html`<button type="button" class="chip-btn k-${k}${flowView.kind === k ? " on" : ""}" data-act="flow-kind" data-kind="${k}"><i></i>${label}</button>`),
  ]);
  $("workflow-flow").style.setProperty("--cols", FLOW.length);
  put("workflow-flow", FLOW.map((p, pi) => html`<div class="phase-col">
    <div class="phase-head"><span class="phase-n">${pi + 1}</span><span>${p.phase}</span></div>
    <div class="phase-file muted">${p.files.join(", ") || "no workflow"}</div>
    <ol class="steps-list">${p.nodes.map((n) => {
      const live = flowIssues(n);
      const dim = flowView.kind && flowView.kind !== n.kind;
      return html`<li><button type="button" class="node k-${n.kind}${n.id === node.id ? " on" : ""}${dim ? " dim" : ""}" data-act="flow" data-id="${n.id}" aria-pressed="${n.id === node.id}">
        <i></i><span class="node-title">${n.title}</span>
        ${n.loop ? html`<span class="node-loop" title="${n.loop}">↺</span>` : ""}
        ${live.length ? html`<span class="node-count" title="${live.length} open issue(s) here now">${live.length}</span>` : ""}
      </button></li>`;
    })}</ol>
  </div>`));

  const live = flowIssues(node);
  const md = (t) => new Raw(esc(t).replace(/`([^`]+)`/g, "<code>$1</code>"));
  put("workflow-detail", html`
    <div class="detail-head">
      <span class="kind-pill k-${node.kind}"><i></i>${KINDS[node.kind]}</span>
      <span class="muted small">Step ${at + 1} of ${FLOW_NODES.length} · ${node.phase}</span>
      <span class="spacer"></span>
      <button type="button" class="small" data-act="flow" data-id="${prev?.id || ""}"${prev ? "" : html` disabled`}>Previous</button>
      <button type="button" class="small primary" data-act="flow" data-id="${next?.id || ""}"${next ? "" : html` disabled`}>${flowView.kind ? `Next ${KINDS[flowView.kind].toLowerCase()}` : "Next step"}</button>
    </div>
    <h3 class="detail-title">${node.title}</h3>
    <p class="muted small">${node.who}</p>
    <p>${md(node.what)}</p>
    <dl class="detail-grid">
      ${node.pass ? html`<dt class="ok">Passes when</dt><dd>${md(node.pass)}</dd>` : ""}
      ${node.fail ? html`<dt class="no">Otherwise</dt><dd>${md(node.fail)}</dd>` : ""}
      ${node.loop ? html`<dt class="loop">Retry loop</dt><dd>${md(node.loop)}</dd>` : ""}
      ${node.labels ? html`<dt>Labels</dt><dd>${node.labels.map((l) => html`<code>${l}</code> `)}</dd>` : ""}
      ${node.labels ? html`<dt>Here now</dt><dd>${live.length ? live.map((i) => html`<a href="${i.html_url}" target="_blank" rel="noopener">#${i.number}</a> ${i.title}<br>`) : html`<span class="muted">No open issue.</span>`}</dd>` : ""}
    </dl>`);
}

function selectFlow(id, kind) {
  if (id) flowView.selected = id;
  if (kind !== undefined) {
    flowView.kind = kind;
    const { nodes: FLOW_NODES } = projectFlow();
    const first = kind && FLOW_NODES.find((n) => n.kind === kind);
    if (first && FLOW_NODES.find((n) => n.id === flowView.selected)?.kind !== kind) flowView.selected = first.id;
  }
  renderWorkflow();
  if (id && window.innerWidth < 720) $("workflow-detail").scrollIntoView({ behavior: "smooth", block: "start" });
}

function turnPage(key, to) {
  pages[key] = Math.max(0, to);
  const render = { specs: renderSpecs, runs: renderRuns, cost: renderCost, health: renderHealth }[key];
  Promise.resolve(render()).catch((e) => showBanner(`Could not load: ${e.message}`));
}

// ---------- live issue refresh ----------

// While an issue's timeline is open, only that issue is re-read: the issue, its PRs, their comments (metrics,
// reviews, gates) and running factory runs with their current step. Timing rules are in live-core.js.
// Workflow step name → [timeline step, agent name in the metrics comment].
const LIVE_STEP = {
  "Spec writer agent": ["spec", "spec-writer"],
  "Test writer agent": ["tests", "test-writer"],
  "Developer agent": ["dev", "developer"],
  "Debugger agent": ["build-fix", "debugger"],
  "Verifier agent": ["verify", "verifier"],
  "Architect agent": ["review", "architect"],
  "Stage 1: spec compliance": ["review", "spec-reviewer"],
  "Stage 2: code quality": ["review", "quality-reviewer"],
};
const live = { n: null, timer: null, busy: false, at: 0, error: "", runs: [], ended: false };

// The issue a run works on: spec/<n> or factory/<n> branch, "#n" in the run name, or a PR or issue title.
function runIssue(run) {
  const m = /^(?:spec|factory)\/(\d+)$/.exec(run.head_branch || "");
  if (m) return Number(m[1]);
  const target = runTarget(run);
  return target ? issueOf(target) : null;
}

function upsert(list, item, key = "id") {
  const i = list.findIndex((x) => x[key] === item[key]);
  if (i >= 0) list[i] = item;
  else list.unshift(item);
}

async function refreshIssue(n) {
  const repo = project.repo;
  const [issue, pulls, runs] = await Promise.all([
    gh(`/repos/${project.repo}/issues/${n}`),
    gh(`/repos/${project.repo}/pulls?state=all&sort=updated&direction=desc&per_page=20`),
    gh(`/repos/${project.repo}/actions/runs?per_page=50`).then((r) => r.workflow_runs),
  ]);
  if (repo !== project.repo) return;
  upsert(state.issues, issue, "number");
  state.byNumber.set(n, issue);
  for (const pr of pulls) upsert(state.pulls, pr, "number");
  linkPulls();

  const prs = state.linked.get(n) || {};
  const targets = [n, prs.spec?.number, prs.factory?.number].filter(Boolean);
  const comments = (await Promise.all(targets.map((t) => ghPages(`/repos/${repo}/issues/${t}/comments`, 3)))).flat();
  if (repo !== project.repo) return;
  const mine = new Set(targets);
  state.metrics = [...state.metrics.filter((m) => !mine.has(m.target)), ...parseMetrics(comments)];
  for (const [pr, g] of parseGatesRuns(comments)) (state.gatesRuns ??= new Map()).set(pr, g);
  state.gates = [...state.gates.filter((g) => !mine.has(g.target)), ...parseGates(comments)];
  const reviews = parseReviews(comments);
  for (const t of targets) if (reviews.has(t)) state.reviews.set(t, reviews.get(t));

  for (const run of runs.filter((r) => P.runIn(r, project.sets.history) && r.conclusion !== "skipped")) upsert(state.history, run);
  for (const run of runs.filter((r) => P.runIn(r, project.sets.shown) && r.conclusion !== "skipped")) upsert(state.runs, run);

  const running = runs.filter((r) => r.status !== "completed" && P.runIn(r, project.sets.live) && runIssue(r) === n);
  const found = await Promise.all(running.map(async (run) => {
    const jobs = run.status === "in_progress" ? (await gh(`/repos/${project.repo}/actions/runs/${run.id}/jobs?per_page=30`)).jobs : [];
    const job = jobs.find((j) => j.status === "in_progress");
    const step = job?.steps?.find((s) => s.status === "in_progress");
    const [mapped, agentKey] = (step && LIVE_STEP[step.name]) || [];
    const fix = run.path.endsWith("claude.yml");
    const onBuild = /^factory\//.test(run.head_branch || "") || prs.factory?.title === run.display_title;
    const agentStep = fix ? (onBuild || prs.spec?.merged_at ? "build-fix" : "spec-fix")
      : mapped === "review" ? (onBuild ? "build-review" : "spec-review") : mapped || null;
    return {
      id: run.id, name: run.name, url: job?.html_url || run.html_url, status: run.status, attempt: run.run_attempt || 1,
      stepName: step?.name || (run.status === "in_progress" ? "starting" : run.status),
      stepStart: Date.parse(step?.started_at || run.run_started_at || run.created_at),
      runStart: Date.parse(run.run_started_at || run.created_at),
      agentStep, agentKey: fix ? "fixer" : agentKey, agentName: fix ? "@claude" : agentKey,
      // Every comment starts a "Claude on demand" run that skips itself unless it mentions @claude.
      hidden: fix && !/claude-code-action/i.test(step?.name || ""),
    };
  }));
  if (repo !== project.repo) return;
  live.runs = LiveCore.visibleRuns(found);

  state.models = buildIssueModels();
  renderBoard();
  renderCost();
  renderHealth();
}

function nowText(n) {
  return live.runs.length ? LiveCore.runningText(live.runs, Date.now(), short) : LiveCore.waitingText(state.byNumber.get(n));
}

function renderLiveLine() {
  const el = $("issue-live");
  if (!el || live.n === null) return;
  const at = live.at ? new Date(live.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "…";
  const status = live.error ? `Update failed: ${live.error}`
    : live.timer ? `Live every ${LiveCore.LIVE_MS / 1000} s · updated ${at}`
    : live.ended ? `Issue closed: live updates stopped · updated ${at}`
    : `Updated ${at} · add a token for live updates every ${LiveCore.LIVE_MS / 1000} s`;
  put("issue-live", html`<span class="live-dot${live.timer && !live.error ? "" : " off"}"></span>
    <span><strong>Now:</strong> ${nowText(live.n)}</span>
    <span class="muted small">${status}</span>
    ${live.timer ? "" : html`<button type="button" class="small" data-act="live-refresh"${live.busy ? html` disabled` : ""}>Update now</button>`}`);
}

async function liveTick({ manual = false } = {}) {
  // The close event can arrive late (for example in a background tab): never poll for a closed popup.
  if (!$("issue-dialog").open) { stopLive(); return; }
  if (live.busy || live.n === null || (document.hidden && !manual)) return;
  live.busy = true;
  const n = live.n;
  try {
    await refreshIssue(n);
    live.error = "";
    live.at = Date.now();
    if (live.timer && !LiveCore.keepPolling(state.byNumber.get(n), live.runs)) {
      clearInterval(live.timer);
      live.timer = null;
      live.ended = true;
    }
    if (live.n === n && $("issue-dialog").open) issueDetail(n, { keepScroll: true });
  } catch (e) {
    live.error = e.message;
    renderLiveLine();
  } finally {
    live.busy = false;
  }
}

// Without a token there is no timer: the popup shows the data of the last full load and an "Update now" button.
function startLive(n, { force = false } = {}) {
  if (live.n === n && !force) return;
  stopLive();
  live.n = n;
  live.at = state.loadedAt || Date.now();
  const ms = LiveCore.liveInterval(!!getToken());
  if (!ms) return;
  live.timer = setInterval(liveTick, ms);
  liveTick();
}

function stopLive() {
  clearInterval(live.timer);
  Object.assign(live, { n: null, timer: null, error: "", runs: [], ended: false });
}

// ---------- dialogs and actions ----------

// Opens the shared confirm dialog for a write to `repo`, the project the action was started in, and names that project.
function confirmDialog({ repo, title, content, okLabel, needText = false, ack = "", run }) {
  const dlg = $("confirm-dialog");
  const p = P.findProject(project.list, repo);
  put("confirm-project", html`<span class="dot" style="background:${p?.colour || "var(--muted)"}"></span> Project <strong>${projectName(repo)}</strong> <span class="muted">${repo}</span>`);
  $("confirm-title").textContent = title;
  put("confirm-content", content);
  $("confirm-ok").textContent = okLabel;
  $("confirm-text").hidden = !needText;
  $("confirm-text").value = "";
  $("confirm-ack-wrap").hidden = !ack;
  $("confirm-ack-label").textContent = ack;
  $("confirm-ack").checked = false;
  $("confirm-error").hidden = true;
  const sync = () => {
    $("confirm-ok").disabled = (ack && !$("confirm-ack").checked) || (needText && !$("confirm-text").value.trim());
  };
  $("confirm-ack").onchange = sync;
  $("confirm-text").oninput = sync;
  sync();
  $("confirm-ok").onclick = async (ev) => {
    ev.preventDefault();
    $("confirm-ok").disabled = true;
    try {
      if (repo !== project.repo) throw new Error(`The selected project changed; nothing was sent to ${repo}.`);
      await run($("confirm-text").value.trim());
      dlg.close();
      if (repo === project.repo) load();
    } catch (e) {
      $("confirm-error").textContent = e.message;
      $("confirm-error").hidden = false;
      sync();
    }
  };
  if (!dlg.open) dlg.showModal();
}

function labelAction(n, label) {
  const issue = state.byNumber.get(n);
  const repo = project.repo;
  const effect = label === "build-now" ? "The factory starts building this issue now." : "The factory starts writing a spec for this issue.";
  confirmDialog({
    repo,
    title: `Add label ${label} in ${projectName(repo)}`,
    content: html`<p><strong>#${n}</strong> ${issue ? issue.title : ""}</p><p>${effect}</p>`,
    okLabel: `Add ${label}`,
    run: () => gh(`/repos/${repo}/issues/${n}/labels`, { method: "POST", body: { labels: [label] } }),
  });
}

function commentAction(n) {
  const item = state.byNumber.get(n);
  const repo = project.repo;
  confirmDialog({
    repo,
    title: `Comment on ${projectName(repo)} #${n}`,
    content: html`<p>${item ? item.title : ""}</p><p class="small muted">Posted as you. Mentioning @claude starts the on-demand agent.</p>`,
    okLabel: "Post comment",
    needText: true,
    run: (text) => gh(`/repos/${repo}/issues/${n}/comments`, { method: "POST", body: { body: text } }),
  });
}

function rerunAction(id, name) {
  const repo = project.repo;
  confirmDialog({
    repo,
    title: `Re-run failed jobs in ${projectName(repo)}`,
    content: html`<p>${name}, run <a href="${ghUrl(`actions/runs/${id}`)}" target="_blank" rel="noopener">${id}</a>.</p>`,
    okLabel: "Re-run",
    run: () => gh(`/repos/${repo}/actions/runs/${id}/rerun-failed-jobs`, { method: "POST" }),
  });
}

// Renders the PR body's newest markdown evidence table (or the first lines of the body) as escaped HTML.
function evidence(body) {
  const lines = (body || "").split("\n");
  const start = lines.findIndex((l) => /^##\s+Evidence/i.test(l));
  // The first evidence section is the newest ("latest push" above "at build time"); stop at the next heading.
  const after = start >= 0 ? lines.slice(start + 1) : lines;
  const end = after.findIndex((l) => /^##\s/.test(l));
  const table = (end >= 0 ? after.slice(0, end) : after).filter((l) => l.trim().startsWith("|"));
  if (start >= 0 && table.length) {
    const rows = table.filter((l) => !/^\|\s*-/.test(l.trim())).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
    const cell = (c) => new Raw(esc(c).replace(/https:\/\/github\.com\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u.split("/").pop()}</a>`));
    return html`<table><thead><tr>${rows[0].map((c) => html`<th>${c}</th>`)}</tr></thead>
      <tbody>${rows.slice(1).map((r) => html`<tr>${r.map((c) => html`<td class="wrap">${cell(c)}</td>`)}</tr>`)}</tbody></table>`;
  }
  return html`<div class="pre">${(body || "No description.").slice(0, 1500)}</div>`;
}

let mergeSeq = 0;
async function mergeAction(n) {
  const seq = ++mergeSeq;
  const repo = project.repo;
  confirmDialog({ repo, title: `Merge ${projectName(repo)} #${n}`, content: html`<p class="muted">Loading PR, evidence and CI…</p>`, okLabel: "Squash and merge", ack: "I have read the evidence and CI results and approve this merge.", run: async () => { throw new Error("Still loading"); } });
  try {
    const pr = await gh(`/repos/${repo}/pulls/${n}`);
    const [checkRuns, combined, prComments] = await Promise.all([
      gh(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`),
      gh(`/repos/${repo}/commits/${pr.head.sha}/status`),
      gh(`/repos/${repo}/issues/${n}/comments?per_page=100`),
    ]);
    // Commit statuses (such as factory/review) are listed with the check runs.
    const checks = [...checkRuns.check_runs, ...combined.statuses.map((st) => ({
      name: st.context,
      status: st.state === "pending" ? "in_progress" : "completed",
      conclusion: st.state === "error" ? "failure" : st.state,
      description: st.description,
    }))];
    const review = prComments.map(parseReview).filter(Boolean).pop() || null;
    const reviewBad = !review || review.verdict !== "looks-good";
    const allGreen = checks.length > 0 && checks.every((c) => c.status === "completed" && ["success", "skipped", "neutral"].includes(c.conclusion));
    const ciRows = checks.map((c) => {
      const st = c.status === "completed" ? c.conclusion : c.status;
      return html`<tr><td>${c.name}</td><td class="st-${st}">${st}</td><td class="wrap muted">${c.description || ""}</td></tr>`;
    });
    if (seq !== mergeSeq || !$("confirm-dialog").open) return;
    const blocked = pr.state !== "open" || pr.mergeable === false;
    confirmDialog({
      repo,
      title: `Merge ${projectName(repo)} #${n}: ${pr.title}`,
      content: html`
        <p><a href="${pr.html_url}" target="_blank" rel="noopener">Open on GitHub</a> · ${pr.head.ref} → ${pr.base.ref} · ${pr.changed_files} files, +${pr.additions} −${pr.deletions}</p>
        <h3>Evidence</h3>
        <div class="table-wrap">${evidence(pr.body)}</div>
        <h3>AI review</h3>
        ${review ? html`<p><span class="verdict ${review.verdict === "looks-good" ? "good" : "bad"}">${review.verdict}</span> ${review.findings} findings · <a href="${review.url}" target="_blank" rel="noopener">${age(review.at)} ago</a></p>
          <div class="pre">${review.body.slice(0, 2500)}</div>` : html`<p class="warn">No AI review comment found.</p>`}
        ${reviewBad ? html`<p class="warn">The AI reviewer did not say "looks good". Merging overrides it.</p>` : ""}
        <h3>CI</h3>
        ${checks.length ? html`<div class="table-wrap"><table><tbody>${ciRows}</tbody></table></div>` : html`<p class="warn">No CI checks found on the head commit.</p>`}
        ${allGreen ? "" : html`<p class="warn">CI is not fully green.</p>`}
        ${blocked ? html`<p class="warn">GitHub reports this PR is not mergeable (${pr.state}, ${pr.mergeable_state}).</p>` : ""}
        <p class="small muted">Squash merge of head ${pr.head.sha.slice(0, 7)}. Merging is the human gate.</p>`,
      okLabel: `Squash and merge ${projectName(repo)} #${n}`,
      ack: reviewBad
        ? "I have read the evidence, the CI results and the AI review findings, and approve this merge anyway."
        : "I have read the evidence and CI results and approve this merge.",
      run: () => gh(`/repos/${repo}/pulls/${n}/merge`, { method: "PUT", body: { merge_method: "squash", sha: pr.head.sha } }),
    });
  } catch (e) {
    $("confirm-error").textContent = e.message;
    $("confirm-error").hidden = false;
  }
}

// ---------- token ----------

async function openToken() {
  const dlg = $("token-dialog");
  $("token-input").value = "";
  $("token-forget").hidden = !getToken();
  $("token-who").textContent = getToken() ? "A token is stored. Checking…" : "No token stored: read-only, 60 API calls per hour for all projects together.";
  put("token-projects", project.list.map((p) => {
    const info = infoOf(p.repo);
    const st = !info ? "not checked yet" : info.locked ? `🔒 ${info.reason}` : info.error ? info.error : "readable";
    return html`<li><span class="dot" style="background:${p.colour}"></span> ${p.name} <span class="muted">${p.repo}: ${st}</span></li>`;
  }));
  dlg.showModal();
  if (getToken()) {
    try { $("token-who").textContent = `Signed in as ${(await gh("/user")).login}.`; } catch (e) { $("token-who").textContent = `Stored token fails: ${e.message}`; }
  }
}

$("issue-dialog").addEventListener("close", stopLive);
$("token-dialog").addEventListener("close", () => {
  const choice = $("token-dialog").returnValue;
  if (choice === "save" && $("token-input").value.trim()) setToken($("token-input").value.trim());
  else if (choice === "forget") setToken("");
  else return;
  updateTokenButton();
  // What the token can read changed: forget locks, workflow lists and overview counts.
  workflowCache.clear();
  project.info.clear();
  if (live.n !== null) startLive(live.n, { force: true });
  load().then(() => loadOverview());
});

function updateTokenButton() {
  $("token-btn").textContent = getToken() ? "Token ✓" : "Add token";
  $("token-btn").classList.toggle("primary", !getToken());
}

// ---------- projects ----------

const WEEK_MS = 7 * 86400000;

function readAdded() {
  try { const v = JSON.parse(localStorage.getItem(ADDED_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeAdded(list) {
  try { localStorage.setItem(ADDED_KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}
function readLast() {
  try { return localStorage.getItem(LAST_KEY) || ""; } catch { return ""; }
}
function writeLast(repo) {
  try { localStorage.setItem(LAST_KEY, repo); } catch { /* storage blocked */ }
}

function rebuildList(urlRepo) {
  project.list = P.mergeProjects(project.base, readAdded(), urlRepo);
}
const currentProject = () => P.findProject(project.list, project.repo);
function projectName(repo) { return P.findProject(project.list, repo)?.name || repo; }
const infoOf = (repo) => project.info.get(String(repo).toLowerCase());
function setInfo(repo, data) {
  project.info.set(repo.toLowerCase(), { ...(infoOf(repo) || {}), ...data });
  renderSwitcher();
  renderOverview();
}

function renderHeader() {
  const p = currentProject();
  if (!p) return;
  $("project-dot").style.background = p.colour;
  $("project-name").textContent = p.name;
  $("repo-link").textContent = p.repo;
  $("repo-link").href = `https://github.com/${p.repo}`;
  document.title = `${p.name} · AI Factory`;
}

const menuItems = () => [...$("project-menu").querySelectorAll("[role^=menuitem]")];

function renderSwitcher() {
  const menu = $("project-menu");
  const active = document.activeElement;
  const focused = menu.contains(active) ? active.dataset.repo || active.dataset.act : null;
  put("project-menu", [
    project.list.map((p) => {
      const info = infoOf(p.repo);
      const line = P.statusLine(info) || (info?.error ? "could not load" : "");
      return html`<button type="button" role="menuitemradio" aria-checked="${p.repo === project.repo}" class="menu-item${info?.locked ? " locked" : ""}" data-act="project" data-repo="${p.repo}" tabindex="-1">
        <span class="dot" style="background:${p.colour}"></span>
        <span class="mi-text"><span class="mi-name">${p.name}${p.added ? html` <span class="mi-tag">added</span>` : ""}${p.fromUrl ? html` <span class="mi-tag">from link</span>` : ""}</span>
          <span class="mi-status">${info?.locked ? html`<span aria-hidden="true">🔒 </span>` : ""}${line || p.repo}</span></span>
        ${p.repo === project.repo ? html`<span class="mi-check" aria-hidden="true">✓</span>` : ""}
      </button>`;
    }),
    html`<div class="menu-sep" role="separator"></div>`,
    html`<button type="button" role="menuitem" class="menu-item add" data-act="add-project" tabindex="-1">+ Add a repository…</button>`,
  ]);
  if (focused) (menuItems().find((b) => b.dataset.repo === focused || b.dataset.act === focused) || menuItems()[0]).focus();
}

function openMenu(focusLast = false) {
  renderSwitcher();
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  $("project-menu").style.top = narrow ? `${$("project-btn").getBoundingClientRect().bottom + 6}px` : "";
  $("project-menu").hidden = false;
  $("project-btn").setAttribute("aria-expanded", "true");
  const items = menuItems();
  (focusLast ? items[items.length - 1] : items.find((b) => b.getAttribute("aria-checked") === "true") || items[0]).focus();
  loadOverview();
}
function closeMenu(focusButton = false) {
  if ($("project-menu").hidden) return;
  $("project-menu").hidden = true;
  $("project-btn").setAttribute("aria-expanded", "false");
  if (focusButton) $("project-btn").focus();
}

$("project-btn").addEventListener("click", () => ($("project-menu").hidden ? openMenu() : closeMenu()));
$("project-btn").addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); openMenu(ev.key === "ArrowUp"); }
});
$("project-menu").addEventListener("keydown", (ev) => {
  const items = menuItems();
  const i = items.indexOf(document.activeElement);
  const go = (j) => { ev.preventDefault(); items[(j + items.length) % items.length].focus(); };
  if (ev.key === "ArrowDown") go(i + 1);
  else if (ev.key === "ArrowUp") go(i - 1);
  else if (ev.key === "Home") go(0);
  else if (ev.key === "End") go(items.length - 1);
  else if (ev.key === "Escape") { ev.preventDefault(); closeMenu(true); }
  else if (ev.key === "Tab") closeMenu();
});
document.addEventListener("click", (ev) => {
  if (!ev.target.closest(".switcher")) closeMenu();
});

const sectionNote = (text) => html`<p class="muted">${text}</p>`;

// Clears every tab of the old project, so nothing of it stays on screen while the new one loads.
function resetView() {
  Object.assign(state, freshState());
  for (const k of Object.keys(pages)) pages[k] = 0;
  project.sets = P.workflowSets([]);
  project.setsReady = false;
  const loading = sectionNote(`Loading ${project.repo}…`);
  for (const id of ["board-cols", "lander-tiles", "lander-body", "specs-body", "runs-body", "cost-issues", "health-issues", "first-pass", "waits"]) put(id, loading);
  for (const id of ["agent-time", "cost-tiles", "health-tiles"]) put(id, "");
  renderWorkflow();
}

function renderLocked(reason) {
  const note = sectionNote(`🔒 ${projectName(project.repo)}: ${reason}.`);
  for (const id of ["board-cols", "lander-tiles", "lander-body", "specs-body", "runs-body", "cost-issues", "health-issues", "first-pass", "waits", "workflow-flow"]) put(id, note);
  put("workflow-filter", "");
  put("workflow-detail", "");
}

function switchProject(repo, { push = true } = {}) {
  const p = P.findProject(project.list, repo);
  closeMenu(true);
  if (!p || p.repo === project.repo) return;
  stopLive();
  for (const id of ["issue-dialog", "confirm-dialog"]) if ($(id).open) $(id).close();
  project.repo = p.repo;
  writeLast(p.repo);
  if (push) history.pushState({ repo: p.repo }, "", P.searchWithRepo(location.search, p.repo) + location.hash);
  $("banner").hidden = true;
  renderHeader();
  renderSwitcher();
  renderOverview();
  resetView();
  if (!restoreSnapshot(p.repo)) load();
}

window.addEventListener("popstate", () => {
  const repo = P.repoFromSearch(location.search);
  if (!repo) return;
  if (!P.findProject(project.list, repo)) rebuildList(repo);
  switchProject(repo, { push: false });
});

function addProjectDialog() {
  closeMenu();
  $("add-input").value = "";
  $("add-error").hidden = true;
  $("add-dialog").showModal();
}
$("add-ok").addEventListener("click", (ev) => {
  ev.preventDefault();
  const repo = P.normaliseRepo($("add-input").value);
  if (!repo) {
    $("add-error").textContent = "Enter owner/name, for example nhanquy-tran/waypoint.";
    $("add-error").hidden = false;
    return;
  }
  const added = readAdded();
  const next = P.addProject(added, project.list, repo);
  if (next !== added) writeAdded(next);
  rebuildList(P.repoFromSearch(location.search));
  $("add-dialog").close();
  switchProject(P.findProject(project.list, repo)?.repo || repo);
});

// ---------- project overview (the project menu) ----------

let overviewBusy = false;
let overviewAt = 0;

// Two calls per project (open issues, recent closed PRs); spend adds up to three comment pages, so only with a token.
// The selected project's row comes from its full load instead. Rows newer than 2 minutes are not read again.
async function loadOverview() {
  if (overviewBusy) return;
  overviewBusy = true;
  const now = Date.now();
  try {
    await Promise.all(project.list.map(async (p) => {
      if (p.repo === project.repo || P.isFresh(infoOf(p.repo)?.at, now)) return;
      try {
        const [issues, pulls] = await Promise.all([
          gh(`/repos/${p.repo}/issues?state=open&per_page=100`),
          gh(`/repos/${p.repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30`),
        ]);
        let spend = null;
        if (getToken()) {
          const comments = await ghPages(`/repos/${p.repo}/issues/comments?since=${new Date(now - WEEK_MS).toISOString()}`, 3);
          spend = P.spendSince(parseMetrics(comments), now - WEEK_MS);
        }
        setInfo(p.repo, { locked: false, reason: "", error: "", counts: P.projectCounts(issues, pulls), spend, spendKnown: spend !== null, at: Date.now() });
      } catch (e) {
        const reason = /rate limit/i.test(e.message) ? null : P.accessFromError(e.status);
        setInfo(p.repo, reason ? { locked: true, reason, at: Date.now() } : { error: e.message, at: Date.now() });
      }
    }));
    overviewAt = Date.now();
  } finally {
    overviewBusy = false;
    renderOverview();
  }
}

// The project menu shows each project's counts; re-render it when they change while it is open.
function renderOverview() {
  if (!$("project-menu").hidden) renderSwitcher();
}

// ---------- wiring ----------

document.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-act]");
  if (!btn) return;
  const n = Number(btn.dataset.n);
  if (btn.dataset.act === "label") labelAction(n, btn.dataset.label);
  else if (btn.dataset.act === "comment") commentAction(n);
  else if (btn.dataset.act === "merge") mergeAction(n);
  else if (btn.dataset.act === "issue") issueDetail(n);
  else if (btn.dataset.act === "live-refresh") liveTick({ manual: true });
  else if (btn.dataset.act === "flow") selectFlow(btn.dataset.id);
  else if (btn.dataset.act === "flow-kind") selectFlow(null, btn.dataset.kind);
  else if (btn.dataset.act === "page") turnPage(btn.dataset.key, Number(btn.dataset.to));
  else if (btn.dataset.act === "rerun") rerunAction(Number(btn.dataset.run), btn.dataset.name);
  else if (btn.dataset.act === "project") switchProject(btn.dataset.repo);
  else if (btn.dataset.act === "add-project") addProjectDialog();
});
document.addEventListener("click", (ev) => {
  if (ev.target.closest("a, button")) return;
  const row = ev.target.closest("tr[data-issue]");
  if (row) issueDetail(Number(row.dataset.issue));
});
$("token-input").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); $("token-dialog").close("save"); }
});
$("add-input").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); $("add-ok").click(); }
});
$("refresh").addEventListener("click", load);
function markTab() {
  const current = location.hash || "#board";
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("current", a.getAttribute("href") === current));
}
window.addEventListener("hashchange", markTab);
$("token-btn").addEventListener("click", openToken);

async function init() {
  try {
    const res = await fetch("projects.json", { cache: "no-cache" });
    if (res.ok) project.base = await res.json();
  } catch { /* opened without a server: the built-in list */ }
  const urlRepo = P.repoFromSearch(location.search);
  rebuildList(urlRepo);
  const repo = P.pickInitial(project.list, urlRepo, readLast());
  updateTokenButton();
  if (!repo) { showBanner("No projects: add a repository from the project menu."); return; }
  project.repo = repo;
  writeLast(repo);
  history.replaceState({ repo }, "", P.searchWithRepo(location.search, repo) + location.hash);
  renderHeader();
  renderSwitcher();
  renderOverview();
  resetView();
  markTab();
  await load();
  loadOverview();
}

init();
setInterval(() => { if (getToken() && !document.hidden && !$("confirm-dialog").open && !$("issue-dialog").open) load(); }, 120000);
// Without a token the project menu's counts refresh only when it opens: 2 calls per project every 2 minutes would use up the 60 an hour.
setInterval(() => { if (getToken() && !document.hidden) loadOverview(); }, P.OVERVIEW_MS);
