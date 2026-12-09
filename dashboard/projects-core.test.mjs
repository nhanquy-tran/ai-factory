import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// projects-core.js is a plain browser script; load it the way the page does, with a CommonJS-style module object.
const mod = { exports: {} };
new Function("module", readFileSync(new URL("./projects-core.js", import.meta.url), "utf8"))(mod);
const core = mod.exports;
const shipped = JSON.parse(readFileSync(new URL("./projects.json", import.meta.url), "utf8"));

describe("normaliseRepo", () => {
  it("accepts owner/name, a GitHub URL and a .git suffix", () => {
    expect(core.normaliseRepo(" nhanquy-tran/waypoint ")).toBe("nhanquy-tran/waypoint");
    expect(core.normaliseRepo("https://github.com/nhanquy-tran/waypoint/")).toBe("nhanquy-tran/waypoint");
    expect(core.normaliseRepo("nhanquy-tran/waypoint.git")).toBe("nhanquy-tran/waypoint");
  });

  it("rejects anything that is not one owner and one name", () => {
    for (const bad of ["", "waypoint", "a/b/c", "../x", "a/..", "a b/c", "<x>/y", null]) expect(core.normaliseRepo(bad)).toBeNull();
  });
});

describe("mergeProjects", () => {
  it("lists the shipped projects in order", () => {
    expect(core.mergeProjects(shipped, [], null).map((p) => p.name)).toEqual(["Family Guardian", "Waypoint", "Family Chores", "PulsePath", "mycrm"]);
  });

  it("appends the viewer's projects, marked as added, without duplicates", () => {
    const list = core.mergeProjects(shipped, [{ name: "Mine", repo: "me/mine" }, { repo: "NHANQUY-TRAN/waypoint" }], null);
    expect(list.map((p) => p.repo)).toEqual(["nhanquy-tran/family-guardian", "nhanquy-tran/waypoint", "nhanquy-tran/family-chores", "nhanquy-tran/pulsepath", "nhanquy-tran/mycrm", "me/mine"]);
    expect(list[5]).toMatchObject({ name: "Mine", added: true });
    expect(list[5].colour).toMatch(/^#/);
  });

  it("adds a repo that only came from the link, without storing it", () => {
    const list = core.mergeProjects(shipped, [], "other/app");
    expect(list.at(-1)).toMatchObject({ repo: "other/app", name: "app", fromUrl: true });
    expect(core.mergeProjects(shipped, [], "nhanquy-tran/waypoint")).toHaveLength(5);
  });

  it("drops entries with a broken repo or colour", () => {
    const list = core.mergeProjects([{ name: "x", repo: "bad" }, { name: "y", repo: "a/b", colour: "red;}" }], "not-an-array", null);
    expect(list).toHaveLength(1);
    expect(list[0].colour).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("addProject", () => {
  const all = core.mergeProjects(shipped, [], "link/only");

  it("adds a new repo to the viewer's list", () => {
    expect(core.addProject([], all, "https://github.com/me/new")).toEqual([{ name: "new", repo: "me/new", colour: expect.any(String) }]);
  });

  it("stores a repo that so far only came from the link", () => {
    expect(core.addProject([], all, "link/only")).toHaveLength(1);
  });

  it("returns the same list for an invalid or listed repo", () => {
    const added = [];
    expect(core.addProject(added, all, "nope")).toBe(added);
    expect(core.addProject(added, all, "nhanquy-tran/waypoint")).toBe(added);
  });
});

describe("pickInitial", () => {
  const list = core.mergeProjects(shipped, [], null);

  it("prefers the link, then the last project, then the first", () => {
    expect(core.pickInitial(list, "nhanquy-tran/family-chores", "nhanquy-tran/waypoint")).toBe("nhanquy-tran/family-chores");
    expect(core.pickInitial(list, null, "nhanquy-tran/waypoint")).toBe("nhanquy-tran/waypoint");
    expect(core.pickInitial(list, null, "gone/repo")).toBe("nhanquy-tran/family-guardian");
    expect(core.pickInitial([], null, null)).toBeNull();
  });
});

describe("URL state", () => {
  it("reads ?repo= and ignores invalid values", () => {
    expect(core.repoFromSearch("?repo=nhanquy-tran/waypoint")).toBe("nhanquy-tran/waypoint");
    expect(core.repoFromSearch("?repo=..%2Fx")).toBeNull();
    expect(core.repoFromSearch("")).toBeNull();
  });

  it("sets ?repo= and keeps other parameters", () => {
    expect(core.searchWithRepo("?debug=1&repo=a/b", "c/d")).toBe("?debug=1&repo=c/d");
    expect(core.searchWithRepo("", "c/d")).toBe("?repo=c/d");
  });
});

describe("workflowSets", () => {
  const wf = (file, state = "active") => ({ path: `.github/workflows/${file}`, state });

  it("derives the agent, history, live and shown sets from the files present", () => {
    const sets = core.workflowSets([wf("ci.yml"), wf("factory-spec.yml"), wf("factory-build.yml"), wf("factory-review.yml"), wf("claude.yml"), wf("factory-docs.yml")]);
    expect(sets.agent).toEqual(["factory-spec.yml", "factory-build.yml", "factory-review.yml"]);
    expect(sets.history).toEqual(["factory-spec.yml", "factory-build.yml", "claude.yml"]);
    expect(sets.live).toEqual(["factory-spec.yml", "factory-build.yml", "factory-review.yml", "claude.yml"]);
    expect(sets.shown).toEqual(["factory-spec.yml", "factory-build.yml", "factory-review.yml", "ci.yml"]);
  });

  it("includes the architect workflow when present and leaves out missing or disabled ones", () => {
    const sets = core.workflowSets([wf("factory-build.yml"), wf("factory-architect.yml"), wf("factory-spec.yml", "disabled_manually")]);
    expect(sets.agent).toEqual(["factory-build.yml", "factory-architect.yml"]);
    expect(sets.history).toEqual(["factory-build.yml"]);
  });

  it("matches runs by workflow file", () => {
    expect(core.runIn({ path: ".github/workflows/factory-build.yml" }, ["factory-build.yml"])).toBe(true);
    expect(core.runIn({ path: ".github/workflows/e2e.yml" }, ["factory-build.yml"])).toBe(false);
  });
});

describe("filterFlow", () => {
  const flow = [
    { phase: "Plan", nodes: [{ id: "issue", always: true }, { id: "scheduler", needs: ["factory-scheduler.yml"] }] },
    { phase: "Spec", nodes: [{ id: "writer", needs: ["factory-spec.yml"] }, { id: "architect", needs: ["factory-architect.yml"] }, { id: "gate1" }] },
    { phase: "Run", nodes: [{ id: "docs", needs: ["factory-docs.yml"] }, { id: "learn", always: true }] },
  ];

  it("draws only the steps whose workflow files exist", () => {
    const out = core.filterFlow(flow, ["factory-spec.yml"]);
    expect(out.map((p) => [p.phase, p.nodes.map((n) => n.id)])).toEqual([["Plan", ["issue"]], ["Spec", ["writer", "gate1"]], ["Run", ["learn"]]]);
    expect(out[1].files).toEqual(["factory-spec.yml"]);
  });

  it("drops a phase whose workflows are all missing, but keeps human gates where the phase exists", () => {
    const out = core.filterFlow([flow[1]], []);
    expect(out).toEqual([]);
  });
});

describe("projectCounts and statusLine", () => {
  const issue = (labels, extra = {}) => ({ state: "open", labels: labels.map((name) => ({ name })), ...extra });

  it("counts building, ready, at the gate and needs you; ignores PRs and closed issues", () => {
    const counts = core.projectCounts([
      issue(["in-progress"]), issue(["build-now"]), issue(["ready"]), issue(["in-review"]), issue(["needs-human"]),
      issue(["in-progress"], { pull_request: {} }), issue(["ready"], { state: "closed" }),
    ], [{ merged_at: "2026-11-20T10:00:00Z" }, { merged_at: null }, { merged_at: "2026-11-27T10:00:00Z" }]);
    expect(counts).toEqual({ building: 2, ready: 1, gate: 1, needsYou: 1, lastMerged: "2026-11-27T10:00:00Z" });
  });

  it("formats one line per project", () => {
    expect(core.statusLine({ counts: { building: 2, ready: 0, gate: 0, needsYou: 1 } })).toBe("2 building · 1 needs you");
    expect(core.statusLine({ counts: { building: 0, ready: 0, gate: 0, needsYou: 0 } })).toBe("idle");
    expect(core.statusLine({ locked: true, reason: core.accessFromError(404) })).toMatch(/private/);
    expect(core.statusLine(null)).toBe("");
  });

  it("explains 401, 403 and 404, and nothing else", () => {
    expect(core.accessFromError(403)).toMatch(/No access/);
    expect(core.accessFromError(401)).toMatch(/token/);
    expect(core.accessFromError(500)).toBeNull();
  });
});

describe("spendSince and isFresh", () => {
  it("sums metrics from a moment on", () => {
    const ms = [{ at: "2026-11-20T00:00:00Z", cost_usd: 1 }, { at: "2026-11-27T00:00:00Z", cost_usd: 2.5 }, { at: "2026-11-28T00:00:00Z" }];
    expect(core.spendSince(ms, Date.parse("2026-11-21T00:00:00Z"))).toBe(2.5);
  });

  it("treats an overview as fresh for 2 minutes", () => {
    expect(core.isFresh(1000, 1000 + 119999)).toBe(true);
    expect(core.isFresh(1000, 1000 + 120000)).toBe(false);
    expect(core.isFresh(undefined, 5)).toBe(false);
  });
});
