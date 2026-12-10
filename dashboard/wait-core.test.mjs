import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mod = { exports: {} };
new Function("module", readFileSync(new URL("./wait-core.js", import.meta.url), "utf8"))(mod);
const { milestones, stepTimes, parseState, fromLog, snapshots, runPoints, causeOf, queueCauses, breakdown } = mod.exports;

const T = (hhmm) => `2026-12-09T${hhmm}:00Z`;
const ms = (hhmm) => Date.parse(T(hhmm));
const MIN = 60000;
const label = (name, hhmm) => ({ createdAt: T(hhmm), label: { name } });
const issue = (number, events, over = {}) => ({ number, title: `issue ${number}`, body: "", createdAt: T("09:00"), closedAt: null, labels: { nodes: [] }, timelineItems: { nodes: events }, ...over });
const pr = (number, headRefName, createdAt, mergedAt) => ({ number, headRefName, createdAt: T(createdAt), mergedAt: mergedAt ? T(mergedAt) : null });
const state = (hhmm, rows) => [
  "Factory state, written by the scheduler.",
  "",
  `Updated: ${T(hhmm).replace("Z", ".000Z")} · running builds: 1 of 8`,
  "",
  "| Issue | Title | Lane | Scheduler note |",
  "|---|---|---|---|",
  ...rows.map(([n, note]) => `| #${n} | A title / with a slash | shared | ${note} |`),
].join("\n");

describe("milestones and stepTimes", () => {
  it("reads each milestone from labels and the spec/<n> and factory/<n> PRs", () => {
    const i = issue(5, [label("needs-spec", "10:00"), label("ready", "10:30"), label("build-now", "12:00"), label("in-progress", "12:01")]);
    const m = milestones(i, [pr(20, "spec/5", "10:10", "10:29"), pr(21, "factory/5", "12:20", "12:40"), pr(22, "factory/6", "11:00", "11:10")]);
    expect(m).toEqual({ needsSpec: ms("10:00"), specOpened: ms("10:10"), specMerged: ms("10:29"), ready: ms("10:30"), buildStarted: ms("12:00"), buildOpened: ms("12:20"), buildMerged: ms("12:40") });
    expect(stepTimes(m)).toEqual({ specWrite: 10 * MIN, specGate: 19 * MIN, approval: 1 * MIN, queue: 90 * MIN, build: 20 * MIN, buildGate: 20 * MIN });
  });

  it("ignores a ready label from before the spec merged (a rebuild) and leaves missing steps null", () => {
    const i = issue(5, [label("ready", "09:30"), label("ready", "10:30")]);
    const m = milestones(i, [pr(20, "spec/5", "10:10", "10:29")]);
    expect(m.ready).toBe(ms("10:30"));
    expect(stepTimes(m).queue).toBeNull();
  });
});

describe("parseState and snapshots", () => {
  it("reads the time and the note per issue from the Factory state body", () => {
    const s = parseState(state("11:00", [[5, "waits for #3, #4 to be merged (unblocks 1)"], [6, "queued: web lane full"]]));
    expect(s.at).toBe(ms("11:00"));
    expect(s.notes.get(5)).toBe("waits for #3, #4 to be merged (unblocks 1)");
    expect(s.notes.get(6)).toBe("queued: web lane full");
  });

  it("reads the body from a run log with Actions' line prefixes", () => {
    const log = state("11:00", [[5, "queued: parallel limit"]]).split("\n").map((l) => `schedule / schedule\tSchedule\t2026-12-09T11:00:01.1234567Z ${l}\r`).join("\n");
    expect(parseState(fromLog(log)).notes.get(5)).toBe("queued: parallel limit");
  });

  it("takes the body, its kept edits and logs, once per run, oldest first", () => {
    const body = state("12:00", []);
    const snaps = snapshots({ body, userContentEdits: { nodes: [{ diff: body }, { diff: state("11:00", []) }] } }, [state("10:00", [])]);
    expect(snaps.map((s) => s.at)).toEqual([ms("10:00"), ms("11:00"), ms("12:00")]);
  });
});

describe("causeOf", () => {
  it("maps every scheduler note to a cause", () => {
    expect(causeOf("waits for #3 to be merged")).toBe("dependency");
    expect(causeOf("waits: apps/api/src/main.ts is being changed by another build (unblocks 3)")).toBe("file lock");
    expect(causeOf("queued: Claude usage limit until 2026-12-09 12:00 UTC")).toBe("usage limit");
    expect(causeOf("queued: parallel limit")).toBe("no free lane");
    expect(causeOf("queued: database lane full")).toBe("no free lane");
    expect(causeOf('waits: no OpenSpec change found (a "spec: ... (#N)" commit)')).toBe("no change found");
    expect(causeOf("build started (web lane)")).toBe("start");
  });
});

describe("queueCauses", () => {
  const points = (...snaps) => runPoints(snaps.map(([hhmm, rows]) => parseState(state(hhmm, rows))));

  it("counts the time until the first scheduler run as scheduler not run, then each run's note until the next", () => {
    const p = points(["10:20", [[5, "queued: parallel limit"]]], ["10:50", [[5, "waits: a.ts is being changed by another build"]]], ["11:30", [[5, "build started (web lane)"]]]);
    expect(queueCauses(ms("10:00"), ms("11:30"), p, 5)).toEqual({ "scheduler not run": 20 * MIN, "no free lane": 30 * MIN, "file lock": 40 * MIN });
  });

  it("splits a dependency wait at the dependency's merge; the rest until the next run is scheduler not run", () => {
    const p = points(["10:00", [[5, "waits for #3 to be merged"]]], ["12:00", [[5, "build started (web lane)"]]]);
    expect(queueCauses(ms("10:00"), ms("12:00"), p, 5, (n) => (n === 3 ? ms("10:30") : null))).toEqual({ dependency: 30 * MIN, "scheduler not run": 90 * MIN });
  });

  it("keeps a dependency wait whole while the dependency is not merged", () => {
    const p = points(["10:00", [[5, "waits for #3, #4 to be merged"]]]);
    expect(queueCauses(ms("10:00"), ms("11:00"), p, 5, (n) => (n === 3 ? ms("10:10") : null))).toEqual({ dependency: 60 * MIN });
  });

  it("calls a run that does not list the issue not queued", () => {
    const p = points(["10:00", [[6, "queued: parallel limit"]]]);
    expect(queueCauses(ms("10:00"), ms("10:30"), p, 5)).toEqual({ "not queued": 30 * MIN });
  });

  it("infers a dependency from the issue body for runs whose notes were not kept, else unknown", () => {
    const p = runPoints([], [ms("10:00"), ms("11:00")]);
    const merged = (n) => (n === 3 ? ms("10:30") : null);
    expect(queueCauses(ms("10:00"), ms("12:00"), p, 5, merged, [3])).toEqual({ dependency: 30 * MIN, "scheduler not run": 30 * MIN, unknown: 60 * MIN });
  });

  it("treats a run as having notes when a kept edit follows it within 15 minutes", () => {
    const p = runPoints([parseState(state("10:02", [[5, "queued: parallel limit"]]))], [ms("10:00"), ms("10:40")]);
    expect(p.map((x) => [x.at, x.notes === null])).toEqual([[ms("10:02"), false], [ms("10:40"), true]]);
  });
});

describe("breakdown", () => {
  it("sums steps and queue causes over issues with a spec or build PR, skipping state and architecture issues", () => {
    const issues = [
      issue(3, [label("ready", "09:30"), label("in-progress", "09:40")], { closedAt: T("10:30") }),
      issue(5, [label("needs-spec", "09:00"), label("ready", "10:00"), label("build-now", "11:00")], { body: "Depends on: #3" }),
      issue(7, [], { labels: { nodes: [{ name: "factory-state" }] } }),
      issue(8, []),
    ];
    const prs = [pr(10, "spec/3", "09:10", "09:29"), pr(11, "factory/3", "10:00", "10:30"), pr(12, "spec/5", "09:20", "09:59"), pr(13, "factory/5", "11:20", "11:40")];
    const stateIssue = { body: state("11:00", [[5, "build started (web lane)"]]), userContentEdits: { nodes: [{ diff: state("10:05", [[5, "waits for #3 to be merged"]]) }] } };
    const b = breakdown({ issues, prs, stateIssue, runs: [{ at: T("10:05") }, { at: T("10:40") }, { at: T("11:00") }] });
    expect(b.rows.map((r) => r.number)).toEqual([5, 3]);
    const five = b.rows[0];
    expect(five.causes).toEqual({ "scheduler not run": 5 * MIN + 10 * MIN, dependency: 25 * MIN, unknown: 20 * MIN });
    expect(five.longest).toBe("dependency");
    expect(b.totals.queue).toBe(70 * MIN);
    expect(b.covered).toEqual({ runs: 3, withNotes: 2 });
  });
});
