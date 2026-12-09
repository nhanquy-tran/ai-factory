#!/usr/bin/env node
// Deterministic eval gates for the factory (the checker is not the producer).
//   node factory-eval.mjs spec <change>                 structure of an OpenSpec change
//   node factory-eval.mjs coverage <change> <tests...>  every scenario has a test with its title
//   node factory-eval.mjs scenarios <change>            the scenario titles that need a test in this change
// Prints a markdown details block and writes `result` and `summary` to $GITHUB_OUTPUT when set.
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ensureAppEnv } from "./app-config.mjs";
import { namedTestFiles, readText } from "./app-env.mjs";
import { lintChange } from "./spec-lint.mjs";
import { riskOf } from "./risk-tier.mjs";
import { checkModified } from "./stale-modified.mjs";

// Run by hand on the desktop, nothing exported the app's settings: load .factory/config.yml.
const loaded = await ensureAppEnv(".");
if (loaded.warning) console.error(loaded.warning);

const [mode, change, ...rest] = process.argv.slice(2);
if (!mode || !change) {
  console.error("usage: factory-eval.mjs spec|coverage|scenarios <change> [test files...]");
  process.exit(2);
}
const dir = join("openspec", "changes", change);

function specFiles() {
  const specsDir = join(dir, "specs");
  if (!existsSync(specsDir)) return [];
  return readdirSync(specsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(specsDir, d.name, "spec.md")))
    .map((d) => join(specsDir, d.name, "spec.md"));
}

// Splits spec.md into requirements, each with its scenarios and their step lines.
function parseSpec(md) {
  const reqs = [];
  let req = null;
  let scenario = null;
  for (const line of md.split("\n")) {
    const r = /^###\s+Requirement:\s*(.+)$/.exec(line);
    const s = /^####\s+Scenario:\s*(.+)$/.exec(line);
    if (r) { req = { title: r[1].trim(), scenarios: [] }; reqs.push(req); scenario = null; }
    else if (s && req) { scenario = { title: s[1].trim(), steps: "" }; req.scenarios.push(scenario); }
    else if (/^#{1,3}\s/.test(line)) scenario = null;
    else if (scenario) scenario.steps += line + "\n";
  }
  return reqs;
}

const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function finish(ok, summary, details) {
  console.log(`<details><summary>${summary}</summary>\n\n${details.join("\n")}\n</details>`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `result=${ok ? "pass" : "fail"} (${summary})\n`);
  }
}

function evalSpec() {
  const problems = [];
  const details = [];
  for (const f of ["proposal.md", "design.md", "tasks.md"]) {
    if (!existsSync(join(dir, f))) problems.push(`missing ${f}`);
  }
  const files = specFiles();
  if (!files.length) problems.push("no specs/<capability>/spec.md");

  let reqCount = 0;
  let scenCount = 0;
  let noGiven = 0;
  for (const file of files) {
    for (const req of parseSpec(readText(file))) {
      reqCount++;
      if (!req.scenarios.length) problems.push(`requirement "${req.title}" has no scenario`);
      for (const sc of req.scenarios) {
        scenCount++;
        const missing = ["WHEN", "THEN"].filter((k) => !new RegExp(`\\b${k}\\b`).test(sc.steps));
        if (missing.length) problems.push(`scenario "${sc.title}" lacks ${missing.join("/")}`);
        if (!/\bGIVEN\b/.test(sc.steps)) noGiven++;
      }
    }
  }
  if (noGiven) details.push(`- note: ${noGiven} scenarios have no GIVEN`);

  const tasks = existsSync(join(dir, "tasks.md")) ? readText(join(dir, "tasks.md")) : "";
  if (!namedTestFiles(tasks).length) problems.push("tasks.md names no test file");

  try {
    execFileSync("npx", ["openspec", "validate", change, "--strict", "--no-interactive"], { stdio: "pipe", shell: process.platform === "win32" });
    details.unshift("- `openspec validate --strict`: valid");
  } catch (e) {
    problems.push("openspec validate --strict failed");
    details.unshift("```", String(e.stdout || "") + String(e.stderr || ""), "```");
  }
  if (existsSync(join(dir, "QUESTIONS.md"))) details.push("- note: QUESTIONS.md present");

  // ISSUE_LABELS and ADDS_ADR come from the spec workflow; without them only the change folder decides.
  const labels = (process.env.ISSUE_LABELS || "").split(/[,\n]/).map((l) => l.trim()).filter(Boolean);
  const risk = riskOf({ change, labels, addsAdr: process.env.ADDS_ADR === "1" });
  details.push(risk.risky ? `- risk: high (${risk.reasons.join("; ")}): design template and architect review recommended (gate reviews the design by hand in this experiment)` : "- risk: normal");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `risk=${risk.risky ? "high" : "normal"}\n`);

  const lint = lintChange({ change, light: process.env.MODE === "light", risky: risk.risky });
  problems.push(...lint.problems);
  details.push(...lint.warnings.map((w) => `- warning: ${w}`));
  // MODIFIED blocks that dropped main's text (mycrm #267) or were written before main changed them (#263).
  const modified = checkModified({ change });
  for (const s of modified.stale) problems.push(`main changed MODIFIED \`${s.name}\` (${s.cap}) after this spec was written: rebase it onto main's current text`);
  for (const d of modified.dropped) details.push(`- warning: MODIFIED \`${d.name}\` drops main's line: ${d.line}`);

  const ok = problems.length === 0;
  const summary = `${reqCount} requirements, ${scenCount} scenarios${ok ? "" : `, ${problems.length} problems`}`;
  finish(ok, summary, [...problems.map((p) => `- problem: ${p}`), ...details]);
}

// Test titles in a file: it("title"), test.each(rows)("title") and chained modifiers; Kotlin fun `title`() or
// @DisplayName("title").
function testTitles(files) {
  const names = [];
  for (const f of files.filter((t) => existsSync(t))) {
    const title = f.endsWith(".kt")
      ? /\bfun\s+`([^`]+)`|@DisplayName\(\s*"([^"]+)"/g
      : /\b(?:it|test)(?:\.\w+(?:\((?:[^()]|\([^()]*\))*\))?)*\(\s*(["'`])(.+?)\1/g;
    for (const m of readText(f).matchAll(title)) names.push(normalize(f.endsWith(".kt") ? m[1] ?? m[2] : m[2]));
  }
  return names;
}

const sameSteps = (s) => s.replace(/\s+/g, " ").trim();

// The main spec of a capability before this change: the base commit when the change is already archived
// (FC_COVERAGE_BASE, set by `ai-factory gates`), else the files on disk (the build checks before archiving).
function mainSpecBefore(cap) {
  const path = `openspec/specs/${cap}/spec.md`;
  // An archived change has already merged its scenarios into the main spec on disk: compare with the branch point.
  const base = process.env.FC_COVERAGE_BASE || (change.startsWith("archive/") ? branchPoint() : undefined);
  if (base) {
    try {
      return execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n?/g, "\n");
    } catch {
      return "";
    }
  }
  return existsSync(path) ? readText(path) : "";
}

function branchPoint() {
  for (const ref of ["origin/main", "main"]) {
    try {
      return execFileSync("git", ["merge-base", "HEAD", ref], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {}
  }
  return undefined;
}

// Scenarios a MODIFIED requirement restates without changing them (OpenSpec restates every scenario). Their
// tests already exist somewhere in the repo, usually in files this change does not touch.
function unchangedScenarios(file) {
  const cap = file.split(/[\\/]/).at(-2);
  const before = new Map();
  for (const r of parseSpec(mainSpecBefore(cap))) for (const s of r.scenarios) before.set(normalize(s.title), sameSteps(s.steps));
  const unchanged = new Set();
  for (const r of parseSpec(readText(file))) for (const s of r.scenarios) if (before.get(normalize(s.title)) === sameSteps(s.steps)) unchanged.add(s.title);
  return unchanged;
}

function repoTestFiles() {
  try {
    const re = new RegExp(process.env.FC_TEST_PATTERN || "\\.(test|spec)\\.tsx?$");
    return execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((f) => f && re.test(f));
  } catch {
    return [];
  }
}

function evalCoverage(testFiles) {
  const scenarios = specFiles().flatMap((f) => parseSpec(readText(f)).flatMap((r) => r.scenarios.map((s) => s.title)));
  // Unchanged scenarios of a MODIFIED requirement keep their test in the file the spec names, which the build may not touch.
  const named = specFiles().flatMap((f) => [...readText(f).matchAll(/File:\s*`([^`]+)`/g)].flatMap((m) => namedTestFiles(m[1])));
  const names = testTitles([...new Set([...testFiles, ...named])]);
  const unchanged = new Set(specFiles().flatMap((f) => [...unchangedScenarios(f)]));
  const everywhere = unchanged.size ? testTitles(repoTestFiles()) : [];
  const match = (list, title) => {
    const t = normalize(title);
    return list.some((n) => n === t || n.includes(t) || (n.split(" ").length >= 3 && t.includes(n)));
  };
  // New and changed scenarios need a test in this change's files; unchanged ones may be tested anywhere.
  const covered = (title) => match(names, title) || (unchanged.has(title) && match(everywhere, title));
  const missing = scenarios.filter((s) => !covered(s));
  const ok = scenarios.length > 0 && missing.length === 0;
  const summary = `${scenarios.length - missing.length}/${scenarios.length} scenarios have a test with their title`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `missing=${missing.length}\n`);
  finish(ok, summary, missing.length ? missing.map((s) => `- missing: ${s}`) : ["- all scenarios covered"]);
}

// The scenarios the test writer must cover, by capability: unchanged restated ones already have their test.
// MODIFIED requirements carried in from another capability were the usual miss (mycrm #263).
function listScenarios() {
  for (const f of specFiles()) {
    const unchanged = unchangedScenarios(f);
    const cap = f.split(/[\\/]/).at(-2);
    for (const r of parseSpec(readText(f))) for (const s of r.scenarios) if (!unchanged.has(s.title)) console.log(`- ${cap}: ${s.title}`);
  }
}

if (mode === "spec") evalSpec();
else if (mode === "scenarios") listScenarios();
else if (mode === "coverage") evalCoverage(rest);
else { console.error(`unknown mode ${mode}`); process.exit(2); }
