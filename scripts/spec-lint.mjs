// Spec checks the gate used to make by hand (factory audit v5, R2). Used by factory-eval.mjs spec.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { envList, escapeRe, migrationsPath, webRoot } from "./app-env.mjs";
import { specProblems } from "./config.mjs";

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

// Sections that answer the gaps behind the night's gate fixes; "None." is a valid answer on each line.
export const SECTION_LINES = {
  Wiring: ["Forms:", "Navigation:"],
  Access: ["Read:", "Write:", "Filter:", "Volume:", "Access columns:"],
};

// The npm/Next.js rules; read at call time because two of them follow FC_WEB_ROOT and FC_MIGRATIONS.
export const defaultSpecRules = () => ({
  max_names: MAX_NAMES,
  warn_names: WARN_NAMES,
  max_pages: MAX_PAGES,
  light_scenarios: LIGHT_SCENARIOS,
  full_scenarios: 30,
  page_pattern: "apps/web/src/app/[\\w./()[\\]-]*page\\.tsx",
  ui_pattern: `\\.tsx\\b|${escapeRe(webRoot())}/app/`,
  data_pattern: `${escapeRe(migrationsPath())}|lib\\/data\\/|\\bRLS\\b|\\.from\\(|\\.rpc\\(`,
  module_pattern: "",
  wiring_lines: SECTION_LINES.Wiring,
  access_lines: SECTION_LINES.Access,
});

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");

function appSpecRules() {
  const raw = process.env.FC_SPEC_RULES;
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error("FC_SPEC_RULES is not valid JSON"); }
}

// Built-in rules, then each pack's packs/<pack>/spec-rules.json in config order, then the app's `spec:`.
export function specRules({ packs = envList("FC_PACKS"), app = appSpecRules(), core = CORE } = {}) {
  const layers = [];
  for (const pack of packs) {
    const file = join(core, "packs", pack, "spec-rules.json");
    if (existsSync(file)) layers.push([`packs/${pack}/spec-rules.json`, JSON.parse(readFileSync(file, "utf8"))]);
  }
  layers.push(["spec", app]);
  const rules = defaultSpecRules();
  for (const [where, layer] of layers) {
    const problems = specProblems(layer, where);
    if (problems.length) throw new Error(problems.join("; "));
    Object.assign(rules, layer);
  }
  return rules;
}

const matcher = (pattern, flags = "") => (pattern ? new RegExp(pattern, flags) : null);

export function sizeOf(text, rules = specRules()) {
  const names = new Set(
    [...text.matchAll(/`([A-Za-z_]\w*)(?:\(|`)/g)].map((m) => m[1]).filter((n) => /[a-z][A-Z]|^[A-Z][a-z]/.test(n)),
  );
  const page = matcher(rules.page_pattern, "g");
  const pages = new Set(page ? [...text.matchAll(page)].map((m) => m[0]) : []);
  return { names: names.size, pages: pages.size };
}

// Touches entries that are modules or hot paths (Gradle `app`, `core/ui`), never capabilities.
export const isModule = (touch, rules) => Boolean(matcher(rules.module_pattern)?.test(touch));

function sectionProblems(design, section, labels) {
  const lines = design.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${section}\\b`).test(l));
  if (start === -1) return [`design.md lacks \`## ${section}\`${labels.length ? ` (${labels.join(" ")})` : ""}`];
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const body = lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
  return labels
    .filter((label) => !new RegExp(`^\\s*(?:[-*]\\s*)?\\**${label.slice(0, -1)}\\**:`, "im").test(body))
    .map((label) => `design.md \`## ${section}\` has no \`${label}\` line`);
}

export function lintChange({ root = ".", change, light = false, risky = false, rules = specRules() }) {
  const problems = [];
  const warnings = [];
  const dir = join(root, "openspec", "changes", change);
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  const proposal = read("proposal.md");
  const design = read("design.md");
  const plan = proposal + "\n" + design + "\n" + read("tasks.md");

  const size = sizeOf(proposal + "\n" + design, rules);
  if (size.names > rules.max_names) problems.push(`too large for one build: ${size.names} named functions, actions or types (limit ${rules.max_names}); split the issue`);
  else if (size.names > rules.warn_names) warnings.push(`${size.names} named functions, actions or types; above ${rules.warn_names} builds often need the debugger`);
  if (size.pages > rules.max_pages) problems.push(`too large for one build: ${size.pages} pages (limit ${rules.max_pages}); split the issue`);
  if (matcher(rules.ui_pattern)?.test(plan)) problems.push(...sectionProblems(design, "Wiring", rules.wiring_lines));
  if (matcher(rules.data_pattern)?.test(plan)) problems.push(...sectionProblems(design, "Access", rules.access_lines));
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

  // Capabilities are bare kebab-case names; paths, file names and spec.module_pattern matches are hot files, not checked here.
  for (const t of touches) {
    if (/^[a-z0-9-]+$/.test(t) && !isModule(t, rules) && !existing.has(t) && !capabilities.includes(t)) {
      problems.push(`Touches names "${t}", which is not a capability in openspec/specs or this change`);
    }
  }

  if (risky) {
    for (const section of DESIGN_SECTIONS) {
      if (!new RegExp(`^##\\s+${section}\\b`, "im").test(design)) problems.push(`design.md lacks \`## ${section}\` (required for risky changes)`);
    }
  }

  const limit = light ? rules.light_scenarios : rules.full_scenarios;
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
