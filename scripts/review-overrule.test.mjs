import { describe, expect, it } from "vitest";
import { LABEL, latestVerdict, overruleDecision } from "./review-overrule.mjs";

const bot = (body) => ({ user: { login: "github-actions[bot]" }, body });
const labeled = (login, name = LABEL) => ({ event: "labeled", label: { name }, actor: { login } });
const base = {
  owner: "owner",
  labels: [LABEL, "review-changes-needed"],
  events: [labeled("owner")],
  status: { state: "failure" },
  verdict: { verdict: "changes-needed", high: 0, medium: 2, low: 1 },
};

describe("latestVerdict", () => {
  it("reads the counts from the latest verdict comment and ignores other comments", () => {
    const comments = [
      bot('Verdict: changes needed\n<!-- factory-review {"verdict":"changes-needed","high":1,"medium":0,"low":0} -->'),
      bot('Review stage 1\nVerdict: changes needed\n<!-- factory-review {"verdict":"changes-needed","high":0,"medium":2,"low":3} -->'),
      bot("<!-- factory-overrule -->\nReview overruled by owner"),
      { user: { login: "someone" }, body: '<!-- factory-review {"verdict":"looks-good","high":0} -->' },
    ];
    expect(latestVerdict(comments)).toEqual({ verdict: "changes-needed", high: 0, medium: 2, low: 3 });
  });

  it("is null without a parsable tag", () => {
    expect(latestVerdict([bot("Verdict: changes needed")])).toBeNull();
    expect(latestVerdict([bot("Verdict: changes needed\n<!-- factory-review {broken -->")])).toBeNull();
    expect(latestVerdict([])).toBeNull();
  });
});

describe("overruleDecision", () => {
  it("passes the review when the owner overrules medium and low findings", () => {
    expect(overruleDecision(base)).toEqual({ ok: true, description: "AI review: overruled by owner (2 medium, 1 low)" });
  });

  it("refuses a label added by anyone but the owner, judged by the latest time it was added", () => {
    expect(overruleDecision({ ...base, events: [labeled("mycrm-factory")] })).toMatchObject({ ok: false, why: expect.stringContaining("only the repository owner (owner)") });
    expect(overruleDecision({ ...base, events: [labeled("owner"), labeled("mycrm-factory")] }).ok).toBe(false);
    expect(overruleDecision({ ...base, events: [labeled("owner", "re-review"), labeled("mycrm-factory")] }).ok).toBe(false);
    expect(overruleDecision({ ...base, events: [] }).ok).toBe(false);
    expect(overruleDecision({ ...base, owner: "" }).ok).toBe(false);
  });

  it("never overrules a high finding or a verdict without counts", () => {
    expect(overruleDecision({ ...base, verdict: { verdict: "changes-needed", high: 1, medium: 0, low: 0 } })).toMatchObject({ ok: false, why: expect.stringContaining("1 high finding;") });
    expect(overruleDecision({ ...base, verdict: null })).toMatchObject({ ok: false, why: expect.stringContaining("no finding counts") });
    expect(overruleDecision({ ...base, verdict: { verdict: "changes-needed" } }).ok).toBe(false);
  });

  it("needs a failing verdict on the head: a missing or errored review is re-run, not overruled", () => {
    expect(overruleDecision({ ...base, status: {} })).toMatchObject({ ok: false, why: expect.stringContaining("re-run it first") });
    expect(overruleDecision({ ...base, status: { state: "error" } }).ok).toBe(false);
    expect(overruleDecision({ ...base, status: { state: "pending" } }).ok).toBe(false);
  });

  it("does nothing when the label is gone or the review already passes", () => {
    expect(overruleDecision({ ...base, labels: [] })).toMatchObject({ ok: false, skip: true });
    expect(overruleDecision({ ...base, status: { state: "success" } })).toMatchObject({ ok: false, skip: true });
  });
});
