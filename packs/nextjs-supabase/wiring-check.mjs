// Static wiring check (factory review of 28 Nov 2026, F1): the overnight run merged an app with no
// stylesheet and a sign-in form without a handler while every gate was green. This check runs in
// milliseconds inside `npm run check`, so it adds no build time.
//   1. The root layout imports a stylesheet.
//   2. Every <form> has an action, a GET method or an onSubmit handler.
//   3. Every page route is linked or redirected to from some other source file.
// Usage: node .factory/core/packs/nextjs-supabase/wiring-check.mjs [webRoot]   (default apps/web/src)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = join(dir, d.name);
    if (d.isDirectory()) return d.name === "node_modules" || d.name.startsWith(".") ? [] : walk(full);
    return [full];
  });
}

const isSource = (f) => /\.(ts|tsx)$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith(".d.ts");

// apps/web/src/app/(app)/try/[id]/page.tsx -> /try/[id]
export function routeOf(appDir, pageFile) {
  const parts = relative(appDir, pageFile).split(sep).slice(0, -1).filter((p) => !/^\(.*\)$/.test(p));
  return "/" + parts.join("/");
}

// A dynamic route is reachable when a link builds its static prefix, e.g. `/try/${id}` for /try/[id].
export function linkPrefix(route) {
  const i = route.indexOf("[");
  return i === -1 ? route : route.slice(0, i);
}

// Blanks out comments but keeps line numbers; `//` is a comment only at the start of a line, so URLs survive.
const withoutComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");

export function formProblems(file, text) {
  const problems = [];
  text = withoutComments(text);
  for (const m of text.matchAll(/<form\b([^>]*)>/g)) {
    const attrs = m[1];
    // A wrapper component that forwards its props ({...props}) passes the caller's action through.
    const ok = /\baction=/.test(attrs) || /\bonSubmit=/.test(attrs) || /\bmethod=["']get["']/i.test(attrs) || /\{\s*\.\.\.\w+\s*\}/.test(attrs);
    if (!ok) {
      const line = text.slice(0, m.index).split("\n").length;
      problems.push(`${file}:${line}: <form> has no action, onSubmit or method="get"; it cannot submit anything`);
    }
  }
  return problems;
}

export function wiringCheck(webRoot = "apps/web/src") {
  const problems = [];
  const appDir = join(webRoot, "app");
  const files = walk(webRoot).filter(isSource);
  const text = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

  const layout = join(appDir, "layout.tsx");
  if (!existsSync(layout)) problems.push(`${layout} is missing`);
  else if (!/^import\s+["'][^"']+\.css["']/m.test(readFileSync(layout, "utf8"))) {
    problems.push(`${layout} imports no stylesheet; every page would render unstyled`);
  }

  for (const [f, t] of text) if (f.endsWith(".tsx")) problems.push(...formProblems(f, t));

  for (const page of files.filter((f) => f.startsWith(appDir) && /[\\/]page\.tsx$/.test(f))) {
    const route = routeOf(appDir, page);
    if (route === "/") continue;
    const prefix = linkPrefix(route).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const end = route.includes("[") ? "" : "(?:[\"'`?#]|$)";
    const linked = new RegExp(`["'\`]${prefix}${end}`, "m");
    const reachable = [...text].some(([f, t]) => f !== page && linked.test(t));
    if (!reachable) problems.push(`${page}: route ${route} is not linked or redirected to from any other file; users cannot reach it`);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = wiringCheck(process.argv[2]);
  for (const p of problems) console.error(`wiring: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
