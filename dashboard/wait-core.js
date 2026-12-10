"use strict";

// Where an issue's time goes from spec to merge, and why an approved spec waits for its build (#70).
// Steps: spec written (needs-spec to spec PR), spec gate (PR to merge), approval (merge to `ready`), queue
// (`ready` to build start), build (start to build PR), build gate (PR to merge). The queue is split by cause from
// the scheduler's notes in the Factory state issue's edit history: dependency, file lock, no free lane, usage limit,
// and "scheduler not run" for time when nothing held the issue back but no scheduler run had seen it yet.
// Free of the DOM and the network; loaded as a plain script (window.WaitCore) and by wait-core.test.mjs.
(function (root) {
  const ISSUES_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 20, after: $cursor, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number title body createdAt closedAt labels(first: 30) { nodes { name } }
        timelineItems(first: 100, itemTypes: [LABELED_EVENT]) { nodes { ... on LabeledEvent { createdAt label { name } } } } }
    }
  }
}`;
  const PRS_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 100, after: $cursor, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number headRefName createdAt mergedAt }
    }
  }
}`;
  // GitHub keeps the last 100 edits of an issue body: about one per scheduler run.
  const STATE_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(first: 1, labels: ["factory-state"], states: [OPEN, CLOSED]) {
      nodes { body userContentEdits(first: 100) { nodes { editedAt diff } } }
    }
  }
}`;

  const STEPS = [
    { key: "specWrite", label: "Spec written", from: "needsSpec", to: "specOpened" },
    { key: "specGate", label: "Spec gate", from: "specOpened", to: "specMerged" },
    { key: "approval", label: "Spec merged to ready", from: "specMerged", to: "ready" },
    { key: "queue", label: "Queue (ready to build start)", from: "ready", to: "buildStarted" },
    { key: "build", label: "Build", from: "buildStarted", to: "buildOpened" },
    { key: "buildGate", label: "Build gate", from: "buildOpened", to: "buildMerged" },
  ];
  const CAUSES = ["dependency", "file lock", "no free lane", "usage limit", "scheduler not run", "not queued", "no change found", "unknown"];

  const t = (iso) => (iso ? Date.parse(iso) : null);
  const firstLabel = (events, name, after = -Infinity) =>
    events.filter((e) => e.label?.name === name && t(e.createdAt) >= after).map((e) => t(e.createdAt)).sort((a, b) => a - b)[0] ?? null;

  // Milestones of one issue (ms since epoch or null) from its label events and its spec/<n> and factory/<n> PRs.
  function milestones(issue, prs) {
    const events = issue.timelineItems?.nodes || [];
    const mine = (kind) => prs.filter((p) => p.headRefName === `${kind}/${issue.number}`).sort((a, b) => t(b.createdAt) - t(a.createdAt));
    const spec = mine("spec").find((p) => p.mergedAt) || mine("spec")[0];
    const build = mine("factory").find((p) => p.mergedAt) || mine("factory")[0];
    const specMerged = t(spec?.mergedAt);
    const ready = firstLabel(events, "ready", specMerged ?? -Infinity);
    const started = [firstLabel(events, "build-now", ready ?? -Infinity), firstLabel(events, "in-progress", ready ?? -Infinity)].filter((x) => x !== null);
    return {
      needsSpec: firstLabel(events, "needs-spec") ?? (spec ? t(issue.createdAt) : null),
      specOpened: t(spec?.createdAt),
      specMerged,
      ready,
      buildStarted: started.length ? Math.min(...started) : null,
      buildOpened: t(build?.createdAt),
      buildMerged: t(build?.mergedAt),
    };
  }

  // Milliseconds per step; null where a milestone is missing or out of order.
  function stepTimes(m) {
    const out = {};
    for (const s of STEPS) out[s.key] = m[s.from] !== null && m[s.to] !== null && m[s.to] >= m[s.from] ? m[s.to] - m[s.from] : null;
    return out;
  }

  // One scheduler run's view: when, and its note per issue.
  function parseState(body) {
    const at = /Updated: (\S+Z)/.exec(body || "");
    const notes = new Map();
    for (const m of (body || "").matchAll(/^\| #(\d+) \| .*? \| [\w-]* \| (.*) \|$/gm)) notes.set(Number(m[1]), m[2].trim());
    return at ? { at: Date.parse(at[1]), notes } : null;
  }

  // A scheduler run's log holds the same body (it prints it); Actions prefixes each line with job, step and time.
  const fromLog = (log) => (log || "").split(/\r?\n/).map((l) => l.replace(/^[^\t]*\t[^\t]*\t\S+Z /, "")).join("\n");

  function snapshots(stateIssue, logs = []) {
    const bodies = [stateIssue?.body, ...(stateIssue?.userContentEdits?.nodes || []).map((e) => e.diff), ...logs.map(fromLog)];
    const seen = new Map();
    for (const b of bodies) {
      const s = parseState(b);
      if (s) seen.set(s.at, s);
    }
    return [...seen.values()].sort((a, b) => a.at - b.at);
  }

  function causeOf(note) {
    if (!note) return "unknown";
    if (/^waits for #/.test(note)) return "dependency";
    if (/being changed by another build/.test(note)) return "file lock";
    if (/usage limit/i.test(note)) return "usage limit";
    if (/parallel limit|lane full/.test(note)) return "no free lane";
    if (/no OpenSpec change found/.test(note)) return "no change found";
    if (/^build started/.test(note)) return "start";
    return "unknown";
  }
  const depsOf = (note) => [...(/^waits for (.*) to be merged/.exec(note || "")?.[1] || "").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

  // The scheduler's runs as points in time with their notes. Each run rewrites the Factory state issue, but GitHub
  // keeps only some edits: a successful run (Actions) with no kept edit within 15 minutes has no notes (null).
  function runPoints(snaps, runTimes = []) {
    const points = snaps.map((s) => ({ at: s.at, notes: s.notes }));
    for (const r of runTimes) {
      if (!snaps.some((s) => s.at >= r && s.at - r <= 15 * 60000)) points.push({ at: r, notes: null });
    }
    return points.sort((a, b) => a.at - b.at);
  }

  // Splits [from, to) by cause. Until a scheduler run after the issue became ready, or after its last dependency
  // merged: "scheduler not run". After a run: its note for the issue; "not queued" when the run did not list it
  // (held by a label). A run whose notes were not kept: "dependency" while a dependency in the issue body was not
  // merged, else "unknown". mergedAt(n): when issue n's build merged.
  // The issue's own "Depends on: #a, #b" line, the scheduler's first source of dependencies.
  const bodyDeps = (body) => [...(/^depends on:(.*)$/im.exec(body || "")?.[1] || "").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

  // A run whose notes were not kept: a dependency from the issue body not merged by then is the likely cause.
  function inferredNote(at, deps, mergedAt) {
    const open = deps.filter((d) => { const m = mergedAt(d); return m === null || m > at; });
    return open.length ? `waits for ${open.map((d) => `#${d}`).join(", ")} to be merged` : null;
  }

  function queueCauses(from, to, points, issueNumber, mergedAt = () => null, deps = []) {
    const out = {};
    const add = (cause, ms) => { if (ms > 0) out[cause] = (out[cause] || 0) + ms; };
    if (from === null || to === null || to < from) return out;
    const inside = points.filter((p) => p.at >= from && p.at <= to);
    add("scheduler not run", (inside.length ? inside[0].at : to) - from);
    inside.forEach((p, i) => {
      const end = i + 1 < inside.length ? inside[i + 1].at : to;
      const note = p.notes ? p.notes.get(issueNumber) : inferredNote(p.at, deps, mergedAt);
      if (!p.notes && !note) { add("unknown", end - p.at); return; }
      const cause = causeOf(note);
      if (cause === "start") return;
      if (!note) { add("not queued", end - p.at); return; }
      if (cause === "dependency") {
        const merged = depsOf(note).map(mergedAt);
        const cleared = merged.every((x) => x !== null) ? Math.max(...merged) : null;
        if (cleared !== null && cleared < end) {
          add("dependency", Math.max(0, cleared - p.at));
          add("scheduler not run", end - Math.max(cleared, p.at));
          return;
        }
      }
      add(cause, end - p.at);
    });
    return out;
  }

  // Per issue: milestones, step times and queue causes; plus totals per step and per cause over the issues built.
  // runs: start times (ms) of successful scheduler runs; without them the kept edits stand in for the runs.
  // logs: scheduler run logs, for runs whose edit GitHub did not keep (scripts/wait-times.mjs --logs).
  function breakdown({ issues, prs, stateIssue, runs = [], logs = [] }) {
    const snaps = snapshots(stateIssue, logs);
    const points = runPoints(snaps, runs.map((r) => t(r.at ?? r)));
    const byNumber = new Map(issues.map((i) => [i.number, i]));
    const built = new Map();
    for (const i of issues) built.set(i.number, milestones(i, prs));
    const mergedAt = (n) => built.get(n)?.buildMerged ?? t(byNumber.get(n)?.closedAt) ?? null;
    const rows = [];
    for (const i of issues) {
      if ((i.labels?.nodes || []).some((l) => ["factory-state", "architecture"].includes(l.name))) continue;
      const m = built.get(i.number);
      if (m.specOpened === null && m.buildOpened === null) continue;
      const steps = stepTimes(m);
      const causes = queueCauses(m.ready, m.buildStarted, points, i.number, mergedAt, bodyDeps(i.body));
      const longest = Object.entries(causes).sort((a, b) => b[1] - a[1])[0];
      rows.push({ number: i.number, title: i.title, milestones: m, steps, causes, longest: longest ? longest[0] : null });
    }
    const totals = {};
    for (const s of STEPS) totals[s.key] = rows.reduce((sum, r) => sum + (r.steps[s.key] || 0), 0);
    const causes = {};
    for (const r of rows) for (const [k, v] of Object.entries(r.causes)) causes[k] = (causes[k] || 0) + v;
    return { rows: rows.sort((a, b) => b.number - a.number), totals, causes, covered: { runs: points.length, withNotes: snaps.length } };
  }

  const api = { ISSUES_QUERY, PRS_QUERY, STATE_QUERY, STEPS, CAUSES, milestones, stepTimes, parseState, fromLog, snapshots, runPoints, causeOf, depsOf, bodyDeps, inferredNote, queueCauses, breakdown };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.WaitCore = api;
})(typeof window !== "undefined" ? window : globalThis);
