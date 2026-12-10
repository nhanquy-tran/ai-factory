import { describe, expect, it } from "vitest";
import { fetchRepo, firstPass, report } from "./first-pass.mjs";

const node = (number, headRefName, mergedAt, comments = []) => ({
  number, title: `t${number}`, headRefName, mergedAt, mergeCommit: { oid: `m${number}` }, labels: { nodes: [] }, timelineItems: { nodes: [] },
  commits: { nodes: [] }, comments: { nodes: comments },
});
const metric = (agent, model, at) => ({ author: { login: "github-actions" }, authorAssociation: "NONE", createdAt: at, body: `<!-- factory-metrics {"agent":"${agent}","model":"${model}","at":"${at}"} -->` });

function fakeGraphql(pages) {
  const calls = [];
  const fn = (query, vars) => {
    calls.push({ query, vars });
    if (query.includes("pullRequests")) {
      const i = vars.cursor ? Number(vars.cursor) : 0;
      return { pullRequests: { nodes: pages[i], pageInfo: { hasNextPage: i + 1 < pages.length, endCursor: String(i + 1) } } };
    }
    if (query.includes("defaultBranchRef")) {
      return { defaultBranchRef: { target: { history: { nodes: [{ committedDate: "2026-11-01T00:00:00Z", message: "Revert \"t2 (#2)\"\n\nThis reverts commit m2." }], pageInfo: { hasNextPage: true, endCursor: "x" } } } } };
    }
    return { i10: { comments: { nodes: [metric("developer", "sonnet", "2026-12-01T00:00:00Z")] } }, i20: { comments: { nodes: [metric("developer", "deepseek", "2026-12-01T00:00:00Z"), metric("debugger", "deepseek", "2026-12-01T00:10:00Z")] } } };
  };
  return { fn, calls };
}

describe("fetchRepo and firstPass", () => {
  it("pages merged PRs, reads only build issues' comments, stops the main history before the oldest merge", () => {
    const g = fakeGraphql([
      [node(1, "factory/10", "2026-12-02T00:00:00Z"), node(3, "spec/10", "2026-12-01T00:00:00Z")],
      [node(2, "factory/20", "2026-12-02T00:00:00Z")],
    ]);
    const data = fetchRepo("o/r", { limit: 50, graphql: g.fn });
    expect(data.prs.map((p) => p.number)).toEqual([1, 3, 2]);
    const issueCalls = g.calls.filter((c) => c.query.includes("issue(number"));
    expect(issueCalls).toHaveLength(1);
    expect(issueCalls[0].query).not.toContain("i3:");
    expect(g.calls.filter((c) => c.query.includes("defaultBranchRef"))).toHaveLength(1);

    const results = firstPass(data);
    expect(results.map((r) => [r.number, r.model, r.firstPass, r.reasons])).toEqual([
      [1, "sonnet", true, []],
      [2, "deepseek", false, ["debugger", "reverted"]],
    ]);
    expect(report(results)).toContain("| sonnet | 1 | 1 | 100 % | none |");
    expect(report(results)).toContain("| deepseek | 1 | 0 | 0 % | debugger 1, reverted 1 |");
  });

  it("stops at the limit", () => {
    const g = fakeGraphql([[node(1, "factory/10", "2026-12-02T00:00:00Z")], [node(2, "factory/20", "2026-12-02T00:00:00Z")]]);
    expect(fetchRepo("o/r", { limit: 1, graphql: g.fn }).prs).toHaveLength(1);
    expect(g.calls[0].vars.first).toBe(1);
  });
});
