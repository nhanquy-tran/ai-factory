// Prints per-area coverage as a markdown table: Vitest (`coverage/coverage-summary.json` against the thresholds in
// vitest.config.ts), or Kover for Gradle apps (`build/reports/kover/report*.xml`, the root report plus one row per
// module that has its own, against the `minBound` rules in build.gradle.kts).
// Usage: node .factory/core/scripts/coverage-table.mjs [coverage/coverage-summary.json]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function parseThresholds(configText) {
  const block = /thresholds:\s*\{([\s\S]*?)\n\s*\},/.exec(configText)?.[1] ?? "";
  const lines = Number(/^\s*lines:\s*(\d+)/m.exec(block)?.[1] ?? 0);
  const branches = Number(/^\s*branches:\s*(\d+)/m.exec(block)?.[1] ?? 0);
  const areas = [...block.matchAll(/"([^"]+)":\s*\{\s*lines:\s*(\d+),\s*branches:\s*(\d+)\s*\}/g)].map((m) => ({
    area: m[1],
    lines: Number(m[2]),
    branches: Number(m[3]),
  }));
  return [{ area: "all", lines, branches }, ...areas];
}

const slash = (p) => p.split("\\").join("/");
const pct = (covered, total) => (total ? Math.round((10_000 * covered) / total) / 100 : 100);

export function areaRows(summary, thresholds, root = process.cwd()) {
  const base = `${slash(root).replace(/\/$/, "")}/`;
  const files = Object.entries(summary)
    .filter(([key]) => key !== "total")
    .map(([key, m]) => [slash(key).replace(base, ""), m]);
  return thresholds.map((t) => {
    let l = [0, 0];
    let b = [0, 0];
    if (t.area === "all") {
      l = [summary.total.lines.covered, summary.total.lines.total];
      b = [summary.total.branches.covered, summary.total.branches.total];
    } else {
      const prefix = t.area.replace(/\*\*$/, "");
      for (const [path, m] of files) {
        if (!path.startsWith(prefix)) continue;
        l = [l[0] + m.lines.covered, l[1] + m.lines.total];
        b = [b[0] + m.branches.covered, b[1] + m.branches.total];
      }
    }
    const lines = pct(...l);
    const branches = pct(...b);
    return { area: t.area, lines, branches, min: `${t.lines} / ${t.branches}`, ok: lines >= t.lines && branches >= t.branches };
  });
}

export function toMarkdown(rows) {
  const name = (a) => (a === "all" ? a : `\`${a}\``);
  return [
    "| Area | Lines % | Branches % | Minimum (lines / branches) | |",
    "|---|---:|---:|---|---|",
    ...rows.map((r) => `| ${name(r.area)} | ${r.lines.toFixed(1)} | ${r.branches.toFixed(1)} | ${r.min} | ${r.ok ? "pass" : "**below**"} |`),
  ].join("\n");
}

// Report-level LINE and BRANCH counters of a Kover (JaCoCo-format) XML report: the counters after the last package.
export function koverTotals(xml) {
  const tail = xml.slice(xml.lastIndexOf("</package>") + 1);
  const counter = (type) => {
    const m = new RegExp(`<counter type="${type}" missed="(\\d+)" covered="(\\d+)"`).exec(tail);
    return m ? [Number(m[2]), Number(m[1]) + Number(m[2])] : [0, 0];
  };
  return { lines: counter("LINE"), branches: counter("BRANCH") };
}

// `minBound(80)` (lines) and `minBound(60, CoverageUnit.BRANCH)` in a Kover `verify { rule { ... } }` block.
export function koverThresholds(gradleText = "") {
  const t = { lines: 0, branches: 0 };
  for (const m of gradleText.matchAll(/minBound\(\s*(\d+)\s*(?:,\s*(?:[\w.]+\.)?CoverageUnit\.(\w+))?/g)) {
    if (!m[2] || m[2] === "LINE") t.lines = Number(m[1]);
    else if (m[2] === "BRANCH") t.branches = Number(m[1]);
  }
  return t;
}

const SKIP = new Set(["node_modules", ".git", ".gradle", ".factory", "src", "build", "gradle", "openspec", "docs"]);

// The Kover XML reports under root: the root project's ("all") and one per module that has its own.
export function koverReports(root, depth = 4) {
  const found = [];
  const reportIn = (dir) => {
    const k = join(dir, "build", "reports", "kover");
    if (!existsSync(k)) return undefined;
    const f = readdirSync(k).filter((n) => /^report\w*\.xml$/.test(n)).sort()[0];
    return f ? join(k, f) : undefined;
  };
  const walk = (dir, rel, left) => {
    const r = reportIn(dir);
    if (r) found.push({ area: rel || "all", file: r });
    if (!left) return;
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory() && !SKIP.has(d.name) && !d.name.startsWith(".")) walk(join(dir, d.name), rel ? `${rel}/${d.name}` : d.name, left - 1);
    }
  };
  walk(root, "", depth);
  return found;
}

export function koverRows(reports, thresholds) {
  return reports.map(({ area, file }) => {
    const { lines, branches } = koverTotals(readFileSync(file, "utf8"));
    const l = pct(...lines);
    const b = pct(...branches);
    const t = area === "all" ? thresholds : { lines: 0, branches: 0 };
    return { area, lines: l, branches: b, min: area === "all" ? `${t.lines} / ${t.branches}` : "—", ok: l >= t.lines && b >= t.branches };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const summaryFile = process.argv[2] ?? "coverage/coverage-summary.json";
  if (existsSync(summaryFile) || existsSync("vitest.config.ts")) {
    const summary = JSON.parse(readFileSync(summaryFile, "utf8"));
    const thresholds = parseThresholds(readFileSync("vitest.config.ts", "utf8"));
    console.log(toMarkdown(areaRows(summary, thresholds)));
  } else {
    const reports = koverReports(".");
    if (!reports.length) {
      console.error("no coverage report (coverage/coverage-summary.json or build/reports/kover/report*.xml)");
      process.exit(1);
    }
    const gradle = ["build.gradle.kts", "build.gradle"].filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8")).join("\n");
    console.log(toMarkdown(koverRows(reports, koverThresholds(gradle))));
  }
}
