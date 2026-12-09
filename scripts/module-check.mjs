// Module boundaries (decision 0012), off unless modules.roots is set. A capability is a folder right under a
// root (e.g. apps/api/src/capabilities/contacts, packages/db/src/contacts for the root packages/*/src).
//   1. Code outside a capability imports it only through its index: `.../contacts`, never `.../contacts/repo`.
//   2. With modules.owners on, every table a migration creates names its owner capability in a comment right
//      before it (`-- owner: contacts`), and only that capability's non-test code inserts, updates or deletes
//      its rows; others call the owner's index.
// Usage: node module-check.mjs [root]   Env: FC_MODULE_ROOTS, FC_MODULE_ALIASES (JSON), FC_MODULE_OWNERS,
// FC_SOURCES, FC_MIGRATIONS, FC_TEST_PATTERN. Prints one line per finding; exits 1 when there is one.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";

const CODE = /\.(m?[jt]sx?|cjs)$/;
const INDEX = /^index\.(m?[jt]sx?|cjs)$/;
const stripExt = (p) => p.replace(/\.(m?[jt]sx?|cjs)$/, "");

// Capability folders (repo paths, posix) for roots that may contain one `*` segment.
export function capabilityDirs(root, roots) {
  const out = [];
  const isDir = (p) => existsSync(join(root, p)) && statSync(join(root, p)).isDirectory();
  const expand = (pattern) => {
    const parts = pattern.replace(/\/+$/, "").split("/");
    let paths = [""];
    for (const part of parts) {
      paths = part === "*"
        ? paths.flatMap((p) => (isDir(p || ".") ? readdirSync(join(root, p || ".")).map((d) => (p ? `${p}/${d}` : d)) : []))
        : paths.map((p) => (p ? `${p}/${part}` : part));
      paths = paths.filter(isDir);
    }
    return paths;
  };
  for (const r of roots) for (const dir of expand(r)) for (const d of readdirSync(join(root, dir))) if (isDir(`${dir}/${d}`)) out.push(`${dir}/${d}`);
  return [...new Set(out)].sort((a, b) => b.length - a.length);
}

export const capabilityOf = (path, caps) => caps.find((c) => path === c || path.startsWith(`${c}/`)) ?? null;

export function importSpecifiers(text) {
  const re = /(?:\bimport\s[^'"`;]*?\bfrom\s*|\bexport\s[^'"`;]*?\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g;
  return [...text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1").matchAll(re)].map((m) => m[2]);
}

// The repo path an import points at, or null for a package the app does not map.
export function resolveImport(file, spec, aliases = {}) {
  if (spec.startsWith(".")) return posix.normalize(posix.join(posix.dirname(file), spec));
  for (const [prefix, target] of Object.entries(aliases)) {
    if (spec === prefix.replace(/\/$/, "") || spec.startsWith(prefix)) return posix.normalize(target + spec.slice(prefix.length));
  }
  return null;
}

export function importFindings(files, caps, aliases = {}) {
  const out = [];
  for (const { path, text } of files) {
    const own = capabilityOf(path, caps);
    for (const spec of importSpecifiers(text)) {
      const target = resolveImport(path, spec, aliases);
      if (!target) continue;
      const cap = capabilityOf(stripExt(target), caps);
      if (!cap || cap === own) continue;
      const rest = stripExt(target).slice(cap.length).replace(/^\//, "");
      if (rest === "" || INDEX.test(`${rest}.ts`)) continue;
      out.push(`${path}: imports "${spec}", inside capability ${cap}; import its index ("${cap}") instead`);
    }
  }
  return out;
}

// { table: owner } from migration texts, plus findings for tables without an owner comment.
export function tableOwners(migrations) {
  const owners = {};
  const missing = [];
  const re = /((?:[ \t]*--[^\n]*\n|\s)*)create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|\w+)(?:\s*\.\s*(?:"[^"]+"|\w+))?)/gi;
  for (const { path, text } of migrations) {
    for (const m of text.matchAll(re)) {
      const table = m[2].split(".").pop().replace(/"/g, "").trim().toLowerCase();
      const owner = (m[1].match(/--\s*owner:\s*([\w-]+)/i) || [])[1];
      if (owner) owners[table] = owner;
      else missing.push(`${path}: table ${table} has no owner (add "-- owner: <capability>" right before it)`);
    }
  }
  return { owners, missing };
}

export function writeFindings(files, caps, owners, isTest = () => false) {
  const out = [];
  const known = new Set(caps.map((c) => c.split("/").pop()));
  for (const [table, owner] of Object.entries(owners)) if (!known.has(owner)) out.push(`table ${table}: owner ${owner} is not a capability folder`);
  const tables = Object.keys(owners);
  if (!tables.length) return out;
  const re = new RegExp(String.raw`\b(insert\s+into|update|delete\s+from)\s+(?:\w+\.)?"?(${tables.join("|")})"?\b`, "gi");
  for (const { path, text } of files) {
    if (isTest(path)) continue;
    const own = capabilityOf(path, caps);
    if (!own) continue;
    for (const m of text.matchAll(re)) {
      const table = m[2].toLowerCase();
      if (own.split("/").pop() !== owners[table]) out.push(`${path}: writes table ${table} (${m[1].toLowerCase().replace(/\s+/g, " ")}), owned by ${owners[table]}; call ${owners[table]}'s index instead`);
    }
  }
  return [...new Set(out)];
}

const list = (v) => (v || "").split(",").map((s) => s.trim()).filter(Boolean);

export function moduleCheck(root = ".", env = process.env) {
  const roots = list(env.FC_MODULE_ROOTS);
  if (!roots.length) return [];
  const caps = capabilityDirs(root, roots);
  const aliases = JSON.parse(env.FC_MODULE_ALIASES || "{}");
  const sources = list(env.FC_SOURCES).length ? list(env.FC_SOURCES) : ["apps", "packages"];
  const tracked = execFileSync("git", ["ls-files", "--", ...sources], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n").filter((f) => CODE.test(f) && !/(^|\/)(node_modules|dist|build)\//.test(f) && existsSync(join(root, f)));
  const files = tracked.map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const findings = importFindings(files, caps, aliases);
  if (env.FC_MODULE_OWNERS === "on") {
    const dir = env.FC_MIGRATIONS || "supabase/migrations";
    const migrations = existsSync(join(root, dir))
      ? readdirSync(join(root, dir)).filter((f) => f.endsWith(".sql")).sort().map((f) => ({ path: `${dir}/${f}`, text: readFileSync(join(root, dir, f), "utf8") }))
      : [];
    const { owners, missing } = tableOwners(migrations);
    const testRe = new RegExp(env.FC_TEST_PATTERN || "\\.(test|spec)\\.tsx?$");
    findings.push(...missing, ...writeFindings(files, caps, owners, (p) => testRe.test(p)));
  }
  return findings;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const findings = moduleCheck(process.argv[2] || ".");
  for (const f of findings) console.log(f);
  if (findings.length) {
    console.log(`::error::${findings.length} module boundary finding(s): import a capability through its index, and write a table only from its owner capability.`);
    process.exit(1);
  }
}
