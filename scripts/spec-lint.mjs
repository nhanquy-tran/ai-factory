// Spec checks the gate used to make by hand (factory audit v5, R2). Used by factory-eval.mjs spec.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { escapeRe, migrationsPath, webRoot } from "./app-env.mjs";

const key = (name) => name.trim().toLowerCase();
const dirs = (path) => (existsSync(path) ? readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);

// Requirement names per delta section (ADDED, MODIFIED, REMOVED, RENAMED) plus scenario count and Purpose.
// openspec validate --strict rejects longer requirement text in the main specs, so the build would fail at archive time.
export const MAX_REQUIREMENT_TEXT = 500;

export function parseDelta(md) {
  const sections = { ADDED: [], MODIFIED: [], REMOVED: [], RENAMED: [] };
  const texts = [];
  let section = null;
  let scenarios = 0;
  let current = null;
  for (const line of md.split("\n")) {
    const s = /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements/i.exec(line);
    if (s) { section = s[1].toUpperCase(); current = null; continue; }
    if (/^##\s/.test(line)) { section = null; current = null; continue; }
    const r = /^###\s+Requirement:\s*(.+)$/.exec(line);
    if (r && section) {
      sections[section].push(r[1].trim());
      current = section === "REMOVED" ? null : { name: r[1].trim(), text: "" };
      if (current) texts.push(current);
      continue;
    }
    if (/^####\s+Scenario:/.test(line)) { scenarios++; current = null; continue; }
    if (current && line.trim()) current.text += (current.text ? " " : "") + line.trim();
  }
  return { sections, scenarios, texts, hasPurpose: /^##\s+Purpose\b/m.test(md) };
}

function mainRequirements(root, capability) {
  const file = join(root, "openspec", "specs", capability, "spec.md");
  if (!existsSync(file)) return null;
  const names = [...readFileSync(file, "utf8").matchAll(/^###\s+Requirement:\s*(.+)$/gm)].map((m) => key(m[1]));
  return new Set(names);
}

function changedRequirements(root, change) {
  const out = [];
  for (const cap of dirs(join(root, "openspec", "changes", change, "specs"))) {
    const file = join(root, "openspec", "changes", change, "specs", cap, "spec.md");
    if (!existsSync(file)) continue;
    const { sections } = parseDelta(readFileSync(file, "utf8"));
    for (const name of [...sections.MODIFIED, ...sections.REMOVED]) out.push({ cap, name });
  }
  return out;
}

// Sections a risky change's design.md must have (ADR 0022); "None." is a valid answer.
export const DESIGN_SECTIONS = ["Data model", "Contracts", "Failure modes", "Alternatives", "ADR impact"];

// Size gate (factory review of 28 Nov 2026, F5). Counts backticked camelCase or PascalCase names
// (functions, actions, components, types), not data ids. Calibrated on Waypoint's 57 changes: the two
// items too big for one build named 21 and 18; every other change named 8 or fewer.
export const MAX_NAMES = 12;
export const WARN_NAMES = 8;
export const MAX_PAGES = 2;
export const LIGHT_SCENARIOS = 12;

export function sizeOf(text) {
  const names = new Set(
    [...text.matchAll(/`([A-Za-z_]\w*)(?:\(|`)/g)].map((m) => m[1]).filter((n) => /[a-z][A-Z]|^[A-Z][a-z]/.test(n)),
  );
  const pages = new Set([...text.matchAll(/apps\/web\/src\/app\/[\w./()[\]-]*page\.tsx/g)].map((m) => m[0]));
  return { names: names.size, pages: pages.size };
}

// Sections that answer the gaps behind the night's gate fixes; "None." is a valid answer on each line.
export const SECTION_LINES = {
  Wiring: ["Forms:", "Navigation:"],
  Access: ["Read:", "Write:", "Filter:", "Volume:", "Access columns:"],
};
const hasUi = (plan) => new RegExp(`\\.tsx\\b|${escapeRe(webRoot())}/app/`).test(plan);
const hasData = (plan) => new RegExp(`${escapeRe(migrationsPath())}|lib\\/data\\/|\\bRLS\\b|\\.from\\(|\\.rpc\\(`).test(plan);

function sectionProblems(design, section) {
  const lines = design.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${section}\\b`).test(l));
  if (start === -1) return [`design.md lacks \`## ${section}\` (${SECTION_LINES[section].join(" ")})`];
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const body = lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
  return SECTION_LINES[section]
    .filter((label) => !new RegExp(`^\\s*(?:[-*]\\s*)?\\**${label.slice(0, -1)}\\**:`, "im").test(body))
    .map((label) => `design.md \`## ${section}\` has no \`${label}\` line`);
}

export function lintChange({ root = ".", change, light = false, risky = false }) {
  const problems = [];
  const warnings = [];
  const dir = join(root, "openspec", "changes", change);
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  const proposal = read("proposal.md");
  const design = read("design.md");
  const plan = proposal + "\n" + design + "\n" + read("tasks.md");

  const size = sizeOf(proposal + "\n" + design);
  if (size.names > MAX_NAMES) problems.push(`too large for one build: ${size.names} named functions, actions or types (limit ${MAX_NAMES}); split the issue`);
  else if (size.names > WARN_NAMES) warnings.push(`${size.names} named functions, actions or types; above ${WARN_NAMES} builds often need the debugger`);
  if (size.pages > MAX_PAGES) problems.push(`too large for one build: ${size.pages} pages (limit ${MAX_PAGES}); split the issue`);
  if (hasUi(plan)) problems.push(...sectionProblems(design, "Wiring"));
  if (hasData(plan)) problems.push(...sectionProblems(design, "Access"));
  if (!/^Depends on:/m.test(proposal)) problems.push("proposal.md has no `Depends on:` line");
  const touchesLine = /^Touches:(.*)$/m.exec(proposal);
  if (!touchesLine) problems.push("proposal.md has no `Touches:` line");
  const touches = (touchesLine?.[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean);

  const capabilities = dirs(join(dir, "specs")).filter((c) => existsSync(join(dir, "specs", c, "spec.md")));
  const existing = new Set(dirs(join(root, "openspec", "specs")));
  let scenarios = 0;

  for (const cap of capabilities) {
    const delta = parseDelta(readFileSync(join(dir, "specs", cap, "spec.md"), "utf8"));
    scenarios += delta.scenarios;
    for (const { name, text } of delta.texts) {
      if (text.length > MAX_REQUIREMENT_TEXT) problems.push(`${cap}: "${name}" text is ${text.length} characters; keep it at ${MAX_REQUIREMENT_TEXT} or less (move detail into scenarios or split it)`);
    }
    const main = mainRequirements(root, cap);
    if (!main) {
      if (!delta.hasPurpose) problems.push(`${cap}: new capability needs a \`## Purpose\` section`);
    } else {
      for (const name of delta.sections.ADDED) if (main.has(key(name))) problems.push(`${cap}: "${name}" already exists; use MODIFIED`);
      for (const kind of ["MODIFIED", "REMOVED"]) {
        for (const name of delta.sections[kind]) if (!main.has(key(name))) problems.push(`${cap}: ${kind} "${name}" does not exist in openspec/specs`);
      }
    }
    if (touchesLine && !touches.includes(cap)) problems.push(`Touches does not list ${cap}`);
  }

  // Capabilities are bare kebab-case names; paths and file names are hot files, not checked here.
  for (const t of touches) {
    if (/^[a-z0-9-]+$/.test(t) && !existing.has(t) && !capabilities.includes(t)) {
      problems.push(`Touches names "${t}", which is not a capability in openspec/specs or this change`);
    }
  }

  if (risky) {
    for (const section of DESIGN_SECTIONS) {
      if (!new RegExp(`^##\\s+${section}\\b`, "im").test(design)) problems.push(`design.md lacks \`## ${section}\` (required for risky changes)`);
    }
  }

  const limit = light ? LIGHT_SCENARIOS : 30;
  if (scenarios > limit) problems.push(`${scenarios} scenarios; the ${light ? "light-mode" : "full-mode"} limit is ${limit} (split the issue)`);

  const mine = changedRequirements(root, change);
  for (const other of dirs(join(root, "openspec", "changes")).filter((c) => c !== change && c !== "archive")) {
    for (const theirs of changedRequirements(root, other)) {
      const clash = mine.find((m) => m.cap === theirs.cap && key(m.name) === key(theirs.name));
      if (clash) warnings.push(`${clash.cap}: "${clash.name}" is also changed by open change ${other}; state the order in Depends on`);
    }
  }

  return { problems, warnings, scenarios };
}
