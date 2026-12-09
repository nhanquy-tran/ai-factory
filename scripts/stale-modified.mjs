#!/usr/bin/env node
// MODIFIED requirements written against an older main silently drop what landed on main since (mycrm #263, #267).
//   node stale-modified.mjs <change>   prints "stale: <cap>: <requirement>" and exits 1 when main changed one since
//                                       the change's delta spec was last written; prints dropped lines as warnings.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readText } from "./app-env.mjs";
import { parseDelta } from "./spec-lint.mjs";

const key = (name) => name.trim().toLowerCase();
const norm = (line) => line.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

// Each requirement of a spec: its title key -> its lines (text and scenarios) up to the next requirement or section.
export function requirementBlocks(md = "") {
  const blocks = new Map();
  let lines = null;
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const r = /^###\s+Requirement:\s*(.+)$/.exec(line);
    if (r) { lines = []; blocks.set(key(r[1]), lines); continue; }
    if (/^#{1,3}\s/.test(line)) { lines = null; continue; }
    if (lines && line.trim()) lines.push(line.trim());
  }
  return blocks;
}

// Lines of main's requirement (sentences, bullets, scenario titles) the MODIFIED block no longer has.
export function droppedLines(mainLines, deltaLines) {
  const kept = new Set(deltaLines.map(norm));
  return mainLines.filter((l) => !kept.has(norm(l)));
}

const git = (root, args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const lastCommit = (root, path) => { try { return git(root, ["log", "-1", "--format=%H", "--", path]).trim(); } catch { return ""; } };
const showAt = (root, sha, path) => { try { return git(root, ["show", `${sha}:${path}`]); } catch { return ""; } };

export function checkModified({ root = ".", change }) {
  const stale = [];
  const dropped = [];
  const specs = join(root, "openspec", "changes", change, "specs");
  if (!existsSync(specs)) return { stale, dropped };
  for (const cap of readdirSync(specs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    const deltaPath = `openspec/changes/${change}/specs/${cap}/spec.md`;
    const mainPath = `openspec/specs/${cap}/spec.md`;
    if (!existsSync(join(root, deltaPath)) || !existsSync(join(root, mainPath))) continue;
    const delta = readText(join(root, deltaPath));
    const modified = parseDelta(delta).sections.MODIFIED;
    if (!modified.length) continue;
    const now = requirementBlocks(readText(join(root, mainPath)));
    const deltaBlocks = requirementBlocks(delta);
    const sha = lastCommit(root, deltaPath);
    const then = sha ? requirementBlocks(showAt(root, sha, mainPath)) : null;
    for (const name of modified) {
      const current = now.get(key(name));
      if (!current) continue;
      const before = then?.get(key(name));
      if (before && before.map(norm).join("\n") !== current.map(norm).join("\n")) stale.push({ cap, name });
      for (const line of droppedLines(current, deltaBlocks.get(key(name)) ?? [])) dropped.push({ cap, name, line });
    }
  }
  return { stale, dropped };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const change = process.argv[2];
  if (!change) { console.error("usage: stale-modified.mjs <change>"); process.exit(2); }
  const { stale, dropped } = checkModified({ change });
  for (const d of dropped) console.log(`dropped: ${d.cap}: ${d.name}: ${d.line}`);
  for (const s of stale) console.log(`stale: ${s.cap}: ${s.name}`);
  process.exit(stale.length ? 1 : 0);
}
