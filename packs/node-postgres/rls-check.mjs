#!/usr/bin/env node
// Every table a migration creates must carry the tenant column and have row level security turned on with at
// least one policy, in the same file. Waivers, as a comment right before the CREATE TABLE:
//   -- factory: no-tenant <reason>   the table has no tenant column (e.g. the tenants table itself)
//   -- factory: no-rls <reason>      the table needs neither (e.g. a global lookup table)
//   node rls-check.mjs <file.sql | folder>...   prints one line per finding, exits 1 when there is one
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const IDENT = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
const NAME = String.raw`(${IDENT}(?:\s*\.\s*${IDENT})?)`;

export const normalize = (name) => name.split(".").pop().trim().replace(/^"|"$/g, "").toLowerCase();

// Blanks comments, strings and dollar-quoted bodies but keeps every offset, so positions match the raw SQL.
function blank(sql) {
  const fill = (m) => m.replace(/[^\n]/g, " ");
  return sql
    .replace(/(\$[A-Za-z_]*\$)[\s\S]*?\1/g, fill)
    .replace(/--[^\n]*/g, fill)
    .replace(/\/\*[\s\S]*?\*\//g, fill)
    .replace(/'(?:[^']|'')*'/g, fill);
}

function bodyAfter(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

const names = (text, re) => [...text.matchAll(re)].map((x) => normalize(x[1]));

export function rlsFindings(sql, { tenantColumn = "workspace_id" } = {}) {
  const text = blank(sql);
  const create = new RegExp(String.raw`\bcreate\s+(?:(?:global|local)\s+)?(?:(temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?${NAME}`, "gi");
  const enabled = names(text, new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+enable\s+row\s+level\s+security`, "gi"));
  const policies = names(text, new RegExp(String.raw`\bcreate\s+policy\s+${IDENT}\s+on\s+${NAME}`, "gi"));
  const findings = [];
  for (const m of text.matchAll(create)) {
    const kind = (m[1] || "").toLowerCase();
    if (kind === "temp" || kind === "temporary") continue;
    const table = normalize(m[2]);
    const rest = text.slice(m.index + m[0].length);
    if (/^\s*partition\s+of\b/i.test(rest)) continue;
    const before = sql.slice(text.lastIndexOf(";", m.index) + 1, m.index);
    const waived = (word) => new RegExp(String.raw`--\s*factory:\s*${word}\s+\S`, "i").test(before);
    if (waived("no-rls")) continue;
    const open = /^\s*\(/.test(rest) ? m.index + m[0].length + rest.indexOf("(") : -1;
    const body = open >= 0 ? bodyAfter(text, open) : "";
    const hasTenant = new RegExp(String.raw`(^|[,(\s])"?${tenantColumn}"?\s`, "i").test(body);
    if (tenantColumn && !waived("no-tenant") && !hasTenant) {
      findings.push(`${table}: no ${tenantColumn} column (add it, or waive with "-- factory: no-tenant <reason>")`);
    }
    if (!enabled.includes(table)) findings.push(`${table}: row level security is not enabled in this file`);
    if (!policies.includes(table)) findings.push(`${table}: no policy in this file`);
  }
  return findings;
}

const sqlFiles = (p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".sql")).sort().map((f) => join(p, f)) : [p]);

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const tenantColumn = process.env.FC_TENANT_COLUMN ?? "workspace_id";
  let count = 0;
  for (const file of process.argv.slice(2).flatMap(sqlFiles)) {
    for (const f of rlsFindings(readFileSync(file, "utf8"), { tenantColumn })) {
      console.log(`${file}: ${f}`);
      count++;
    }
  }
  if (count) {
    console.log(`::error::${count} table finding(s): every table needs ${tenantColumn || "its tenant column"}, row level security and a policy in the migration that creates it.`);
    process.exit(1);
  }
}
