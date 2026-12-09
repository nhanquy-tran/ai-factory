import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MARKER, evaluate, goldenFindings, parseGolden, report } from "./eval-gate.mjs";

const c = (suite, id, runs, tags = []) => ({ suite, id, runs, tags });

describe("evaluate", () => {
  it("counts a case as passing only when every run passes (pass^k)", () => {
    const r = evaluate({ cases: [c("x", "1", [true, true, true]), c("x", "2", [true, false, true])] }, { minPass: 0.5 });
    expect(r.ok).toBe(true);
    expect(r.rows).toEqual([{ suite: "x", pass: 1, total: 2, rate: 0.5, min: 0.5, failing: ["2"] }]);
  });

  it("fails a suite below its minimum, with per-suite minimums over the default", () => {
    const results = { cases: [c("extraction", "1", [true]), c("extraction", "2", [false]), c("summary", "3", [true])] };
    const r = evaluate(results, { minPass: 0.4, suites: { extraction: 0.9 } });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(["suite extraction: 1/2 pass^k (50%), below 90%"]);
  });

  it("fails a must-pass tag on any failing run, a configured suite with no cases, and an empty result", () => {
    const r = evaluate({ cases: [c("x", "inj-1", [true, true, false], ["injection"]), ...Array.from({ length: 20 }, (_, i) => c("x", `ok-${i}`, [true]))] }, { minPass: 0.9, suites: { safety: 1 }, mustPassTags: ["injection"] });
    expect(r.problems).toEqual(["suite safety: no cases ran", "x/inj-1: tagged injection, must pass every run"]);
    expect(evaluate({ cases: [] }).problems).toEqual(["the eval command wrote no cases"]);
    expect(evaluate({ cases: [{ suite: "x", id: "no-runs", runs: [] }] }, { minPass: 1 }).ok).toBe(false);
  });

  it("reports with the marker", () => {
    const text = report(evaluate({ cases: [c("x", "1", [true])] }), { mode: "live", runs: 3, runUrl: "https://example.com/r" });
    expect(text.startsWith(MARKER)).toBe(true);
    expect(text).toContain("**AI evals: pass** (live, 3 run(s) per case)");
    expect(text).toContain("| x | 1/1 | 100% | 90% |  |");
  });
});

describe("golden set", () => {
  const golden = (lines) => parseGolden([{ path: "g.jsonl", text: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" }]);

  it("allows new cases and key order changes", () => {
    const base = golden([{ id: "a", input: "hi", expect: { name: "Ann" } }]);
    const head = golden([{ expect: { name: "Ann" }, input: "hi", id: "a" }, { id: "b", input: "new" }]);
    expect(goldenFindings(base, head)).toEqual([]);
  });

  it("finds removed and changed cases, duplicates and bad lines", () => {
    const base = golden([{ id: "a", expect: 1 }, { id: "b", expect: 2 }]);
    const head = parseGolden([{ path: "g.jsonl", text: '{"id":"a","expect":9}\n{"id":"a","expect":9}\nnot json\n{"x":1}\n' }]);
    expect(goldenFindings(base, head)).toEqual([
      "g.jsonl:2: duplicate id a",
      "g.jsonl:3: not JSON",
      'g.jsonl:4: a case needs a string "id"',
      "golden case a was changed",
      "golden case b was removed",
    ]);
  });
});

describe("eval-gate.mjs golden on a repo", { timeout: 30_000 }, () => {
  let root;
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
  const script = join(import.meta.dirname, "eval-gate.mjs");
  const run = () => {
    try {
      return { code: 0, out: execFileSync("node", [script, "golden", "main"], { cwd: root, encoding: "utf8" }) };
    } catch (e) {
      return { code: e.status, out: e.stdout };
    }
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "eval-gate-"));
    git("init", "-q", "-b", "main");
    mkdirSync(join(root, "evals/golden"), { recursive: true });
    writeFileSync(join(root, "evals/golden/mail.jsonl"), '{"id":"m1","expect":"a"}\n{"id":"m2","expect":"b"}\n');
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "golden");
    git("checkout", "-qb", "pr");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("passes a grown set and fails a removed case", () => {
    writeFileSync(join(root, "evals/golden/mail.jsonl"), '{"id":"m1","expect":"a"}\n{"id":"m2","expect":"b"}\n{"id":"m3","expect":"c"}\n');
    expect(run()).toMatchObject({ code: 0, out: expect.stringContaining("3 case(s)") });
    writeFileSync(join(root, "evals/golden/mail.jsonl"), '{"id":"m1","expect":"a"}\n');
    expect(run()).toMatchObject({ code: 1, out: expect.stringContaining("golden case m2 was removed") });
  });
});
