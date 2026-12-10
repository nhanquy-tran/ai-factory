// Decides whether a spec change is risky enough for the design template and the architect review (ADR 0022).
// Deterministic on purpose: the spec writer cannot talk a change out of review.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { envList, escapeRe, migrationsPath } from "./app-env.mjs";
import { isModule, specRules } from "./spec-lint.mjs";

// The app's sensitive capabilities come from risk.sensitive (always risky when their requirements change) and
// risk.sensitive_data (risky when their requirements change together with a migration) in .factory/config.yml.
const RISK_LABELS = ["full-mode", "privacy", "security"];

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const dirs = (path) => (existsSync(path) ? readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);

// A plan sentence that says the change does something: "None. No table, column or migration" does not (mycrm:
// 22 of 110 changes were rated as migrations only by sentences like that).
const NEGATION = /\b(no|not|without|nor|none|nothing|never)\b/i;
const sentences = (text) => text.split(/(?<=[.;])\s+|\n/);
const affirms = (text, re) =>
  sentences(text).some((s) => {
    const m = re.exec(s);
    return m !== null && !NEGATION.test(s.slice(0, m.index));
  });
// Names an earlier migration ("as migration 0044") or the owner label, not a new migration.
const notNewMigration = /\bmigrations? \d+|\bmigration-approved\b/gi;
// What destructive-sql.mjs holds for the owner's migration-approved label.
const DESTRUCTIVE = /\bmigration-approved\b|\b(drop|truncate)\s+(table|column|constraint|index)\b|\brename\s+(column|table|to)\b|\balter\s+column\b[^.;]*\btype\b/i;

// newCapabilityRisky is risk.new_capability_is_risky; a greenfield app turns it off. sensitiveData is
// risk.sensitive_data (risky only together with a migration); migrationRisky is risk.migration_is_risky.
export function riskOf({
  root = ".",
  change,
  labels = [],
  addsAdr = false,
  sensitive = envList("FC_SENSITIVE"),
  sensitiveData = envList("FC_SENSITIVE_DATA"),
  migrations = migrationsPath(),
  newCapabilityRisky = process.env.FC_NEW_CAPABILITY_RISKY !== "off",
  migrationRisky = process.env.FC_MIGRATION_RISKY !== "off",
  rules = specRules(),
}) {
  const reasons = [];
  const dir = join(root, "openspec", "changes", change);
  const proposal = read(join(dir, "proposal.md"));
  const plan = read(join(dir, "design.md")) + "\n" + read(join(dir, "tasks.md"));
  const touches = (/^Touches:(.*)$/m.exec(proposal)?.[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const existing = new Set(dirs(join(root, "openspec", "specs")));
  const deltaCaps = dirs(join(dir, "specs")).filter((c) => existsSync(join(dir, "specs", c, "spec.md")));

  for (const label of RISK_LABELS) if (labels.includes(label)) reasons.push(`label ${label}`);
  if (newCapabilityRisky) for (const cap of deltaCaps) if (!existing.has(cap)) reasons.push(`new capability ${cap}`);

  const capabilities = new Set([...deltaCaps, ...touches.filter((t) => /^[a-z0-9-]+$/.test(t) && !isModule(t, rules))]);
  if (capabilities.size >= 3) reasons.push(`touches ${capabilities.size} capabilities`);
  const migration =
    touches.some((t) => t.startsWith(migrations)) ||
    affirms(plan.replace(notNewMigration, ""), new RegExp(`${escapeRe(migrations)}|\\bmigrations?\\b`, "i"));
  if (migration && migrationRisky) reasons.push("database migration");
  else if (migration && affirms(plan, DESTRUCTIVE)) reasons.push("destructive migration");
  // A sensitive capability counts when the change has a delta spec for it (its requirements change), not when
  // Touches only names it.
  for (const cap of sensitive) if (deltaCaps.includes(cap)) reasons.push(`sensitive capability ${cap}`);
  if (migration) for (const cap of sensitiveData) if (deltaCaps.includes(cap)) reasons.push(`sensitive data in ${cap} with a migration`);
  const affirmed = plan.replace(/\bno new (npm )?(dependency|dependencies|package|library)\b/gi, "");
  if (/\bnew (npm )?(dependency|package|library)\b|\bnpm (install|i) [a-z@]/i.test(affirmed)) reasons.push("new dependency");
  if (addsAdr) reasons.push("adds an ADR");

  return { risky: reasons.length > 0, reasons };
}
