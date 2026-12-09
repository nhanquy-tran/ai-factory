import { describe, expect, it } from "vitest";
import { MARKER, pageVerdict, report, shouldRun } from "./product-rules.mjs";

describe("shouldRun", () => {
  it("always runs nightly and by hand", () => {
    expect(shouldRun({ event: "schedule" }).run).toBe(true);
    expect(shouldRun({ event: "workflow_dispatch" }).run).toBe(true);
  });

  it("runs a PR that is risk-high or touches a UI path, and skips the rest", () => {
    expect(shouldRun({ event: "pull_request", labels: ["factory", "risk-high"] })).toEqual({ run: true, why: "risk-high PR" });
    expect(shouldRun({ event: "pull_request", labels: ["risk:high"] }).run).toBe(true);
    expect(shouldRun({ event: "pull_request", files: ["apps/web/src/page.tsx"], uiPaths: ["apps/web/"] })).toEqual({ run: true, why: "touches apps/web/src/page.tsx" });
    expect(shouldRun({ event: "pull_request", files: ["apps/webhooks/x.ts", "packages/db/a.ts"], uiPaths: ["apps/web"] }).run).toBe(false);
  });
});

describe("pageVerdict", () => {
  it("passes a page that loads with text and no errors", () => {
    expect(pageVerdict({ status: 200, textLength: 40 })).toEqual({ ok: true, problems: [] });
  });

  it("fails on HTTP errors, script errors, console errors, blank pages and navigation errors", () => {
    expect(pageVerdict({ status: 500, textLength: 10 }).problems).toEqual(["HTTP 500"]);
    expect(pageVerdict({ status: 200, textLength: 10, pageErrors: ["TypeError: x is undefined"] }).problems).toEqual(["script error: TypeError: x is undefined"]);
    expect(pageVerdict({ status: 200, textLength: 10, consoleErrors: ["Failed to load resource"] }).ok).toBe(false);
    expect(pageVerdict({ status: 200, textLength: 0 }).problems).toEqual(["blank page"]);
    expect(pageVerdict({ error: "net::ERR_CONNECTION_REFUSED" }).problems).toEqual(["net::ERR_CONNECTION_REFUSED"]);
    expect(pageVerdict({}).problems).toEqual(["no response"]);
  });

  it("ignores console errors the app lists", () => {
    expect(pageVerdict({ status: 200, textLength: 5, consoleErrors: ["favicon.ico 404"] }, "favicon").ok).toBe(true);
  });
});

describe("report", () => {
  it("summarises the pages with the marker, failures first in the heading", () => {
    const text = report({
      results: [
        { path: "/", ok: true, status: 200, problems: [] },
        { path: "/contacts", ok: false, status: 500, problems: ["HTTP 500", "console error: a|b"] },
      ],
      why: "risk-high PR",
      runUrl: "https://example.com/run/1",
      sha: "abcdef1234",
    });
    expect(text.startsWith(MARKER)).toBe(true);
    expect(text).toContain("**Product check: 1 of 2 page(s) failed** (risk-high PR, abcdef1)");
    expect(text).toContain("| `/contacts` | FAIL | 500 | HTTP 500; console error: a\\|b |");
    expect(text).toContain("[this run](https://example.com/run/1)");
  });
});
