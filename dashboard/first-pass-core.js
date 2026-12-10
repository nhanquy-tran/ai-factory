"use strict";

// Real first-pass rate per build model (#67). A merged factory build PR passed first time only if it had none of:
// a review fix round, a `Gate (Claude):` fix, `review-overruled`, `test-arbitrated`, a debugger run, a later revert.
// Free of the DOM and the network: the control pane and scripts/first-pass.mjs send the same GraphQL queries and
// hand the nodes to these functions. Loaded as a plain script (window.FirstPassCore) and by first-pass-core.test.mjs.
(function (root) {
  const COMMENT = "author { login } authorAssociation body createdAt";
  const PR_QUERY = `query($owner: String!, $name: String!, $first: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: $first, after: $cursor, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number title headRefName mergedAt mergeCommit { oid }
        labels(first: 30) { nodes { name } }
        timelineItems(first: 100, itemTypes: [LABELED_EVENT]) { nodes { ... on LabeledEvent { createdAt label { name } } } }
        commits(first: 100) { nodes { commit { committedDate messageHeadline parents { totalCount } } } }
        comments(first: 100) { nodes { ${COMMENT} } } }
    }
  }
}`;
  const MAIN_QUERY = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { target { ... on Commit { history(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor } nodes { committedDate message } } } } }
  }
}`;

  // One query for the build issues' comments (the build's metrics are posted on the issue), aliased per issue.
  function issuesQuery(numbers) {
    const fields = numbers.map((n) => `i${n}: issue(number: ${Number(n)}) { comments(first: 100) { nodes { ${COMMENT} } } }`).join("\n    ");
    return `query($owner: String!, $name: String!) {\n  repository(owner: $owner, name: $name) {\n    ${fields}\n  }\n}`;
  }

  const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];
  const isBot = (c) => /^github-actions(\[bot\])?$/.test(c.author?.login || "");
  const trusted = (c) => isBot(c) || TRUSTED.includes(c.authorAssociation);

  // The issue a build PR builds: factory/<n>, or a local build's feat|fix/<n>-<slug> that ran `ai-factory gates`.
  function buildIssue(pr) {
    const m = /^factory\/(\d+)$/.exec(pr.headRefName || "");
    if (m) return Number(m[1]);
    const local = /^(?:feat|fix)\/(\d+)-/.exec(pr.headRefName || "");
    const gated = (pr.comments?.nodes || []).some((c) => trusted(c) && /<!-- factory-gates /.test(c.body || ""));
    return local && gated ? Number(local[1]) : null;
  }

  function metricsOf(comments) {
    const out = [];
    for (const c of comments) {
      const m = trusted(c) && /<!-- factory-metrics (\{.*?\}) -->/.exec(c.body || "");
      if (!m) continue;
      try { out.push({ at: c.createdAt, ...JSON.parse(m[1]) }); } catch { /* malformed comment */ }
    }
    return out;
  }

  // Bot review comments saying "changes needed", from the factory-review marker or the verdict line.
  function changesNeededAt(comments) {
    return comments.filter((c) => {
      if (!isBot(c) || /factory-metrics/.test(c.body || "")) return false;
      const m = /<!-- factory-review (\{[^}]*\}) -->/.exec(c.body || "");
      if (m) { try { return JSON.parse(m[1]).verdict === "changes-needed"; } catch { /* fall back to the text */ } }
      return /verdict:[* ]*changes needed/i.test(c.body || "");
    }).map((c) => Date.parse(c.createdAt));
  }

  // Merges from main, migration renumbering and CI re-run commits change nothing the review asked for.
  function isNoise(commit) {
    return (commit.parents?.totalCount || 1) > 1 || /^Merge\b/.test(commit.messageHeadline || "")
      || /^chore: (renumber migrations|re-run CI)/i.test(commit.messageHeadline || "");
  }

  // A gate comment that accepts a finding or reports a fix; approvals ("every gate passed", "merged") are not fixes.
  function isGateFix(c) {
    if (!TRUSTED.includes(c.authorAssociation) || !/^Gate \(Claude\)/.test(c.body || "")) return false;
    const first = c.body.split("\n")[0];
    if (/every gate passed|\bapproved\b/i.test(first) && !/changes needed/i.test(first)) return false;
    return /\b(is right|are right|fixed|fix first|changes needed|now)\b/i.test(first);
  }

  function reverted(pr, mainCommits) {
    const oid = pr.mergeCommit?.oid;
    return mainCommits.some((c) => {
      const msg = c.message || "";
      return (oid && msg.includes(`This reverts commit ${oid}`)) || (/^Revert\b/.test(msg) && msg.split("\n")[0].includes(`(#${pr.number})`));
    });
  }

  // The build model: the newest developer run before the merge, else the test writer, else "unknown".
  function buildModel(metrics, mergedAt) {
    const before = metrics.filter((m) => !mergedAt || Date.parse(m.at) <= Date.parse(mergedAt));
    for (const agent of ["developer", "test-writer"]) {
      const runs = before.filter((m) => m.agent === agent && m.model);
      if (runs.length) return runs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0].model;
    }
    return "unknown";
  }

  // pr: a GraphQL PR node from PR_QUERY; issueComments: its build issue's comment nodes; mainCommits: history nodes.
  function classify(pr, issueComments = [], mainCommits = []) {
    const comments = pr.comments?.nodes || [];
    const merged = pr.mergedAt ? Date.parse(pr.mergedAt) : Infinity;
    const commits = (pr.commits?.nodes || []).map((n) => n.commit).filter((c) => !isNoise(c)).map((c) => Date.parse(c.committedDate));
    const labelEvents = (pr.timelineItems?.nodes || []).filter((e) => e.label);
    const labels = new Set([...(pr.labels?.nodes || []).map((l) => l.name), ...labelEvents.map((e) => e.label.name)]);
    const metrics = metricsOf([...comments, ...issueComments]);
    const reasons = [];

    const asked = [...changesNeededAt(comments), ...labelEvents.filter((e) => e.label.name === "review-changes-needed").map((e) => Date.parse(e.createdAt))]
      .filter((t) => t <= merged);
    if (asked.some((t) => commits.some((c) => c > t))) reasons.push("review fix round");
    if (comments.some(isGateFix)) reasons.push("gate fix");
    if (labels.has("review-overruled")) reasons.push("review-overruled");
    if (labels.has("test-arbitrated")) reasons.push("test-arbitrated");
    if (metrics.some((m) => m.agent === "debugger" && Date.parse(m.at) <= merged)) reasons.push("debugger");
    if (reverted(pr, mainCommits)) reasons.push("reverted");
    return { number: pr.number, issue: buildIssue(pr), title: pr.title, mergedAt: pr.mergedAt, model: buildModel(metrics, pr.mergedAt), firstPass: reasons.length === 0, reasons };
  }

  // Per model: build PRs, first-pass count and rate, how often each reason struck; most PRs first.
  function rateByModel(results) {
    const groups = new Map();
    for (const r of results) {
      const g = groups.get(r.model) || { model: r.model, prs: 0, firstPass: 0, reasons: {} };
      g.prs += 1;
      if (r.firstPass) g.firstPass += 1;
      for (const why of r.reasons) g.reasons[why] = (g.reasons[why] || 0) + 1;
      groups.set(r.model, g);
    }
    return [...groups.values()].map((g) => ({ ...g, rate: g.prs ? g.firstPass / g.prs : 0 })).sort((a, b) => b.prs - a.prs || a.model.localeCompare(b.model));
  }

  const api = { PR_QUERY, MAIN_QUERY, issuesQuery, buildIssue, metricsOf, changesNeededAt, isNoise, isGateFix, reverted, buildModel, classify, rateByModel };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FirstPassCore = api;
})(typeof window !== "undefined" ? window : globalThis);
