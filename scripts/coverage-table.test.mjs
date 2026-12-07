import { describe, expect, it } from "vitest";
import { areaRows, parseThresholds, toMarkdown } from "./coverage-table.mjs";

const CONFIG = `
      thresholds: {
        autoUpdate: (value: number) => Math.floor(value),
        lines: 79,
        branches: 73,
        "packages/shared/src/**": { lines: 99, branches: 89 },
        "apps/web/src/app/**": { lines: 30, branches: 13 },
      },`;

const metric = (covered, total) => ({ covered, total, skipped: 0, pct: total ? (100 * covered) / total : 100 });
const file = (lines, branches) => ({ lines: metric(...lines), branches: metric(...branches), statements: metric(0, 0), functions: metric(0, 0) });

const ROOT = "/repo";
const SUMMARY = {
  total: file([70, 100], [30, 40]),
  "/repo/packages/shared/src/a.ts": file([50, 50], [9, 10]),
  "/repo/apps/web/src/app/page.tsx": file([10, 40], [1, 20]),
  "/repo/apps/web/src/app/x/actions.ts": file([10, 10], [2, 10]),
};

describe("parseThresholds", () => {
  it("reads the global and per-area thresholds from the config text", () => {
    expect(parseThresholds(CONFIG)).toEqual([
      { area: "all", lines: 79, branches: 73 },
      { area: "packages/shared/src/**", lines: 99, branches: 89 },
      { area: "apps/web/src/app/**", lines: 30, branches: 13 },
    ]);
  });

});

describe("areaRows", () => {
  it("adds up each area's files and compares them with the threshold", () => {
    const rows = areaRows(SUMMARY, parseThresholds(CONFIG), ROOT);
    expect(rows).toEqual([
      { area: "all", lines: 70, branches: 75, min: "79 / 73", ok: false },
      { area: "packages/shared/src/**", lines: 100, branches: 90, min: "99 / 89", ok: true },
      { area: "apps/web/src/app/**", lines: 40, branches: 10, min: "30 / 13", ok: false },
    ]);
  });

  it("handles Windows paths in the summary", () => {
    const rows = areaRows({ total: SUMMARY.total, "C:\\repo\\packages\\shared\\src\\a.ts": file([1, 2], [1, 1]) }, parseThresholds(CONFIG), "C:\\repo");
    expect(rows[1]).toMatchObject({ area: "packages/shared/src/**", lines: 50 });
  });
});

describe("toMarkdown", () => {
  it("renders one row per area with a pass or below-threshold mark", () => {
    const md = toMarkdown([
      { area: "all", lines: 79.54, branches: 73.68, min: "79 / 73", ok: true },
      { area: "apps/web/src/app/**", lines: 20, branches: 5, min: "30 / 13", ok: false },
    ]);
    expect(md).toContain("| Area | Lines % | Branches % | Minimum (lines / branches) | |");
    expect(md).toContain("| all | 79.5 | 73.7 | 79 / 73 | pass |");
    expect(md).toContain("| `apps/web/src/app/**` | 20.0 | 5.0 | 30 / 13 | **below** |");
  });
});

// PulsePath: Gradle apps had no coverage in CI; Kover writes JaCoCo-format XML per module and for the root.
describe("Kover (Gradle apps)", () => {
  const report = (lineMissed, lineCovered, brMissed, brCovered) =>
    `<?xml version="1.0"?><report name="x"><package name="a/b"><class name="a/b/C"><counter type="LINE" missed="99" covered="1"/></class>` +
    `<counter type="LINE" missed="99" covered="1"/></package><counter type="INSTRUCTION" missed="5" covered="5"/>` +
    `<counter type="BRANCH" missed="${brMissed}" covered="${brCovered}"/><counter type="LINE" missed="${lineMissed}" covered="${lineCovered}"/></report>`;

  it("reads the report-level line and branch counters, not a package's", async () => {
    const { koverTotals } = await import("./coverage-table.mjs");
    expect(koverTotals(report(12, 88, 40, 60))).toEqual({ lines: [88, 100], branches: [60, 100] });
  });

  it("reads minBound rules for lines and branches", async () => {
    const { koverThresholds } = await import("./coverage-table.mjs");
    expect(koverThresholds("kover { reports { verify { rule { minBound(85)\n minBound(60, kotlinx.kover.gradle.plugin.dsl.CoverageUnit.BRANCH) } } } }")).toEqual({ lines: 85, branches: 60 });
    expect(koverThresholds("")).toEqual({ lines: 0, branches: 0 });
  });

  it("finds the root report and each module's, and checks the root against the thresholds", async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { koverReports, koverRows } = await import("./coverage-table.mjs");
    const root = mkdtempSync(join(tmpdir(), "kover-"));
    try {
      const put = (dir, xml) => {
        mkdirSync(join(root, dir, "build/reports/kover"), { recursive: true });
        writeFileSync(join(root, dir, "build/reports/kover/report.xml"), xml);
      };
      put(".", report(12, 88, 40, 60));
      put("core/engine", report(2, 98, 10, 90));
      mkdirSync(join(root, "node_modules/x/build/reports/kover"), { recursive: true });
      writeFileSync(join(root, "node_modules/x/build/reports/kover/report.xml"), report(0, 1, 0, 1));
      const reports = koverReports(root);
      expect(reports.map((r) => r.area)).toEqual(["all", "core/engine"]);
      const rows = koverRows(reports, { lines: 85, branches: 65 });
      expect(rows[0]).toMatchObject({ area: "all", lines: 88, branches: 60, min: "85 / 65", ok: false });
      expect(rows[1]).toMatchObject({ area: "core/engine", lines: 98, branches: 90, min: "—", ok: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
