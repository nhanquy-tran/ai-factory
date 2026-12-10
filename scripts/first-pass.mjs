#!/usr/bin/env node
// Real first-pass rate per build model of an app's merged factory build PRs (#67).
// Usage: node scripts/first-pass.mjs <owner/repo> [--limit 200] [--cache file.json] [--list] [--json]
// Rules are in dashboard/first-pass-core.js, shared with the control pane's Health tab.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function loadCore(file) {
  const mod = { exports: {} };
  new Function("module", readFileSync(new URL(file, import.meta.url), "utf8"))(mod);
  return mod.exports;
}
const core = loadCore("../dashboard/first-pass-core.js");

const ghGraphql = (query, vars) => {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) if (v !== undefined && v !== null) args.push(typeof v === "number" ? "-F" : "-f", `${k}=${v}`);
  const res = JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  if (res.errors) throw new Error(res.errors.map((e) => e.message).join("; "));
  return res.data.repository;
};

// Merged PRs (newest first, up to limit), the build issues' comments and the default branch history since the oldest.
export function fetchRepo(repo, { limit = 200, graphql = ghGraphql } = {}) {
  const [owner, name] = repo.split("/");
  const prs = [];
  let cursor = null;
  while (prs.length < limit) {
    const r = graphql(core.PR_QUERY, { owner, name, first: Math.min(20, limit - prs.length), cursor });
    prs.push(...r.pullRequests.nodes);
    if (!r.pullRequests.pageInfo.hasNextPage) break;
    cursor = r.pullRequests.pageInfo.endCursor;
  }
  const numbers = [...new Set(prs.map(core.buildIssue).filter(Boolean))];
  const issues = {};
  for (let i = 0; i < numbers.length; i += 25) {
    const r = graphql(core.issuesQuery(numbers.slice(i, i + 25)), { owner, name });
    for (const [key, v] of Object.entries(r)) if (v) issues[key.slice(1)] = v.comments.nodes;
  }
  const oldest = Math.min(...prs.map((p) => Date.parse(p.mergedAt)));
  const main = [];
  cursor = null;
  for (let page = 0; page < 20; page++) {
    const h = graphql(core.MAIN_QUERY, { owner, name, cursor }).defaultBranchRef.target.history;
    main.push(...h.nodes);
    if (!h.pageInfo.hasNextPage || Date.parse(h.nodes.at(-1).committedDate) < oldest) break;
    cursor = h.pageInfo.endCursor;
  }
  return { prs, issues, main };
}

export function firstPass({ prs, issues, main }) {
  return prs.filter((p) => core.buildIssue(p)).map((p) => core.classify(p, issues[core.buildIssue(p)] || [], main));
}

export function report(results) {
  const lines = ["| Build model | Build PRs | First pass | Rate | Not first pass because |", "|---|---|---|---|---|"];
  for (const g of core.rateByModel(results)) {
    const why = Object.entries(g.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ");
    lines.push(`| ${g.model} | ${g.prs} | ${g.firstPass} | ${Math.round(g.rate * 100)} % | ${why || "none"} |`);
  }
  return lines.join("\n");
}

function main(argv) {
  const repo = argv.find((a) => !a.startsWith("--"));
  if (!repo || !repo.includes("/")) {
    console.error("Usage: node scripts/first-pass.mjs <owner/repo> [--limit 200] [--cache file.json] [--list] [--json]");
    return 2;
  }
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const cache = opt("--cache");
  const data = cache && existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : fetchRepo(repo, { limit: Number(opt("--limit") || 200) });
  if (cache && !existsSync(cache)) writeFileSync(cache, JSON.stringify(data));
  const results = firstPass(data);
  if (argv.includes("--json")) console.log(JSON.stringify({ repo, byModel: core.rateByModel(results), prs: results }, null, 2));
  else {
    console.log(`${repo}: ${results.length} merged build PRs\n\n${report(results)}`);
    if (argv.includes("--list")) for (const r of results) console.log(`#${r.number} (issue #${r.issue}) ${r.model} ${r.firstPass ? "first pass" : r.reasons.join(", ")}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));
