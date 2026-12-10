import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mod = { exports: {} };
new Function("module", readFileSync(new URL("./first-pass-core.js", import.meta.url), "utf8"))(mod);
const { issuesQuery, buildIssue, classify, rateByModel, buildModel, metricsOf } = mod.exports;

const bot = (body, createdAt) => ({ author: { login: "github-actions" }, authorAssociation: "CONTRIBUTOR", body, createdAt });
const owner = (body, createdAt) => ({ author: { login: "owner" }, authorAssociation: "OWNER", body, createdAt });
const stranger = (body, createdAt) => ({ author: { login: "someone" }, authorAssociation: "NONE", body, createdAt });
const commit = (committedDate, messageHeadline, parents = 1) => ({ commit: { committedDate, messageHeadline, parents: { totalCount: parents } } });
const metric = (agent, model, at) => bot(`Factory metrics\n\n<!-- factory-metrics ${JSON.stringify({ agent, model, provider: "x", at })} -->`, at);
const verdict = (v, at) => bot(`Review stage 1\n<!-- factory-review {"verdict":"${v}","high":1,"medium":0,"low":0} -->`, at);
const pr = (over = {}) => ({
  number: 40, title: "feat: thing (#12)", headRefName: "factory/12", mergedAt: "2026-12-01T12:00:00Z", mergeCommit: { oid: "abc123" },
  labels: { nodes: [{ name: "factory" }] }, timelineItems: { nodes: [] },
  commits: { nodes: [commit("2026-12-01T10:00:00Z", "test: scenarios (#12)"), commit("2026-12-01T10:10:00Z", "feat: thing (#12)")] },
  comments: { nodes: [verdict("looks-good", "2026-12-01T10:20:00Z")] },
  ...over,
});
const issue = [metric("test-writer", "deepseek-v4-pro", "2026-12-01T10:00:00Z"), metric("developer", "deepseek-v4-pro", "2026-12-01T10:10:00Z")];

describe("buildIssue", () => {
  it("reads factory/<n> and gated local builds, nothing else", () => {
    expect(buildIssue(pr())).toBe(12);
    expect(buildIssue(pr({ headRefName: "spec/12" }))).toBeNull();
    expect(buildIssue(pr({ headRefName: "fix/288-depends" }))).toBeNull();
    expect(buildIssue(pr({ headRefName: "feat/31-today", comments: { nodes: [owner('<!-- factory-gates {"runs":1} -->', "2026-12-01T10:00:00Z")] } }))).toBe(31);
  });
});

describe("classify", () => {
  it("is first pass when nothing reworked the build", () => {
    expect(classify(pr(), issue)).toMatchObject({ number: 40, issue: 12, model: "deepseek-v4-pro", firstPass: true, reasons: [] });
  });

  it("counts a changes-needed review followed by a fix commit", () => {
    const p = pr({
      comments: { nodes: [verdict("changes-needed", "2026-12-01T10:20:00Z"), verdict("looks-good", "2026-12-01T11:00:00Z")] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "fix: review finding")] },
    });
    expect(classify(p, issue).reasons).toEqual(["review fix round"]);
  });

  it("reads the verdict line of older reviews without the marker", () => {
    const p = pr({
      comments: { nodes: [bot("Verdict: **changes needed**\n1. a finding", "2026-12-01T10:20:00Z")] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "fix: review finding")] },
    });
    expect(classify(p, issue).reasons).toEqual(["review fix round"]);
  });

  it("does not count a changes-needed review that only merges from main or a re-review followed", () => {
    const p = pr({
      comments: { nodes: [verdict("changes-needed", "2026-12-01T10:20:00Z"), verdict("looks-good", "2026-12-01T10:30:00Z")] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "Merge remote-tracking branch 'origin/main' into factory/12", 2),
        commit("2026-12-01T10:41:00Z", "chore: renumber migrations above main"), commit("2026-12-01T10:42:00Z", "chore: re-run CI from the owner")] },
    });
    expect(classify(p, issue).firstPass).toBe(true);
  });

  it("ignores verdicts that are not from the factory bot", () => {
    const p = pr({
      comments: { nodes: [owner('<!-- factory-review {"verdict":"changes-needed"} -->', "2026-12-01T10:20:00Z")] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "fix: x")] },
    });
    expect(classify(p, issue).firstPass).toBe(true);
  });

  it("counts the review-changes-needed label followed by a commit", () => {
    const p = pr({
      timelineItems: { nodes: [{ createdAt: "2026-12-01T10:20:00Z", label: { name: "review-changes-needed" } }] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "fix: x")] },
    });
    expect(classify(p, issue).reasons).toEqual(["review fix round"]);
  });

  it("counts a gate comment that accepts a finding or reports a fix, not an approval or another author", () => {
    const gate = (text, who = owner) => classify(pr({ comments: { nodes: [who(text, "2026-12-01T11:00:00Z")] } }), issue).reasons;
    expect(gate("Gate (Claude): the medium is right. The panel now sends on Enter.")).toEqual(["gate fix"]);
    expect(gate('Gate (Claude): the high "registers twice" is fixed: the duplicate is removed')).toEqual(["gate fix"]);
    expect(gate("Gate (Claude): every gate passed and the AI review has no high or medium finding; merged (D14).")).toEqual([]);
    expect(gate("Gate (Claude): finding settled; the test matches its scenario.")).toEqual([]);
    expect(gate("Gate (Claude): the medium is right, fixed.", stranger)).toEqual([]);
  });

  it("counts labels applied at any time, even when removed later", () => {
    const p = pr({ timelineItems: { nodes: [{ createdAt: "2026-12-01T10:30:00Z", label: { name: "test-arbitrated" } }, { createdAt: "2026-12-01T11:30:00Z", label: { name: "review-overruled" } }] } });
    expect(classify(p, issue).reasons).toEqual(["review-overruled", "test-arbitrated"]);
  });

  it("counts a debugger run before the merge, on the issue or the PR", () => {
    expect(classify(pr(), [...issue, metric("debugger", "deepseek-v4-pro", "2026-12-01T10:05:00Z")]).reasons).toEqual(["debugger"]);
    expect(classify(pr(), [...issue, metric("debugger", "deepseek-v4-pro", "2026-12-02T10:05:00Z")]).firstPass).toBe(true);
  });

  it("counts a later revert on main, by merge commit or by PR number", () => {
    expect(classify(pr(), issue, [{ message: "Revert \"feat: thing (#12) (#40)\"\n\nThis reverts commit abc123." }]).reasons).toEqual(["reverted"]);
    expect(classify(pr({ mergeCommit: null }), issue, [{ message: "Revert \"feat: thing (#12) (#40)\" (#44)" }]).reasons).toEqual(["reverted"]);
    expect(classify(pr(), issue, [{ message: "feat: other (#41)" }, { message: "Revert \"feat: other (#41)\"" }]).firstPass).toBe(true);
  });

  it("lists every reason that applies", () => {
    const p = pr({
      comments: { nodes: [verdict("changes-needed", "2026-12-01T10:20:00Z"), owner("Gate (Claude): the medium is right; fixed.", "2026-12-01T10:50:00Z")] },
      commits: { nodes: [...pr().commits.nodes, commit("2026-12-01T10:40:00Z", "fix: x")] },
      timelineItems: { nodes: [{ createdAt: "2026-12-01T10:30:00Z", label: { name: "test-arbitrated" } }] },
    });
    expect(classify(p, [...issue, metric("debugger", "m", "2026-12-01T10:05:00Z")]).reasons).toEqual(["review fix round", "gate fix", "test-arbitrated", "debugger"]);
  });
});

describe("buildModel", () => {
  it("takes the newest developer run before the merge, then the test writer, else unknown", () => {
    const ms = metricsOf([metric("developer", "old", "2026-12-01T09:00:00Z"), metric("developer", "new", "2026-12-01T10:00:00Z"), metric("developer", "after", "2026-12-02T10:00:00Z")]);
    expect(buildModel(ms, "2026-12-01T12:00:00Z")).toBe("new");
    expect(buildModel(metricsOf([metric("test-writer", "tw", "2026-12-01T09:00:00Z")]), "2026-12-01T12:00:00Z")).toBe("tw");
    expect(buildModel([], "2026-12-01T12:00:00Z")).toBe("unknown");
  });

  it("ignores metrics comments from untrusted authors", () => {
    const fake = stranger(`<!-- factory-metrics ${JSON.stringify({ agent: "developer", model: "fake" })} -->`, "2026-12-01T09:00:00Z");
    expect(metricsOf([fake])).toEqual([]);
  });
});

describe("rateByModel", () => {
  it("groups by model with the rate and reason counts, most PRs first", () => {
    const rows = rateByModel([
      { model: "a", firstPass: true, reasons: [] },
      { model: "b", firstPass: false, reasons: ["debugger"] },
      { model: "b", firstPass: true, reasons: [] },
      { model: "b", firstPass: false, reasons: ["debugger", "gate fix"] },
    ]);
    expect(rows).toEqual([
      { model: "b", prs: 3, firstPass: 1, rate: 1 / 3, reasons: { debugger: 2, "gate fix": 1 } },
      { model: "a", prs: 1, firstPass: 1, rate: 1, reasons: {} },
    ]);
  });
});

describe("issuesQuery", () => {
  it("aliases one issue per number and only takes numbers", () => {
    const q = issuesQuery([12, "13"]);
    expect(q).toContain("i12: issue(number: 12)");
    expect(q).toContain("i13: issue(number: 13)");
  });
});
