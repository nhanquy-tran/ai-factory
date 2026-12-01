import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classify, collect, metricsJson, postUsage, prForChange, priceUsage, sessionDirs, usageOf } from "./claude-usage.mjs";

describe("prForChange", () => {
  it("finds the PR of a change named in the description, only when exactly one branch matches", () => {
    const prs = [
      { number: 16, headRefName: "feat/data-sync" },
      { number: 5, headRefName: "feat/samsung-health-source" },
      { number: 70, headRefName: "feat/44-body-goal-header" },
      { number: 80, headRefName: "spec/goals" },
      { number: 81, headRefName: "feat/goals" },
    ];
    expect(prForChange("Build data-sync change", prs)).toBe(16);
    expect(prForChange("Build body-goal-header change", prs)).toBe(70);
    expect(prForChange("Build goals change", prs)).toBeUndefined();
    expect(prForChange("Write M3 engine specs", prs)).toBeUndefined();
  });
});

const msg = (id, model, usage, extra = {}) => ({ type: "assistant", timestamp: extra.at ?? "2026-12-01T10:00:00Z", isSidechain: extra.side, message: { id, model, usage } });
const U = (o) => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...o });

describe("priceUsage", () => {
  it("prices Opus 5.5 at $4 in, $20 out, $0.20 cache read, 1.25x and 2x input for cache writes", () => {
    const u = { input: 1e6, output: 1e6, cache_read: 1e6, cache_write_5m: 1e6, cache_write_1h: 1e6 };
    expect(priceUsage("claude-opus-5-5", u)).toBeCloseTo(4 + 20 + 0.2 + 5 + 8);
    expect(priceUsage("claude-sonnet-5-5[1m]", { ...u, cache_write_1h: 0 })).toBeCloseTo(2 + 10 + 0.1 + 2.5);
    expect(priceUsage("gpt-9", u)).toBeNull();
  });
});

describe("usageOf", () => {
  it("counts each message once although Claude Code logs it once per content block", () => {
    const usage = U({ input_tokens: 10, output_tokens: 1000, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 0 } });
    const lines = [msg("m1", "claude-opus-5-5", usage), msg("m1", "claude-opus-5-5", usage), msg("m1", "claude-opus-5-5", usage, { at: "2026-12-01T10:05:00Z" })];
    const r = usageOf(lines);
    expect(r.turns).toBe(1);
    expect(r.tokens).toEqual({ input: 10, output: 1000, cache_read: 100000, cache_write_5m: 2000, cache_write_1h: 0 });
    expect(r.usd).toBeCloseTo((10 * 4 + 1000 * 20 + 100000 * 0.2 + 2000 * 5) / 1e6);
    expect(r.durationMs).toBe(300000);
  });

  it("keeps the lead's own turns apart from its sub-agents and skips synthetic placeholders", () => {
    const lines = [msg("a", "claude-opus-5-5", U({ output_tokens: 10 }), { side: false }), msg("b", "claude-opus-5-5", U({ output_tokens: 10 }), { side: true }), msg("c", "<synthetic>", U({}), { side: false })];
    const r = usageOf(lines, { sidechain: false });
    expect(r.turns).toBe(1);
    expect(r.priced).toBe(true);
  });
});

describe("classify", () => {
  it("reads the role and the issue or PR from the sub-agent's description", () => {
    expect(classify("Build Body goal header #44")).toEqual({ role: "developer", number: 44 });
    expect(classify("Review Goals screen PR #75")).toEqual({ role: "reviewer", number: 75 });
    expect(classify("Fix round on Today PR #57")).toEqual({ role: "debugger", number: 57 });
    expect(classify("Write M3 engine specs")).toEqual({ role: "spec-writer", number: undefined });
    expect(classify("Consolidate build status docs")).toEqual({ role: "lead", number: undefined });
  });

  it("reads Family Guardian's gate and architect descriptions (PR numbers without #)", () => {
    expect(classify("Build gate review PR 109")).toEqual({ role: "reviewer", number: 109 });
    expect(classify("Spec gate review PR 108")).toEqual({ role: "reviewer", number: 108 });
    expect(classify("Sonnet architect v2 replay #146")).toEqual({ role: "architect", number: 146 });
    expect(classify("E2E parent write flows #155")).toEqual({ role: "test-writer", number: 155 });
    expect(classify("Tests for server actions #154")).toEqual({ role: "test-writer", number: 154 });
    expect(classify("Build hostnames for #240")).toEqual({ role: "developer", number: 240 });
    expect(classify("Feature completion review M2 features")).toEqual({ role: "lead", number: undefined });
  });

  it("reads the factory-local-build skill's role names (PulsePath #67)", () => {
    expect(classify("Developer for goals-wiring #67")).toEqual({ role: "developer", number: 67 });
    expect(classify("Test writer for goals back guard #81")).toEqual({ role: "test-writer", number: 81 });
    expect(classify("Debugger for goals-wiring #67")).toEqual({ role: "debugger", number: 67 });
  });
});

describe("sessions and records from transcripts", () => {
  let root;
  const line = (o) => JSON.stringify(o) + "\n";
  const agent = (dir, session, id, description, brief, usage, agentType = "general-purpose") => {
    const sub = join(dir, session, "subagents");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, `agent-${id}.jsonl`), line({ type: "user", timestamp: "2026-12-01T09:00:00Z", message: { content: brief } }) + line(msg(`${id}-1`, "claude-opus-5-5", usage, { side: true })));
    writeFileSync(join(sub, `agent-${id}.meta.json`), JSON.stringify({ description, model: "claude-opus-5-5", agentType }));
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "usage-"));
    const p = join(root, "C--proj");
    mkdirSync(p);
    writeFileSync(join(p, "s1.jsonl"), line(msg("lead-1", "claude-opus-5-5", U({ output_tokens: 1000 }), { side: false, at: "2026-12-01T09:00:00Z" })));
    agent(p, "s1", "a1", "Build data-sync change", "Work in C:/Projects/pulsepath-wt/sync. Issue: #12", U({ output_tokens: 500 }));
    agent(p, "s1", "a2", "Review Today PR #57", "Review the PulsePath PR #57", U({ output_tokens: 200 }));
    writeFileSync(join(p, "s2.jsonl"), "");
    agent(p, "s2", "b1", "Spec gate rules per pack", "Clone pulsepath to calibrate", U({ output_tokens: 9 }));
    agent(p, "s2", "b2", "Port the factory", "ai-factory only", U({ output_tokens: 9 }));
    agent(p, "s2", "b3", "Docs", "ai-factory only", U({ output_tokens: 9 }));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("takes the role from the sub-agent's declared type before its description", () => {
    agent(join(root, "C--proj"), "s1", "a3", "Goals wiring #67", "PulsePath goals wiring", U({ output_tokens: 50 }), "developer");
    agent(join(root, "C--proj"), "s1", "a4", "Review goals wiring #67", "PulsePath review", U({ output_tokens: 50 }), "quality-reviewer");
    const [s] = sessionDirs("pulsepath", root);
    const byId = Object.fromEntries(collect(s, "pulsepath").map((r) => [r.runId, r.role]));
    expect(byId["local-a3"]).toBe("developer");
    expect(byId["local-a4"]).toBe("reviewer");
  });

  it("only counts sessions that mostly work on the repo", () => {
    expect(sessionDirs("pulsepath", root).map((s) => s.id)).toEqual(["s1"]);
  });

  it("attributes each sub-agent to its issue or PR, the issue from the brief when the description has none", () => {
    const [s] = sessionDirs("pulsepath", root);
    const recs = collect(s, "pulsepath");
    expect(recs.map((r) => [r.role, r.number, r.runId])).toEqual([
      ["developer", 12, "local-a1"],
      ["reviewer", 57, "local-a2"],
      ["lead", undefined, "local-lead-s1-2026-12-01"],
    ]);
    expect(metricsJson(recs[0], 12)).toMatchObject({ provider: "claude-local", cost_source: "api-equivalent", agent: "developer", number: 12, cost_usd: 0.01 });
  });

  it("posts each run once, updates a grown one and puts project-level work on the fallback issue", () => {
    const [s] = sessionDirs("pulsepath", root);
    const recs = collect(s, "pulsepath");
    const calls = [];
    const comments = { 12: [], 57: [{ id: 9, body: '<!-- factory-metrics {"run_id":"local-a2"} -->' }], 39: [] };
    const gh = (args, input) => {
      calls.push([args.join(" "), input]);
      const m = /issues\/(\d+)\/comments/.exec(args[1] ?? "");
      return m ? JSON.stringify(comments[m[1]] ?? []) : "";
    };
    const done = postUsage(recs, { repo: "o/p", fallback: 39, gh });
    expect(done.map((d) => d.split(":")[0])).toEqual(["posted #12", "updated #57", "posted #39"]);
    expect(calls.find(([a]) => a.startsWith("api -X PATCH"))[0]).toMatch(/repos\/o\/p\/issues\/comments\/9/);
    expect(postUsage(recs.slice(2), { repo: "o/p", gh })).toEqual(["skipped Lead session 2026-12-01: no issue or PR, and no --issue for project-level work"]);
  });
});
