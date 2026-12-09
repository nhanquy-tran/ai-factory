"use strict";

// Lander rules for the control pane: where each open factory build PR stands with auto-land (landing now, queued,
// waiting, blocked). Mirrors landCandidates in scripts/land.mjs. Free of the DOM and the network.
// Loaded as a plain script (window.LanderCore) and by lander-core.test.mjs (module.exports).
(function (root) {
  const HOLD_LABELS = ["needs-human", "review-changes-needed", "architect-changes-needed", "on-hold"];
  const FAILED = ["failure", "cancelled", "timed_out", "action_required", "startup_failure", "error", "stale"];
  const REVIEW = "factory/review";

  // One { name, state: "success" | "pending" | "failure" } per check, from the REST combined status and check runs.
  function checksOf(statuses = [], checkRuns = []) {
    const out = statuses.map((s) => ({ name: s.context, state: s.state === "success" ? "success" : s.state === "pending" ? "pending" : "failure" }));
    for (const c of checkRuns) {
      const state = c.status !== "completed" ? "pending" : FAILED.includes(c.conclusion) ? "failure" : "success";
      out.push({ name: c.name, state });
    }
    return out;
  }

  // { lane: "ready" | "waiting" | "blocked", why } for one open factory PR ({ draft, labels, checks }).
  function classify(pr) {
    const labels = (pr.labels || []).map((l) => l.name ?? l);
    const hold = labels.filter((l) => HOLD_LABELS.includes(l));
    if (hold.length) return { lane: "blocked", why: `label ${hold.join(", ")}` };
    if (pr.draft) return { lane: "blocked", why: "draft" };
    const checks = pr.checks || [];
    const failed = checks.filter((c) => c.state === "failure").map((c) => c.name);
    if (failed.length) return { lane: "blocked", why: `failed: ${failed.join(", ")}` };
    if (!checks.length) return { lane: "waiting", why: "no checks yet" };
    const pending = checks.filter((c) => c.state === "pending").map((c) => c.name);
    const review = checks.find((c) => c.name === REVIEW);
    if (!pending.length) return { lane: "ready", why: review ? "all checks green" : "all checks green (no AI review yet: land waits for it)" };
    if (review && review.state === "success") return { lane: "ready", why: `review passed; land waits for ${pending.join(", ")}` };
    if (review) return { lane: "waiting", why: `AI review running${pending.length > 1 ? `; also ${pending.filter((n) => n !== REVIEW).join(", ")}` : ""}` };
    return { lane: "waiting", why: `waiting for the AI review; running: ${pending.join(", ")}` };
  }

  // The lander's view: open factory/* PRs ({ number, headRefName, draft, labels, checks }) and recent land runs.
  // Auto-land takes ready PRs oldest first, so while a land run is in progress the first ready PR is the one landing.
  function landerView(prs = [], runs = []) {
    const factory = prs.filter((p) => String(p.headRefName || "").startsWith("factory/"))
      .map((p) => ({ ...p, ...classify(p) }))
      .sort((a, b) => a.number - b.number);
    const active = runs.find((r) => r.status !== "completed") || null;
    const last = runs.find((r) => r.status === "completed") || null;
    const ready = factory.filter((p) => p.lane === "ready");
    const landing = active && ready.length ? ready[0] : null;
    return {
      active,
      last,
      landing,
      queue: landing ? ready.slice(1) : ready,
      waiting: factory.filter((p) => p.lane === "waiting"),
      blocked: factory.filter((p) => p.lane === "blocked"),
    };
  }

  const api = { HOLD_LABELS, checksOf, classify, landerView };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LanderCore = api;
})(typeof window !== "undefined" ? window : globalThis);
