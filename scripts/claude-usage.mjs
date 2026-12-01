// What Claude Code work on the desktop would have cost at Anthropic's public API prices, from Claude Code's
// own transcripts (~/.claude/projects/<folder>/<session>.jsonl and <session>/subagents/agent-*.jsonl, each
// with a .meta.json). The work runs on a subscription, so this is an estimate of value, not a bill; it is
// posted as factory-metrics comments (provider claude-local, cost_source api-equivalent) so the control
// pane shows laptop builds next to Actions builds.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// USD per million tokens, Anthropic first-party API (cached 2026-11-03). Cache writes: 1.25x input
// (5-minute) and 2x input (1-hour).
export const CLAUDE_PRICES = {
  "claude-fable-5-2": { input: 8, output: 40, cache_read: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cache_read: 1 },
  "claude-opus-5-5": { input: 4, output: 20, cache_read: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cache_read: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cache_read: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cache_read: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cache_read: 0.01 },
};

const M = 1_000_000;

export function priceUsage(model, u) {
  const p = CLAUDE_PRICES[String(model ?? "").replace(/\[.*\]$/, "")];
  if (!p) return null;
  return (u.input * p.input + u.cache_write_5m * p.input * 1.25 + u.cache_write_1h * p.input * 2 + u.cache_read * p.cache_read + u.output * p.output) / M;
}

const empty = () => ({ input: 0, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 });

// Claude Code writes one line per content block, each repeating the message's usage: count each message id once.
export function usageOf(lines, { sidechain } = {}) {
  const seen = new Map();
  let first;
  let last;
  for (const o of lines) {
    if (o.timestamp) {
      first ??= o.timestamp;
      last = o.timestamp;
    }
    // `<synthetic>` marks Claude Code's own placeholder messages (interruptions, errors): no model ran.
    if (o.type !== "assistant" || !o.message?.usage || o.message.model === "<synthetic>") continue;
    if (sidechain !== undefined && Boolean(o.isSidechain) !== sidechain) continue;
    seen.set(o.message.id ?? o.uuid, { model: o.message.model, usage: o.message.usage, at: o.timestamp });
  }
  const byModel = new Map();
  for (const { model, usage: u } of seen.values()) {
    const t = byModel.get(model) ?? empty();
    const w = u.cache_creation ?? {};
    const write1h = w.ephemeral_1h_input_tokens ?? 0;
    t.input += u.input_tokens ?? 0;
    t.output += u.output_tokens ?? 0;
    t.cache_read += u.cache_read_input_tokens ?? 0;
    t.cache_write_1h += write1h;
    t.cache_write_5m += w.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - write1h);
    byModel.set(model, t);
  }
  let usd = 0;
  let priced = true;
  const tokens = empty();
  for (const [model, t] of byModel) {
    const c = priceUsage(model, t);
    if (c === null) priced = false;
    else usd += c;
    for (const k of Object.keys(tokens)) tokens[k] += t[k];
  }
  const models = [...byModel.keys()];
  return { models, tokens, usd, priced, turns: seen.size, first, last, durationMs: first && last ? Date.parse(last) - Date.parse(first) : 0 };
}

const readLines = (file) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });

// Claude Code sub-agent types that are factory roles, and the step the control pane shows them in.
export const AGENT_TYPE_ROLE = {
  "test-writer": "test-writer",
  developer: "developer",
  debugger: "debugger",
  "spec-writer": "spec-writer",
  architect: "architect",
  verifier: "verifier",
  reviewer: "reviewer",
  "spec-reviewer": "reviewer",
  "quality-reviewer": "reviewer",
};

// Role and target (issue or PR number) from the sub-agent's one-line description.
export function classify(description = "") {
  const d = description.trim();
  // "#44", "PR 109", "PR #109", "issue 12".
  const number = Number((/#(\d+)/.exec(d) || /\b(?:PR|issue)\s+(\d+)\b/i.exec(d))?.[1]) || undefined;
  // Reviews come first: "Build gate review PR 109" is the gate reviewing a build, not a build.
  const role = /\barchitect\b/i.test(d) ? "architect"
    : /\breview\b/i.test(d) && !/\bcompletion review\b/i.test(d) ? "reviewer"
    : /^developer\b/i.test(d) ? "developer"
    : /^(fix round|fix\b|debug)/i.test(d) ? "debugger"
    : /^(tests?|test writer|e2e)\b/i.test(d) ? "test-writer"
    : /\b(spec|specs|openspec)\b/i.test(d) && !/^(build|resume|implement)/i.test(d) ? "spec-writer"
    : /^(build|resume|implement|finish)\b/i.test(d) ? "developer"
    : /\btests?\b/i.test(d) ? "test-writer"
    : "lead";
  return { role, number };
}

function firstPrompt(lines) {
  const u = lines.find((o) => o.type === "user");
  const c = u?.message?.content;
  return typeof c === "string" ? c : (c ?? []).map((b) => b.text ?? "").join(" ");
}

// Sessions under ~/.claude/projects that work on the repo: most of their sub-agent briefs name it (a session
// about something else that once cloned the repo does not count).
export function sessionDirs(repoName, root = join(homedir(), ".claude", "projects"), minShare = 0.5) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const folder of readdirSync(root)) {
    const dir = join(root, folder);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".jsonl"))) {
      const id = f.slice(0, -6);
      const sub = join(dir, id, "subagents");
      if (!existsSync(sub)) continue;
      const names = readdirSync(sub).filter((n) => n.endsWith(".jsonl"));
      const hits = names.filter((n) => firstPrompt(readLines(join(sub, n))).toLowerCase().includes(repoName.toLowerCase())).length;
      if (names.length && hits / names.length >= minShare) out.push({ dir, id });
    }
  }
  return out;
}

// One record per sub-agent that worked on the repo, plus the lead session's own work per UTC day.
export function collect({ dir, id }, repoName) {
  const records = [];
  const sub = join(dir, id, "subagents");
  for (const f of existsSync(sub) ? readdirSync(sub).filter((n) => n.endsWith(".jsonl")) : []) {
    const lines = readLines(join(sub, f));
    if (!firstPrompt(lines).toLowerCase().includes(repoName.toLowerCase())) continue;
    const agentId = f.replace(/^agent-/, "").replace(/\.jsonl$/, "");
    const metaFile = join(sub, f.replace(/\.jsonl$/, ".meta.json"));
    const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, "utf8")) : {};
    const u = usageOf(lines);
    if (!u.turns) continue;
    // A sub-agent started as a factory role (.claude/agents/<role>.md) says so; descriptions are a fallback.
    const c = { ...classify(meta.description), ...(AGENT_TYPE_ROLE[meta.agentType] ? { role: AGENT_TYPE_ROLE[meta.agentType] } : {}) };
    // No number in the description: the brief usually names the issue ("Issue: #12", "issue #12", "(#12)").
    const fromBrief = Number(/\b(?:issue:?\s*#?|closes\s+#|\(#)(\d+)\b/i.exec(firstPrompt(lines))?.[1]) || undefined;
    const number = c.number ?? (c.role === "spec-writer" || c.role === "lead" ? undefined : fromBrief);
    records.push({ runId: `local-${agentId}`, ...c, number, description: meta.description ?? "", ...u });
  }
  const main = join(dir, `${id}.jsonl`);
  if (existsSync(main)) {
    const lines = readLines(main);
    const byDay = new Map();
    for (const o of lines) {
      const day = (o.timestamp ?? "").slice(0, 10);
      if (!day) continue;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(o);
    }
    for (const [day, dayLines] of byDay) {
      const u = usageOf(dayLines, { sidechain: false });
      if (u.turns) records.push({ runId: `local-lead-${id.slice(0, 8)}-${day}`, role: "lead", number: undefined, description: `Lead session ${day}`, ...u });
    }
  }
  return records;
}

export function metricsJson(r, target) {
  return {
    agent: r.role,
    number: target,
    workflow: "local build",
    provider: "claude-local",
    model: r.models.join("+"),
    run_id: r.runId,
    run_attempt: 1,
    at: r.last,
    cost_usd: Math.round(r.usd * 10000) / 10000,
    cost_source: "api-equivalent",
    harness_cost_usd: 0,
    tokens: r.tokens,
    turns: r.turns,
    duration_ms: r.durationMs,
    is_error: false,
    denied: [],
  };
}

export function metricsComment(r, target) {
  const json = metricsJson(r, target);
  const t = r.tokens;
  const k = (n) => `${Math.round(n / 1000)}k`;
  return `Factory metrics: **${r.role}** · claude-local · ${r.models.join(", ")} · ≈$${json.cost_usd.toFixed(2)} at API prices (subscription, not billed) · ${k(t.input + t.cache_write_5m + t.cache_write_1h + t.cache_read)} in / ${k(t.output)} out tokens · ${r.turns} turns · ${Math.round(r.durationMs / 60000)} min · ${r.description}\n\n<!-- factory-metrics ${JSON.stringify(json)} -->`;
}

// "Build data-sync change" names a change, not an issue: the PR whose branch carries that name is its target.
export function prForChange(description, prs) {
  const name = /^(?:build|resume|implement|finish)\s+(?:the\s+)?([\w-]+)\s+change\b/i.exec(description)?.[1]?.toLowerCase();
  if (!name) return undefined;
  const hits = prs.filter((p) => p.headRefName.toLowerCase().split("/").pop().replace(/^\d+-/, "") === name);
  return hits.length === 1 ? hits[0].number : undefined;
}

// Posts one comment per record on its issue or PR (records without one go on `fallback`), and updates the
// comment of a record that grew since (the lead's current day). `gh(args, input)` runs the GitHub CLI.
export function postUsage(records, { repo, fallback, gh }) {
  const done = [];
  const existing = new Map();
  const commentsOf = (n) => {
    if (!existing.has(n)) existing.set(n, JSON.parse(gh(["api", `repos/${repo}/issues/${n}/comments?per_page=100`, "--jq", "[.[] | {id, body}]"]) || "[]"));
    return existing.get(n);
  };
  for (const r of records) {
    const target = r.number ?? fallback;
    if (!target) {
      done.push(`skipped ${r.description}: no issue or PR, and no --issue for project-level work`);
      continue;
    }
    const body = metricsComment(r, target);
    const prior = commentsOf(target).find((c) => c.body.includes(`"run_id":"${r.runId}"`));
    if (prior && prior.body === body) continue;
    if (prior) {
      gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${prior.id}`, "-f", `body=${body}`]);
      done.push(`updated #${target}: ${r.description} ≈$${r.usd.toFixed(2)}`);
    } else {
      gh(["issue", "comment", String(target), "--repo", repo, "--body-file", "-"], body);
      done.push(`posted #${target}: ${r.description} ≈$${r.usd.toFixed(2)}`);
    }
  }
  return done;
}
