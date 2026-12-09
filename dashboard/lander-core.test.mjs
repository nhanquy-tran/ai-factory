import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mod = { exports: {} };
new Function("module", readFileSync(new URL("./lander-core.js", import.meta.url), "utf8"))(mod);
const { checksOf, checksFromRollup, landSpecsOn, classify, landerView } = mod.exports;

const ok = (name) => ({ name, state: "success" });
const running = (name) => ({ name, state: "pending" });
const bad = (name) => ({ name, state: "failure" });
const pr = (number, extra = {}) => ({ number, headRefName: `factory/${number}`, draft: false, labels: [], checks: [ok("ci"), ok("factory/review")], ...extra });

describe("checksOf", () => {
  it("maps statuses and check runs to success, pending or failure", () => {
    const statuses = [{ context: "factory/review", state: "success" }, { context: "factory/architect", state: "pending" }, { context: "x", state: "error" }];
    const runs = [
      { name: "ci", status: "completed", conclusion: "success" },
      { name: "e2e", status: "in_progress", conclusion: null },
      { name: "security", status: "completed", conclusion: "failure" },
      { name: "docs", status: "completed", conclusion: "skipped" },
    ];
    expect(checksOf(statuses, runs).map((c) => `${c.name}:${c.state}`)).toEqual([
      "factory/review:success", "factory/architect:pending", "x:failure", "ci:success", "e2e:pending", "security:failure", "docs:success",
    ]);
  });
});

describe("classify", () => {
  it("follows land --ready: green, or review passed with checks running, is ready", () => {
    expect(classify(pr(1)).lane).toBe("ready");
    expect(classify(pr(2, { checks: [running("ci"), ok("factory/review")] }))).toEqual({ lane: "ready", why: "AI review passed; land waits for ci" });
  });

  it("waits for the AI review", () => {
    expect(classify(pr(3, { checks: [running("ci"), running("factory/review")] })).lane).toBe("waiting");
    expect(classify(pr(4, { checks: [running("ci")] })).why).toBe("waiting for the AI review; running: ci");
    expect(classify(pr(5, { checks: [] })).why).toBe("no checks yet");
  });

  it("blocks on hold labels, drafts and failed checks", () => {
    expect(classify(pr(6, { labels: [{ name: "needs-human" }, { name: "factory" }] }))).toEqual({ lane: "blocked", why: "label needs-human" });
    expect(classify(pr(7, { draft: true })).why).toBe("draft");
    expect(classify(pr(8, { checks: [bad("security"), ok("factory/review")] })).why).toBe("failed: security");
  });
});

describe("landerView", () => {
  const prs = [pr(9), pr(3), pr(4, { checks: [running("ci")] }), pr(5, { labels: ["on-hold"] }), { ...pr(6), headRefName: "spec/6" }];

  it("puts the oldest ready PR in the lander while a land run is in progress", () => {
    const v = landerView(prs, [{ status: "in_progress" }, { status: "completed", conclusion: "success" }]);
    expect(v.landing.number).toBe(3);
    expect(v.queue.map((p) => p.number)).toEqual([9]);
    expect(v.waiting.map((p) => p.number)).toEqual([4]);
    expect(v.blocked.map((p) => p.number)).toEqual([5]);
    expect(v.last.conclusion).toBe("success");
  });

  it("queues every ready PR when no land run is active, and ignores spec PRs", () => {
    const v = landerView(prs, [{ status: "completed", conclusion: "skipped" }]);
    expect(v.landing).toBeNull();
    expect(v.queue.map((p) => p.number)).toEqual([3, 9]);
  });
});

describe("spec PRs (land.specs)", () => {
  const spec = (number, checks) => ({ number, headRefName: `spec/${number}`, draft: false, labels: [], checks });

  it("are ready once the architect review passed, and wait for it otherwise", () => {
    expect(classify(spec(30, [ok("factory/architect")])).lane).toBe("ready");
    expect(classify(spec(31, [ok("ci")]))).toEqual({ lane: "waiting", why: "waiting for the architect review" });
    expect(classify(spec(32, [running("ci"), ok("factory/architect")])).why).toBe("architect review passed; land waits for ci");
  });

  it("join the view only with specs on", () => {
    const prs = [spec(30, [ok("factory/architect")]), pr(3)];
    expect(landerView(prs, []).queue.map((p) => p.number)).toEqual([3]);
    expect(landerView(prs, [], { specs: true }).queue.map((p) => p.number)).toEqual([3, 30]);
  });

  it("reads land.specs from the config, block or inline", () => {
    expect(landSpecsOn("features:\n  auto_land: true\nland:\n  require: [security]\n  specs: true\n")).toBe(true);
    expect(landSpecsOn("land: { require: [security], specs: true }\n")).toBe(true);
    expect(landSpecsOn("land:\n  specs: false\nother:\n  specs: true\n")).toBe(false);
    expect(landSpecsOn("")).toBe(false);
  });
});

describe("checksFromRollup", () => {
  it("maps GraphQL check runs and statuses", () => {
    const nodes = [
      { __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" },
      { __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", conclusion: null },
      { __typename: "CheckRun", name: "sec", status: "COMPLETED", conclusion: "FAILURE" },
      { __typename: "StatusContext", context: "factory/review", state: "PENDING" },
      { __typename: "StatusContext", context: "factory/architect", state: "SUCCESS" },
    ];
    expect(checksFromRollup(nodes).map((c) => `${c.name}:${c.state}`)).toEqual(["ci:success", "e2e:pending", "sec:failure", "factory/review:pending", "factory/architect:success"]);
  });
});
