import { describe, expect, it } from "vitest";
import { checksState, dropJobless, land, migrationClash, missingChecks, requiredChecks, runsState, landCandidates, landReady } from "./land.mjs";

const run = (status, conclusion) => ({ __typename: "CheckRun", status, conclusion });

describe("checksState", () => {
  it("reads check runs and status contexts", () => {
    expect(checksState([])).toBe("none");
    expect(checksState([run("COMPLETED", "SUCCESS"), run("COMPLETED", "SKIPPED"), { __typename: "StatusContext", state: "SUCCESS" }])).toBe("pass");
    expect(checksState([run("COMPLETED", "SUCCESS"), run("IN_PROGRESS", null)])).toBe("pending");
    expect(checksState([run("IN_PROGRESS", null), run("COMPLETED", "FAILURE")])).toBe("fail");
    expect(checksState([{ __typename: "StatusContext", state: "PENDING" }])).toBe("pending");
  });
});

// A fake gh: each `pr view` returns the next state; `api .../actions/runs` returns `runs`; other calls are recorded.
function fakeGh(states, runs = []) {
  const calls = [];
  let i = 0;
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args[1] === "view") return JSON.stringify({ state: "OPEN", isDraft: false, headRefName: "factory/2", labels: [], ...states[Math.min(i++, states.length - 1)] });
    if (args[0] === "api") return JSON.stringify({ workflow_runs: runs });
    return "";
  };
  return { gh, calls };
}
const opts = (gh) => ({ repo: "o/r", gh, sleep: async () => {}, log: () => {} });
const green = [run("COMPLETED", "SUCCESS")];

describe("land", () => {
  it("merges an up-to-date green PR at its head", async () => {
    const { gh, calls } = fakeGh([{ headRefOid: "aaa1111", mergeStateStatus: "CLEAN", statusCheckRollup: green }]);
    expect(await land(5, opts(gh))).toEqual({ ok: true, why: "PR #5 merged at aaa1111" });
    expect(calls.at(-1)).toBe("pr merge 5 --repo o/r --squash --delete-branch --match-head-commit aaa1111");
  });

  it("updates a PR behind main once, waits for the new head's checks, then merges that head", async () => {
    const { gh, calls } = fakeGh([
      { headRefOid: "old0000", mergeStateStatus: "BEHIND", statusCheckRollup: green },
      { headRefOid: "new1111", mergeStateStatus: "BLOCKED", statusCheckRollup: [] },
      { headRefOid: "new1111", mergeStateStatus: "BLOCKED", statusCheckRollup: [run("IN_PROGRESS", null)] },
      { headRefOid: "new1111", mergeStateStatus: "BEHIND", statusCheckRollup: green },
    ]);
    expect((await land(7, opts(gh))).ok).toBe(true);
    expect(calls.filter((c) => c.startsWith("pr update-branch"))).toHaveLength(1);
    expect(calls.at(-1)).toContain("--match-head-commit new1111");
  });

  it("stops without merging on a failed check, a conflict, a closed PR or a push during the checks", async () => {
    const cases = [
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [run("COMPLETED", "FAILURE")] }], /check failed/],
      [[{ headRefOid: "a", mergeStateStatus: "DIRTY", statusCheckRollup: green }], /conflicts with main/],
      [[{ state: "MERGED", headRefOid: "a", mergeStateStatus: "CLEAN" }], /is merged/],
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [run("QUEUED", null)] }, { headRefOid: "b", mergeStateStatus: "CLEAN", statusCheckRollup: green }], /someone pushed/],
    ];
    for (const [states, why] of cases) {
      const { gh, calls } = fakeGh(states);
      const r = await land(9, opts(gh));
      expect(r.ok).toBe(false);
      expect(r.why).toMatch(why);
      expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
    }
  });
});

const wf = (name, status, conclusion, created_at = "2026-12-09T05:00:00Z") => ({ name, status, conclusion, created_at });
const status = (context, state) => ({ __typename: "StatusContext", context, state });
const check = (workflowName, name, conclusion) => ({ __typename: "CheckRun", workflowName, name, status: "COMPLETED", conclusion });

describe("runsState", () => {
  it("judges the latest run of each workflow", () => {
    expect(runsState([])).toEqual({ state: "pass", names: [] });
    expect(runsState([wf("CI", "completed", "cancelled", "2026-12-09T04:00:00Z"), wf("CI", "completed", "success")]).state).toBe("pass");
    expect(runsState([wf("CI", "in_progress", null)])).toEqual({ state: "pending", names: ["CI"] });
    expect(runsState([wf("CI", "completed", "failure")])).toEqual({ state: "fail", names: ["CI"] });
  });

  it("reports runs that wait for approval, which never appear as checks", () => {
    expect(runsState([wf("CI", "completed", "success"), wf("Factory: security", "completed", "action_required"), wf("Deploy", "waiting", null)])).toEqual({ state: "approval", names: ["Factory: security", "Deploy"] });
  });
});

describe("requiredChecks and missingChecks", () => {
  it("needs factory/review on a risk-high build PR and the architect on a risk-high spec PR", () => {
    expect(requiredChecks({ labels: [{ name: "factory" }], headRefName: "factory/2" })).toEqual([]);
    expect(requiredChecks({ labels: [{ name: "risk:high" }], headRefName: "factory/2" }, ["security"])).toEqual(["security", "factory/review"]);
    expect(requiredChecks({ labels: [{ name: "risk-high" }], headRefName: "spec/2" })).toEqual(["factory/architect"]);
  });

  it("counts only passing checks whose name contains the requirement", () => {
    const rollup = [status("factory/review", "SUCCESS"), check("Factory 1: architect review", "architect / architect", "SKIPPED")];
    expect(missingChecks(rollup, ["factory/review", "architect", "security"])).toEqual(["architect", "security"]);
  });
});

describe("land on a risk-high PR (mycrm #22)", () => {
  it("does not merge while the PR's own runs wait for approval, even with factory/review green", async () => {
    const { gh, calls } = fakeGh(
      [{ headRefOid: "42cb457", mergeStateStatus: "CLEAN", labels: [{ name: "risk:high" }], statusCheckRollup: [status("factory/review", "SUCCESS"), check("CI", "check", "SUCCESS")] }],
      [wf("CI", "completed", "success"), wf("Factory: security", "completed", "action_required"), wf("Factory 1: architect review", "completed", "action_required")],
    );
    const r = await land(22, opts(gh));
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/wait for approval and have not run: Factory: security, Factory 1: architect review/);
    expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
  });

  it("does not merge a risk-high build PR without a passing factory/review", async () => {
    const { gh, calls } = fakeGh([{ headRefOid: "42cb457", mergeStateStatus: "CLEAN", labels: [{ name: "risk-high" }], statusCheckRollup: green }]);
    const r = await land(22, { ...opts(gh), startMinutes: -1 });
    expect(r).toMatchObject({ ok: false, why: expect.stringContaining("required check(s) did not pass on 42cb457: factory/review") });
    expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
  });

  it("merges once the review passed and every run finished green", async () => {
    const { gh, calls } = fakeGh(
      [{ headRefOid: "42cb457", mergeStateStatus: "CLEAN", labels: [{ name: "risk:high" }], statusCheckRollup: [status("factory/review", "SUCCESS"), ...green] }],
      [wf("CI", "completed", "success"), wf("Factory: security", "completed", "success")],
    );
    expect((await land(22, opts(gh))).ok).toBe(true);
    expect(calls.at(-1)).toContain("--match-head-commit 42cb457");
  });
});

describe("land and review verdicts (mycrm #33)", () => {
  it("refuses a PR the architect or reviewer asked to change, or that needs a human", async () => {
    for (const label of ["architect-changes-needed", "review-changes-needed", "needs-human"]) {
      const { gh, calls } = fakeGh([{ headRefOid: "a1", mergeStateStatus: "CLEAN", labels: [{ name: label }], statusCheckRollup: green }]);
      const r = await land(33, opts(gh));
      expect(r).toMatchObject({ ok: false, why: expect.stringContaining(label) });
      expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
    }
  });

  it("needs a passing factory/architect status on a risk-high spec PR; a green architect job is not enough", async () => {
    const job = check("Factory 1: architect review", "architect / architect", "SUCCESS");
    const failing = fakeGh([{ headRefOid: "a1", headRefName: "spec/7", mergeStateStatus: "CLEAN", labels: [{ name: "risk-high" }], statusCheckRollup: [job, status("factory/architect", "FAILURE")] }]);
    expect((await land(33, opts(failing.gh))).why).toMatch(/a check failed/);
    const missing = fakeGh([{ headRefOid: "a1", headRefName: "spec/7", mergeStateStatus: "CLEAN", labels: [{ name: "risk-high" }], statusCheckRollup: [job] }]);
    expect((await land(33, { ...opts(missing.gh), startMinutes: -1 })).why).toMatch(/required check\(s\) did not pass on a1: factory\/architect/);
    const ok = fakeGh([{ headRefOid: "a1", headRefName: "spec/7", mergeStateStatus: "CLEAN", labels: [{ name: "risk-high" }], statusCheckRollup: [job, status("factory/architect", "SUCCESS")] }]);
    expect((await land(33, opts(ok.gh))).ok).toBe(true);
  });
});


describe("landCandidates", () => {
  const green = [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }, { __typename: "StatusContext", context: "factory/review", state: "SUCCESS" }];
  const pr = (number, extra = {}) => ({ number, headRefName: `factory/${number}`, isDraft: false, labels: [], statusCheckRollup: green, ...extra });

  it("picks green factory build PRs without hold labels, oldest first", () => {
    const prs = [
      pr(9),
      pr(3),
      pr(4, { headRefName: "spec/4" }),
      pr(5, { isDraft: true }),
      pr(6, { labels: [{ name: "on-hold" }] }),
      pr(7, { labels: [{ name: "review-changes-needed" }] }),
      pr(8, { labels: [{ name: "needs-human" }] }),
      pr(10, { statusCheckRollup: [{ __typename: "CheckRun", name: "ci", status: "IN_PROGRESS", conclusion: null }] }),
      pr(11, { statusCheckRollup: [{ __typename: "StatusContext", context: "factory/review", state: "FAILURE" }] }),
      pr(12, { statusCheckRollup: [] }),
      pr(13, { statusCheckRollup: [{ __typename: "CheckRun", name: "ci", status: "IN_PROGRESS", conclusion: null }, { __typename: "StatusContext", context: "factory/review", state: "SUCCESS" }] }),
      pr(14, { statusCheckRollup: [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "FAILURE" }, { __typename: "StatusContext", context: "factory/review", state: "SUCCESS" }] }),
    ];
    expect(landCandidates(prs)).toEqual([3, 9, 13]);
  });

  it("takes spec PRs only with specs on and factory/architect passed", () => {
    const architect = (state) => ({ __typename: "StatusContext", context: "factory/architect", state });
    const ci = { __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" };
    const prs = [
      pr(20, { headRefName: "spec/20", statusCheckRollup: [ci, architect("SUCCESS")] }),
      pr(21, { headRefName: "spec/21", statusCheckRollup: [ci, architect("FAILURE")] }),
      pr(22, { headRefName: "spec/22", statusCheckRollup: [ci] }),
      pr(23, { headRefName: "spec/23", statusCheckRollup: [ci, architect("SUCCESS")], labels: [{ name: "architect-changes-needed" }] }),
      pr(24, { headRefName: "spec/24", statusCheckRollup: [{ ...ci, status: "IN_PROGRESS", conclusion: null }, architect("SUCCESS")] }),
      pr(3),
    ];
    expect(landCandidates(prs)).toEqual([3]);
    expect(landCandidates(prs, { specs: true })).toEqual([3, 20, 24]);
  });
});

describe("land and migration numbers", () => {
  it("does not merge a PR whose migration number main took after its checks ran (mycrm #236, #244)", async () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "api" && args[1].includes("/contents/")) return JSON.stringify([{ path: "db/0033_a.sql" }, { path: "db/0034_memory.sql" }]);
      if (args[0] === "api") return JSON.stringify({ workflow_runs: [] });
      if (args.includes("files")) return JSON.stringify({ files: [{ path: "db/0034_proposals.sql" }, { path: "src/a.ts" }] });
      return JSON.stringify({ state: "OPEN", isDraft: false, headRefName: "factory/2", baseRefName: "main", labels: [], headRefOid: "bbb2222", mergeStateStatus: "CLEAN", statusCheckRollup: green });
    };
    const r = await land(7, { repo: "o/r", gh, sleep: async () => {}, log: () => {}, migrations: "db" });
    expect(r.ok).toBe(false);
    expect(r.why).toContain("0034_proposals.sql -> 0035_proposals.sql");
    expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
  });

  it("merges when the PR's migrations are still above main's", () => {
    const gh = (args) => (args.includes("files") ? JSON.stringify({ files: [{ path: "db/0035_x.sql" }] }) : JSON.stringify([{ path: "db/0034_a.sql" }]));
    expect(migrationClash({ repo: "o/r", gh, pr: 7, dir: "db" })).toEqual([]);
  });
});

describe("land and phantom runs (mycrm, 10 Dec)", () => {
  const phantom = (name, id) => ({ id, name, event: "pull_request", status: "completed", conclusion: "failure", created_at: "2026-12-10T01:26:43Z", triggering_actor: { login: "github-actions[bot]" } });
  const ghWith = (runs, jobs) => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      if (args[1] === "view") return JSON.stringify({ state: "OPEN", isDraft: false, headRefName: "factory/297", labels: [], headRefOid: "386b3aa", mergeStateStatus: "CLEAN", statusCheckRollup: green });
      const id = args[1].match(/runs\/(\d+)\/jobs/)?.[1];
      if (id) {
        if (!(id in jobs)) throw new Error("HTTP 502");
        return JSON.stringify({ total_count: jobs[id] });
      }
      if (args[0] === "api") return JSON.stringify({ workflow_runs: runs });
      return "";
    };
    return { gh, calls };
  };

  it("merges past failed bot runs that have no jobs", async () => {
    const { gh, calls } = ghWith([wf("CI", "completed", "success"), phantom("Factory 4: AI review", 1), phantom("Factory: security", 2)], { 1: 0, 2: 0 });
    expect((await land(297, opts(gh))).ok).toBe(true);
    expect(calls.at(-1)).toContain("--match-head-commit 386b3aa");
  });

  it("still stops on a failed bot run with a job, or when its jobs cannot be read", async () => {
    for (const jobs of [{ 1: 1 }, {}]) {
      const { gh, calls } = ghWith([wf("CI", "completed", "success"), phantom("Factory 4: AI review", 1)], jobs);
      expect((await land(297, opts(gh))).why).toMatch(/workflow run\(s\) failed on 386b3aa: Factory 4: AI review/);
      expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
    }
  });

  const waiting = (name, id) => ({ ...phantom(name, id), status: "completed", conclusion: "action_required" });

  it("merges past waiting bot runs that have no jobs (a sync push by the workflow token)", async () => {
    const { gh, calls } = ghWith([wf("CI", "completed", "success"), waiting("Factory 4: AI review", 1), waiting("Factory: security", 2)], { 1: 0, 2: 0 });
    expect((await land(297, opts(gh))).ok).toBe(true);
    expect(calls.at(-1)).toContain("--match-head-commit 386b3aa");
  });

  it("counts the run dispatched after a waiting bot run", async () => {
    const later = { ...wf("Factory: security", "completed", "failure"), created_at: "2026-12-10T01:30:00Z" };
    const { gh } = ghWith([wf("CI", "completed", "success"), waiting("Factory: security", 2), later], { 2: 0 });
    expect((await land(297, opts(gh))).why).toMatch(/failed on 386b3aa: Factory: security/);
  });

  it("still waits for approval on a person's run, a bot run with a job, or unreadable jobs", async () => {
    const cases = [
      [[wf("CI", "completed", "success"), { ...waiting("Factory 4: AI review", 1), triggering_actor: { login: "someone" } }], { 1: 0 }],
      [[wf("CI", "completed", "success"), waiting("Factory 4: AI review", 1)], { 1: 1 }],
      [[wf("CI", "completed", "success"), waiting("Factory 4: AI review", 1)], {}],
    ];
    for (const [runs, jobs] of cases) {
      const { gh, calls } = ghWith(runs, jobs);
      expect((await land(297, opts(gh))).why).toMatch(/wait for approval/);
      expect(calls.some((c) => c.startsWith("pr merge"))).toBe(false);
    }
  });

  it("asks for jobs only for failed pull_request runs started by the bot", () => {
    const asked = [];
    const count = (id) => (asked.push(id), 0);
    const runs = [
      phantom("A", 1),
      { ...phantom("B", 2), triggering_actor: { login: "nhanquy-tran" } },
      { ...phantom("C", 3), event: "workflow_dispatch" },
      { ...phantom("D", 4), conclusion: "success" },
    ];
    expect(dropJobless(runs, count).map((r) => r.name)).toEqual(["B", "C", "D"]);
    expect(asked).toEqual([1]);
  });
});

describe("land: waiting or refused", () => {
  it("marks a PR that is only not ready yet as waiting", async () => {
    const cases = [
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [run("IN_PROGRESS", null)] }], { waitMinutes: -1 }, /still running/],
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [] }], { startMinutes: -1 }, /no checks started/],
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", labels: [{ name: "risk-high" }], statusCheckRollup: green }], { startMinutes: -1 }, /required check\(s\) did not pass/],
      [[{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [run("QUEUED", null)] }, { headRefOid: "b", mergeStateStatus: "CLEAN", statusCheckRollup: green }], {}, /someone pushed/],
      [[{ state: "MERGED", headRefOid: "a", mergeStateStatus: "CLEAN" }], {}, /is merged/],
    ];
    for (const [states, extra, why] of cases) {
      const { gh } = fakeGh(states);
      expect(await land(9, { ...opts(gh), ...extra })).toEqual({ ok: false, wait: true, why: expect.stringMatching(why) });
    }
    const approval = fakeGh([{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: green }], [wf("Factory: security", "completed", "action_required")]);
    expect(await land(9, opts(approval.gh))).toMatchObject({ ok: false, wait: true });
  });

  it("refuses on a conflict, a blocking label, a failed check or run, and a failed merge", async () => {
    const cases = [
      fakeGh([{ headRefOid: "a", mergeStateStatus: "DIRTY", statusCheckRollup: green }]),
      fakeGh([{ headRefOid: "a", mergeStateStatus: "CLEAN", labels: [{ name: "needs-human" }], statusCheckRollup: green }]),
      fakeGh([{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: [run("COMPLETED", "FAILURE")] }]),
      fakeGh([{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: green }], [wf("CI", "completed", "failure")]),
    ];
    for (const { gh } of cases) expect((await land(9, opts(gh))).wait).toBeUndefined();
    const { gh } = fakeGh([{ headRefOid: "a", mergeStateStatus: "CLEAN", statusCheckRollup: green }]);
    const failing = (args) => {
      if (args[1] === "merge") throw Object.assign(new Error("Command failed"), { stderr: "GraphQL: Head branch was modified\n" });
      return gh(args);
    };
    expect(await land(9, opts(failing))).toEqual({ ok: false, why: "PR #9: the merge failed (GraphQL: Head branch was modified)" });
  });
});

describe("landReady (auto-land, mycrm: 49 of 74 runs red)", () => {
  const green = [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
  const pr = (number, extra = {}) => ({ number, headRefName: `factory/${number}`, isDraft: false, labels: [], statusCheckRollup: green, ...extra });
  const quiet = () => {
    const lines = [];
    return { lines, log: (l) => lines.push(l) };
  };

  it("exits 0 when nothing is ready", async () => {
    const { lines, log } = quiet();
    expect(await landReady([pr(3, { isDraft: true })], { log, landPr: async () => ({ ok: true }) })).toBe(0);
    expect(lines).toEqual(["No factory PR is ready to land."]);
  });

  it("exits 0 when the candidates merged or are only waiting", async () => {
    const { lines, log } = quiet();
    const results = { 3: { ok: true, why: "PR #3 merged at a" }, 4: { ok: false, wait: true, why: "PR #4: checks still running after 45 minutes" } };
    expect(await landReady([pr(3), pr(4)], { log, landPr: async (n) => results[n] })).toBe(0);
    expect(lines.at(-1)).toBe("Merged 1, still waiting 1, refused 0.");
  });

  it("exits 1 on a refusal or an error, after trying every candidate", async () => {
    const { lines, log } = quiet();
    const tried = [];
    const landPr = async (n) => {
      tried.push(n);
      if (n === 4) throw new Error("gh: HTTP 502");
      return n === 3 ? { ok: false, why: "PR #3 conflicts with main" } : { ok: true, why: `PR #${n} merged` };
    };
    expect(await landReady([pr(3), pr(4), pr(5)], { log, landPr })).toBe(1);
    expect(tried).toEqual([3, 4, 5]);
    expect(lines).toContain("PR #4: gh: HTTP 502");
    expect(lines.at(-1)).toBe("Merged 1, still waiting 0, refused 2.");
  });

  it("adds the architect check for spec PRs", async () => {
    const architect = { __typename: "StatusContext", context: "factory/architect", state: "SUCCESS" };
    const seen = {};
    await landReady([pr(3), pr(4, { headRefName: "spec/4", statusCheckRollup: [...green, architect] })], { specs: true, require: ["security"], log: () => {}, landPr: async (n, req) => ((seen[n] = req), { ok: true }) });
    expect(seen).toEqual({ 3: ["security"], 4: ["security", "factory/architect"] });
  });
});
