import { describe, expect, it } from "vitest";
import { fetchLogs, fetchRepo, report } from "./wait-times.mjs";

const page = (key, nodes, next) => ({ [key]: { nodes, pageInfo: { hasNextPage: Boolean(next), endCursor: next || null } } });
const body = (at, note) => `Updated: ${at} · running builds: 0 of 8\n\n| Issue | Title | Lane | Scheduler note |\n|---|---|---|---|\n| #5 | t | web | ${note} |`;

describe("fetchRepo", () => {
  it("pages issues and PRs and reads the Factory state issue and the scheduler runs", () => {
    const calls = [];
    const graphql = (query, vars) => {
      calls.push(vars.cursor ?? null);
      if (query.includes("userContentEdits")) return { issues: { nodes: [{ body: "b", userContentEdits: { nodes: [] } }] } };
      if (query.includes("pullRequests")) return page("pullRequests", [{ number: 9 }]);
      return vars.cursor ? page("issues", [{ number: 1 }]) : page("issues", [{ number: 2 }], "c1");
    };
    const data = fetchRepo("o/r", { graphql, runs: () => [{ id: 1, at: "2026-12-09T10:00:00Z" }] });
    expect(data.issues.map((i) => i.number)).toEqual([2, 1]);
    expect(data.prs).toEqual([{ number: 9 }]);
    expect(data.stateIssue.body).toBe("b");
    expect(data.runs).toHaveLength(1);
    expect(calls).toEqual([null, "c1", null, null]);
  });
});

describe("fetchLogs", () => {
  it("reads logs only for runs without a kept edit and keeps only the state lines", () => {
    const data = {
      stateIssue: { body: body("2026-12-09T10:00:30.000Z", "queued: parallel limit"), userContentEdits: { nodes: [] } },
      runs: [{ id: 1, at: "2026-12-09T10:00:00Z" }, { id: 2, at: "2026-12-09T11:00:00Z" }],
    };
    const read = [];
    const logs = fetchLogs("o/r", data, { log: (repo, id) => { read.push(id); return `x\tSetup\t2026-12-09T11:00:01Z noise\n${body("2026-12-09T11:00:20.000Z", "waits for #3 to be merged").split("\n").map((l) => `s\tSchedule\t2026-12-09T11:00:20.1Z ${l}`).join("\n")}`; } });
    expect(read).toEqual([2]);
    expect(logs[0]).not.toContain("noise");
    expect(logs[0]).toContain("waits for #3 to be merged");
  });
});

describe("report", () => {
  it("prints the steps and the queue causes, largest first", () => {
    const H = 3600000;
    const b = {
      rows: [{ steps: { specWrite: H, specGate: null, approval: null, queue: 3 * H, build: null, buildGate: null }, longest: "dependency" }],
      totals: { specWrite: H, specGate: 0, approval: 0, queue: 3 * H, build: 0, buildGate: 0 },
      causes: { "file lock": H, dependency: 2 * H },
      covered: { runs: 4, withNotes: 2 },
    };
    const out = report(b);
    expect(out).toContain("| Queue (ready to build start) | 1 | 3.0 h | 3.0 h |");
    expect(out.indexOf("| dependency | 2.0 h | 67 % | 1 |")).toBeLessThan(out.indexOf("| file lock | 1.0 h | 33 % | 0 |"));
  });
});
