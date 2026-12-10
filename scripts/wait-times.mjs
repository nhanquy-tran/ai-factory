#!/usr/bin/env node
// Where an app's issues spend their time from spec to merge, and why approved specs wait for a build (#70).
// Usage: node scripts/wait-times.mjs <owner/repo> [--cache file.json] [--logs] [--list] [--json]
// --logs reads the run logs of scheduler runs whose notes GitHub did not keep (one call per run).
// Rules are in dashboard/wait-core.js, shared with the control pane's Health tab.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadCore } from "./first-pass.mjs";

const core = loadCore("../dashboard/wait-core.js");

const ghGraphql = (query, vars) => {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) if (v !== undefined && v !== null) args.push("-f", `${k}=${v}`);
  const res = JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  if (res.errors) throw new Error(res.errors.map((e) => e.message).join("; "));
  return res.data.repository;
};

function paged(graphql, query, vars, key, maxPages) {
  const out = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const conn = graphql(query, { ...vars, cursor })[key];
    out.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  return out;
}

// The scheduler's successful runs (its file name in the app is factory-scheduler.yml): { id, at }.
const ghRuns = (repo) => {
  try {
    const args = ["api", "--paginate", `repos/${repo}/actions/workflows/factory-scheduler.yml/runs?status=success&per_page=100`, "--jq", ".workflow_runs[] | [.id, .run_started_at] | @tsv"];
    return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean).map((l) => ({ id: Number(l.split("\t")[0]), at: l.split("\t")[1] }));
  } catch {
    return [];
  }
};
const ghLog = (repo, id) => {
  try {
    return execFileSync("gh", ["run", "view", String(id), "--repo", repo, "--log"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return "";
  }
};

export function fetchRepo(repo, { graphql = ghGraphql, runs = ghRuns, maxPages = 20 } = {}) {
  const [owner, name] = repo.split("/");
  return {
    runs: runs(repo),
    issues: paged(graphql, core.ISSUES_QUERY, { owner, name }, "issues", maxPages),
    prs: paged(graphql, core.PRS_QUERY, { owner, name }, "pullRequests", maxPages),
    stateIssue: graphql(core.STATE_QUERY, { owner, name }).issues.nodes[0] || null,
  };
}

// The logs of the runs whose Factory state edit GitHub did not keep (one call each), kept to the table lines.
export function fetchLogs(repo, data, { log = ghLog } = {}) {
  const kept = core.snapshots(data.stateIssue).map((s) => s.at);
  const missing = data.runs.filter((r) => !kept.some((k) => k >= Date.parse(r.at) && k - Date.parse(r.at) <= 15 * 60000));
  return missing.map((r) => log(repo, r.id).split("\n").filter((l) => /Updated: |\| #\d+ \|/.test(l)).join("\n")).filter(Boolean);
}

const hours = (ms) => `${(ms / 3600000).toFixed(1)} h`;
const median = (xs) => {
  const s = xs.filter((x) => x !== null).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

export function report(b) {
  const lines = ["| Step | Issues | Median | Total |", "|---|---|---|---|"];
  for (const s of core.STEPS) {
    const xs = b.rows.map((r) => r.steps[s.key]).filter((x) => x !== null);
    lines.push(`| ${s.label} | ${xs.length} | ${xs.length ? hours(median(xs)) : "-"} | ${hours(b.totals[s.key])} |`);
  }
  const queue = Object.values(b.causes).reduce((a, x) => a + x, 0);
  lines.push("", "| Queue cause | Total | Share | Issues where it was the longest wait |", "|---|---|---|---|");
  for (const [cause, ms] of Object.entries(b.causes).sort((a, c) => c[1] - a[1])) {
    lines.push(`| ${cause} | ${hours(ms)} | ${Math.round((ms / queue) * 100)} % | ${b.rows.filter((r) => r.longest === cause).length} |`);
  }
  lines.push("", `Scheduler runs: ${b.covered.runs}, ${b.covered.withNotes} with their notes kept (GitHub keeps only some edits of the Factory state issue); time after a run without notes is "unknown".`);
  return lines.join("\n");
}

function main(argv) {
  const repo = argv.find((a) => !a.startsWith("--"));
  if (!repo || !repo.includes("/")) {
    console.error("Usage: node scripts/wait-times.mjs <owner/repo> [--cache file.json] [--logs] [--list] [--json]");
    return 2;
  }
  const i = argv.indexOf("--cache");
  const cache = i >= 0 ? argv[i + 1] : undefined;
  const data = cache && existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : fetchRepo(repo);
  if (argv.includes("--logs") && !data.logs) data.logs = fetchLogs(repo, data);
  if (cache) writeFileSync(cache, JSON.stringify(data));
  const b = core.breakdown(data);
  if (argv.includes("--json")) console.log(JSON.stringify(b, null, 2));
  else {
    console.log(`${repo}: ${b.rows.length} issues with a spec or build PR\n\n${report(b)}`);
    if (argv.includes("--list")) {
      for (const r of b.rows) {
        const causes = Object.entries(r.causes).map(([k, v]) => `${k} ${hours(v)}`).join(", ");
        console.log(`#${r.number} ${core.STEPS.map((s) => `${s.key}=${r.steps[s.key] === null ? "-" : hours(r.steps[s.key])}`).join(" ")} | ${causes}`);
      }
    }
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));
