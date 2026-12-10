import { describe, expect, it } from "vitest";
import { coveredBy, dependsOn, resolveDeps, laneLimits, laneOf, onClaude, parseRefs, plan, planSpecs, queueNote, stateOf, byUnblocking } from "./scheduler-rules.mjs";

const issue = (number, { deps = [], touches = [], lane = "web", claude = false } = {}) => ({ number, deps, touches, lane, claude });
const none = () => false;

describe("parseRefs and dependsOn", () => {
  it("reads Depends on from the issue and the proposal, without duplicates", () => {
    expect(parseRefs("Touches: a, b\n", "Touches")).toEqual(["a", "b"]);
    expect(parseRefs("Depends on: none\n", "Depends on")).toEqual([]);
    expect(dependsOn("Depends on: #4", "Depends on: #2, #4\nTouches: x")).toEqual([2, 4]);
  });
});

describe("laneOf", () => {
  it("puts migrations in the database lane, UI in the web lane, the rest in shared", () => {
    expect(laneOf("Touches: activities, supabase/migrations")).toBe("database");
    expect(laneOf("- `apps/web/src/components/x.tsx`")).toBe("web");
    expect(laneOf("- `packages/shared/src/quiz.ts`")).toBe("shared");
  });

  it("uses the app's web paths, so an Android feature module is UI work", () => {
    const web = "feature/|core/ui";
    expect(laneOf("Touches: feature/today", "supabase/migrations", web)).toBe("web");
    expect(laneOf("Touches: core/ui", "supabase/migrations", web)).toBe("web");
    expect(laneOf("Touches: data/local", "supabase/migrations", web)).toBe("shared");
  });
});

describe("laneLimits", () => {
  it("keeps one shared lane by default and lets an app open more", () => {
    expect(laneLimits(2)).toEqual({ database: 1, shared: 1, web: 2 });
    expect(laneLimits(3, 2)).toEqual({ database: 1, shared: 2, web: 3 });
  });

  it("starts two shared builds that touch different modules when two shared lanes are open", () => {
    const d = plan({
      ready: [issue(1, { lane: "shared", touches: ["data/local"] }), issue(2, { lane: "shared", touches: ["data/samsung"] })],
      busy: [],
      isDone: none,
      sharedLanes: 2,
    });
    expect(d.map((x) => x.start)).toEqual([true, true]);
  });
});

describe("plan", () => {
  it("holds Claude builds during a usage limit and keeps DeepSeek builds going", () => {
    const d = plan({ ready: [issue(1, { claude: true }), issue(2)], busy: [], isDone: none, claudePausedUntil: 1_765_303_600 });
    expect(d.map((x) => x.start)).toEqual([false, true]);
    expect(d[0].note).toBe("queued: Claude usage limit until 2025-12-09 18:06 UTC");
    expect(plan({ ready: [issue(1, { claude: true })], busy: [], isDone: none })[0].start).toBe(true);
  });

  it("allows ten builds at once when the lanes allow them", () => {
    const ready = Array.from({ length: 12 }, (_, i) => issue(i + 1, { lane: i % 2 ? "web" : "shared" }));
    const d = plan({ ready, busy: [], isDone: none, maxParallel: 10, webLanes: 5, sharedLanes: 5 });
    expect(d.filter((x) => x.start)).toHaveLength(10);
  });

  it("starts two independent web builds and a shared build together", () => {
    const d = plan({ ready: [issue(1), issue(2), issue(3, { lane: "shared" })], busy: [], isDone: none });
    expect(d.map((x) => x.start)).toEqual([true, true, true]);
  });

  it("keeps the parallel limit and a third web build waits for a lane", () => {
    const d = plan({ ready: [issue(1), issue(2), issue(3)], busy: [], isDone: none, maxParallel: 3 });
    expect(d.map((x) => x.note)).toEqual(["build started (web lane)", "build started (web lane)", "queued: web lane full"]);
    const capped = plan({ ready: [issue(1), issue(2, { lane: "shared" })], busy: [], isDone: none, maxParallel: 1 });
    expect(capped[1].note).toBe("queued: parallel limit");
  });

  it("waits for unmerged dependencies", () => {
    const d = plan({ ready: [issue(5, { deps: [3, 4] })], busy: [], isDone: (n) => n === 3 });
    expect(d[0]).toEqual({ number: 5, start: false, note: "waits for #4 to be merged" });
  });

  it("does not start a build that touches what another build or an unmerged PR changes", () => {
    const busy = [{ touches: ["linkup", "apps/web/src/linkup.ts"], lane: "web", running: false }];
    const d = plan({ ready: [issue(7, { touches: ["apps/web/src/linkup.ts"] }), issue(8, { touches: ["apps/web/src/quiz.ts"] })], busy, isDone: none });
    expect(d.map((x) => x.note)).toEqual(["waits: apps/web/src/linkup.ts is being changed by another build", "build started (web lane)"]);
  });

  it("lets two builds share the append-only i18n and index files", () => {
    const i18n = "packages/shared/src/i18n.ts";
    const d = plan({ ready: [issue(1, { touches: ["a", i18n] }), issue(2, { touches: ["b", i18n] })], busy: [], isDone: none, appendOnly: [i18n] });
    expect(d.map((x) => x.start)).toEqual([true, true]);
  });

  it("locks on files and modules, not on capability names", () => {
    const busy = [{ touches: ["records", "apps/web/src/Root.tsx", "app"], lane: "web", running: true }];
    const ready = [issue(1, { touches: ["records"] }), issue(2, { touches: ["apps/web/src/Root.tsx"] }), issue(3, { touches: ["app"] })];
    const d = plan({ ready, busy, isDone: none, maxParallel: 6, webLanes: 6, isModuleName: (t) => t === "app" });
    expect(d.map((x) => x.start)).toEqual([true, false, false]);
  });

  it("never locks the migrations folder: the lane and sync's renaming order migrations (mycrm #77, #119, #126)", () => {
    const m = "packages/db/migrations";
    const busy = [{ touches: [m, "packages/db/src/records.ts"], lane: "database", running: false }];
    const d = plan({ ready: [issue(1, { lane: "database", touches: [m] }), issue(2, { lane: "database", touches: [`${m}/0009_x.sql`] }), issue(3, { touches: ["packages/db/src/records.ts"] })], busy, isDone: none, migrations: m });
    expect(d.map((x) => x.start)).toEqual([true, false, false]);
    expect(d[1].note).toBe("queued: database lane full");
    expect(d[2].note).toMatch(/records\.ts/);
  });

  it("frees the database lane once a migration PR is open, and holds it while a database build runs", () => {
    const open = [{ touches: [], lane: "database", running: false }, { touches: [], lane: "web", running: false }];
    expect(plan({ ready: [issue(1, { lane: "database" }), issue(2)], busy: open, isDone: none }).map((x) => x.note))
      .toEqual(["build started (database lane)", "build started (web lane)"]);
    const running = [{ touches: [], lane: "database", running: true }];
    expect(plan({ ready: [issue(1, { lane: "database" })], busy: running, isDone: none })[0].note).toBe("queued: database lane full");
  });
});

describe("queueNote", () => {
  it("asks for more specs below the minimum", () => {
    expect(queueNote(6, 5)).toBe("Queue: 6 approved specs waiting (minimum 5).");
    expect(queueNote(2, 5)).toMatch(/Queue low: 2 approved specs waiting, minimum 5\. Approve 3 more specs/);
  });
});

describe("stateOf and coveredBy", () => {
  it("treats on-hold as the state even when ready is also set, else the first lifecycle label or new", () => {
    expect(stateOf(["bug", "ready", "on-hold", "autopilot"])).toBe("on-hold");
    expect(stateOf(["autopilot", "spec-review"])).toBe("spec-review");
    expect(stateOf(["autopilot"])).toBe("new");
  });

  it("finds an open or merged hand-made PR that closes the issue, and ignores factory PRs and mentions", () => {
    const pr = (over) => ({ number: 161, headRefName: "test/154-x", state: "OPEN", body: "Closes #154", ...over });
    expect(coveredBy(154, [pr({})])).toBe(161);
    expect(coveredBy(154, [pr({ state: "MERGED", body: "fixes #154" })])).toBe(161);
    expect(coveredBy(154, [pr({ headRefName: "spec/154" }), pr({ state: "CLOSED" }), pr({ body: "Follow-up to #154" }), pr({ body: "Closes #1540" })])).toBeNull();
  });
});

describe("planSpecs", () => {
  const ap = (number, { labels = ["autopilot"], deps = [] } = {}) => ({ number, labelNames: labels, deps });
  const known = (...issues) => new Map(issues.map((i) => [i.number, { state: i.state || "OPEN", labelNames: i.labels || [] }]));

  it("starts specs for new autopilot issues whose dependencies have approved specs", () => {
    const byNumber = known({ number: 1, labels: ["ready"] }, { number: 2, state: "CLOSED" });
    const d = planSpecs({ autopilot: [ap(5, { deps: [1, 2] })], byNumber });
    expect(d).toEqual([{ number: 5, start: true, note: "spec started" }]);
  });

  it("waits for dependency specs that are not approved yet", () => {
    const byNumber = known({ number: 3, labels: ["spec-review"] });
    expect(planSpecs({ autopilot: [ap(6, { deps: [3, 4] })], byNumber })[0]).toEqual({ number: 6, start: false, note: "waits for specs of #3, #4" });
  });

  it("counts running builds and started specs against the parallel limit", () => {
    const d = planSpecs({ autopilot: [ap(7), ap(8), ap(9)], byNumber: new Map(), running: 1, maxParallel: 3 });
    expect(d.map((x) => x.note)).toEqual(["spec started", "spec started", "queued: parallel limit"]);
  });

  it("leaves issues that already have a lifecycle label, are on hold or a hand-made PR closes", () => {
    const prs = [{ number: 40, headRefName: "fix/12", state: "OPEN", body: "Closes #12" }];
    const autopilot = [ap(10, { labels: ["autopilot", "ready"] }), ap(11, { labels: ["autopilot", "on-hold"] }), ap(12)];
    expect(planSpecs({ autopilot, byNumber: new Map(), prs })).toEqual([{ number: 12, start: false, note: "covered by PR #40: no factory work started" }]);
  });
});

describe("onClaude", () => {
  it("uses models.build_high for risky items only when it is set", () => {
    expect(onClaude({ risky: true, buildProvider: "deepseek", highProvider: "anthropic" })).toBe(true);
    expect(onClaude({ risky: false, buildProvider: "deepseek", highProvider: "anthropic" })).toBe(false);
    expect(onClaude({ risky: true, buildProvider: "deepseek", highProvider: "" })).toBe(false);
    expect(onClaude({ risky: false, buildProvider: "anthropic", highProvider: "" })).toBe(true);
  });
});

describe("plan without a change folder", () => {
  it("never starts an issue whose change was not found, and still starts the others", () => {
    const ready = [
      { number: 3, name: null, deps: [], touches: [], lane: "shared" },
      { number: 5, name: "us-0101-web-shell", deps: [], touches: ["apps/web/src"], lane: "web" },
    ];
    const d = plan({ ready, busy: [], isDone: () => true, maxParallel: 6, webLanes: 3, sharedLanes: 2 });
    expect(d[0]).toMatchObject({ number: 3, start: false, note: expect.stringContaining("no OpenSpec change found") });
    expect(d[1]).toMatchObject({ number: 5, start: true });
  });
});


describe("byUnblocking", () => {
  it("starts the issue that most open issues wait on, directly or not, then the oldest", () => {
    const graph = [
      { number: 2, deps: [1] }, { number: 3, deps: [2] }, { number: 4, deps: [2] },
      { number: 6, deps: [5] }, { number: 7, deps: [] }, { number: 8, deps: [8] },
    ];
    const ready = [{ number: 7 }, { number: 5 }, { number: 1 }, { number: 8 }];
    const out = byUnblocking(ready, graph);
    expect(out.map((r) => [r.number, r.unblocks])).toEqual([[1, 3], [5, 1], [7, 0], [8, 0]]);
  });
});

// mycrm #288 said "Depends on: #287, #313"; #313 was #287's spec PR. The scheduler only knows issues, so #313 never
// counted as merged and #288 waited 2.5 h until a person edited the dependency (10 Dec 2026, #70).
describe("resolveDeps", () => {
  const prs = [
    { number: 313, headRefName: "spec/287", state: "MERGED" },
    { number: 320, headRefName: "factory/290", state: "OPEN" },
    { number: 330, headRefName: "chore/tidy", state: "MERGED" },
    { number: 331, headRefName: "chore/open", state: "OPEN" },
  ];
  const isIssue = (n) => [287, 288, 290].includes(n);

  it("maps a spec or build PR to the issue it belongs to", () => {
    expect(resolveDeps([287, 313], prs, isIssue)).toEqual([287]);
    expect(resolveDeps([320], prs, isIssue)).toEqual([290]);
  });

  it("drops a merged PR of no issue, keeps an open one and unknown numbers", () => {
    expect(resolveDeps([330, 331, 999], prs, isIssue)).toEqual([331, 999]);
  });

  it("never makes an issue depend on itself", () => {
    expect(resolveDeps([313], prs, isIssue, 287)).toEqual([]);
  });

  it("with the plan, a dependency on a merged spec PR waits only for its issue", () => {
    const deps = resolveDeps(dependsOn("Depends on: #287, #313", null), prs, isIssue, 288);
    const [d] = plan({ ready: [issue(288, { deps, touches: ["a.ts"] })], busy: [], isDone: (n) => n === 287, maxParallel: 3 });
    expect(d.start).toBe(true);
  });
});
