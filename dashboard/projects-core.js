"use strict";

// Project switching rules: the project list, the URL, per-project workflow sets and the status lines.
// Free of the DOM and the network so they can be unit-tested. Loaded as a plain script (window.ProjectsCore)
// and by projects-core.test.mjs (module.exports).
(function (root) {
  const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
  const FALLBACK_COLOURS = ["#6b5bd6", "#c2417a", "#1f8a9e", "#8a6d1f", "#5a6b7d"];
  const OVERVIEW_MS = 120000;

  function isRepo(s) {
    return typeof s === "string" && REPO_RE.test(s) && !s.split("/").some((p) => p === "." || p === "..");
  }

  // Accepts "owner/name", a github.com URL or "owner/name.git"; returns "owner/name" or null.
  function normaliseRepo(input) {
    const s = String(input ?? "").trim()
      .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
      .replace(/\.git$/i, "")
      .replace(/\/+$/, "");
    return isRepo(s) ? s : null;
  }

  const sameRepo = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  function colourFor(repo) {
    let h = 0;
    for (const c of String(repo)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return FALLBACK_COLOURS[h % FALLBACK_COLOURS.length];
  }

  function cleanProject(p, extra) {
    const repo = normaliseRepo(p?.repo);
    if (!repo) return null;
    const colour = /^#[0-9a-f]{3,8}$/i.test(p.colour || "") ? p.colour : colourFor(repo);
    return { name: String(p.name || repo.split("/")[1]).slice(0, 60), repo, colour, ...extra };
  }

  // Shipped projects first, then the viewer's, then a repo that only came from the link. No duplicates.
  function mergeProjects(base, added, urlRepo) {
    const out = [];
    const push = (p) => { if (p && !out.some((x) => sameRepo(x.repo, p.repo))) out.push(p); };
    for (const p of Array.isArray(base) ? base : []) push(cleanProject(p, {}));
    for (const p of Array.isArray(added) ? added : []) push(cleanProject(p, { added: true }));
    const fromUrl = normaliseRepo(urlRepo);
    if (fromUrl) push(cleanProject({ repo: fromUrl }, { fromUrl: true }));
    return out;
  }

  // The viewer's own list after adding a repo; unchanged (same array) when it is invalid or already listed.
  function addProject(added, all, input) {
    const repo = normaliseRepo(input);
    if (!repo || all.some((p) => sameRepo(p.repo, repo) && !p.fromUrl)) return added;
    return [...added, { name: repo.split("/")[1], repo, colour: colourFor(repo) }];
  }

  function findProject(projects, repo) {
    return projects.find((p) => sameRepo(p.repo, repo)) || null;
  }

  // Link first, then the last project used, then the first in the list.
  function pickInitial(projects, urlRepo, stored) {
    return (findProject(projects, normaliseRepo(urlRepo) || "") || findProject(projects, normaliseRepo(stored) || "") || projects[0] || null)?.repo || null;
  }

  function repoFromSearch(search) {
    return normaliseRepo(new URLSearchParams(search || "").get("repo"));
  }

  // The query string with ?repo= set and every other parameter kept.
  function searchWithRepo(search, repo) {
    const params = new URLSearchParams(search || "");
    params.set("repo", repo);
    return "?" + params.toString().replace(/%2F/gi, "/");
  }

  const base = (path) => String(path || "").split("@")[0].split("/").pop();
  const AGENT_FILES = ["factory-spec.yml", "factory-build.yml", "factory-review.yml", "factory-architect.yml"];
  const HISTORY_FILES = ["factory-spec.yml", "factory-build.yml", "claude.yml"];
  const LIVE_FILES = [...AGENT_FILES, "claude.yml"];
  const CI_FILES = ["ci.yml"];

  // Which of the known factory workflows a project has, from GET /repos/{repo}/actions/workflows.
  function workflowSets(workflows) {
    const files = [...new Set((workflows || []).filter((w) => w.state !== "disabled_manually").map((w) => base(w.path)))];
    const has = (f) => files.includes(f);
    return {
      files,
      agent: AGENT_FILES.filter(has),
      history: HISTORY_FILES.filter(has),
      live: LIVE_FILES.filter(has),
      shown: [...AGENT_FILES, ...CI_FILES].filter(has),
    };
  }

  const runIn = (run, list) => list.includes(base(run?.path));

  // Phases and steps of the flow whose workflow files exist (`needs`: any of these files). A step without `needs`
  // (a human gate, say) stays only while its phase keeps a file-backed step, unless it is marked `always`.
  function filterFlow(flow, files) {
    const has = (n) => !n.needs || n.needs.some((f) => files.includes(f));
    return flow.map((phase) => {
      const kept = phase.nodes.filter(has);
      const nodes = kept.some((n) => n.needs) ? kept : kept.filter((n) => n.always);
      const used = [...new Set(nodes.flatMap((n) => n.needs || []).filter((f) => files.includes(f)))];
      return { ...phase, nodes, files: used };
    }).filter((p) => p.nodes.length);
  }

  const labelsOf = (i) => (i.labels || []).map((l) => (typeof l === "string" ? l : l.name));

  // Counts for one project from its open issues and recent pulls (PR items in the issues list are ignored).
  function projectCounts(issues, pulls) {
    const open = (issues || []).filter((i) => !i.pull_request && i.state !== "closed");
    const count = (names) => open.filter((i) => labelsOf(i).some((l) => names.includes(l))).length;
    const merged = (pulls || []).map((p) => p.merged_at).filter(Boolean).sort();
    return {
      building: count(["in-progress", "build-now"]),
      ready: count(["ready"]),
      gate: count(["in-review"]),
      needsYou: count(["needs-human"]),
      lastMerged: merged.length ? merged[merged.length - 1] : null,
    };
  }

  function accessFromError(status) {
    if (status === 404) return "Not found or private: add a token that can read it";
    if (status === 401) return "The token is not valid";
    if (status === 403) return "No access with this token, or the rate limit is reached";
    return null;
  }

  // One line for the switcher menu: "2 building · 1 needs you", "idle", a lock reason, or "" when unknown.
  function statusLine(info) {
    if (!info) return "";
    if (info.locked) return info.reason || "No access";
    const c = info.counts;
    if (!c) return "";
    const parts = [];
    if (c.building) parts.push(`${c.building} building`);
    if (c.gate) parts.push(`${c.gate} at the gate`);
    if (c.ready) parts.push(`${c.ready} ready`);
    if (c.needsYou) parts.push(`${c.needsYou} needs you`);
    return parts.length ? parts.join(" · ") : "idle";
  }

  function spendSince(metrics, from) {
    return (metrics || []).filter((m) => Date.parse(m.at) >= from).reduce((s, m) => s + (m.cost_usd || 0), 0);
  }

  function isFresh(at, now, ms = OVERVIEW_MS) {
    return typeof at === "number" && now - at < ms;
  }

  const api = { OVERVIEW_MS, isRepo, normaliseRepo, colourFor, mergeProjects, addProject, findProject, pickInitial, repoFromSearch, searchWithRepo, workflowSets, runIn, filterFlow, projectCounts, accessFromError, statusLine, spendSince, isFresh };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ProjectsCore = api;
})(typeof window !== "undefined" ? window : globalThis);
