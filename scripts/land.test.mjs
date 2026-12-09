import { describe, expect, it } from "vitest";
import { checksState, land } from "./land.mjs";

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

// A fake gh: each `pr view` returns the next state; other calls are recorded.
function fakeGh(states) {
  const calls = [];
  let i = 0;
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args[1] === "view") return JSON.stringify({ state: "OPEN", isDraft: false, ...states[Math.min(i++, states.length - 1)] });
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
