import { describe, expect, it } from "vitest";
import { dependsOn, laneOf, parseRefs, plan, queueNote } from "./scheduler-rules.mjs";

const issue = (number, { deps = [], touches = [], lane = "web" } = {}) => ({ number, deps, touches, lane });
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
});

describe("plan", () => {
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
    const busy = [{ touches: ["linkup"], lane: "web", running: false }];
    const d = plan({ ready: [issue(7, { touches: ["linkup"] }), issue(8, { touches: ["quiz"] })], busy, isDone: none });
    expect(d.map((x) => x.note)).toEqual(["waits: linkup is being changed by another build", "build started (web lane)"]);
  });

  it("lets two builds share the append-only i18n and index files", () => {
    const i18n = "packages/shared/src/i18n.ts";
    const d = plan({ ready: [issue(1, { touches: ["a", i18n] }), issue(2, { touches: ["b", i18n] })], busy: [], isDone: none, appendOnly: [i18n] });
    expect(d.map((x) => x.start)).toEqual([true, true]);
  });

  it("holds the database lane until a migration PR is merged, but frees a web lane when its build ends", () => {
    const busy = [
      { touches: [], lane: "database", running: false },
      { touches: [], lane: "web", running: false },
    ];
    const d = plan({ ready: [issue(1, { lane: "database" }), issue(2), issue(3)], busy, isDone: none });
    expect(d.map((x) => x.note)).toEqual(["queued: database lane full", "build started (web lane)", "build started (web lane)"]);
  });
});

describe("queueNote", () => {
  it("asks for more specs below the minimum", () => {
    expect(queueNote(6, 5)).toBe("Queue: 6 approved specs waiting (minimum 5).");
    expect(queueNote(2, 5)).toMatch(/Queue low: 2 approved specs waiting, minimum 5\. Approve 3 more specs/);
  });
});
