// Static Compose navigation check (Waypoint lesson: screens were built that no user could reach). Runs in
// milliseconds with Node only. Heuristic, tuned for no false positives:
//   - Destinations are `composable(<route>, ...)` calls in Kotlin under any src/main/. The route is a string
//     literal, a constant (`const val WORKOUT_ROUTE = "move/workout/{id}"`), or `<Type>.<Member>.route` of an
//     enum (`enum class Tab(val route: String) { Today("today") }`) or sealed class (`object Home : Screen("home")`).
//   - Navigation targets are the first argument of every `navigate(...)` call and every `startDestination = ...`.
//     A target can be any of the route forms above, a call to a function whose body is a string template
//     (`fun workoutRoute(id: String) = "move/workout/$id"`), or `<x>.route` where `x` is a variable; its type
//     comes from a `x: Type` declaration in the same file (any enum when none is found).
//   - A destination is reachable when a target names the same constant or enum member, resolves to the same
//     route string, or, for a route with arguments, starts with the route's static part before the first `{`.
//     A route with only optional query arguments (`list?filter={f}`) is also reached by its bare path.
//   - When some navigate(x) cannot be resolved (x is a parameter), a constant or literal destination that is also
//     used outside its declaration and its composable(...) counts as reached: it is probably passed to that call.
//   - Destinations with `deepLinks = ...` are entry points. Any other entry point (a deep link handled elsewhere,
//     a notification) opts out with a comment on the composable line or the line above: `// nav-check: <reason>`.
// Usage: node nav-check.mjs [appRoot]   (default: the current directory)
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isMain, lineAt, rel, stripKotlin, walk } from "./kotlin-source.mjs";

// Index where the argument starting at `start` ends (top-level `,` or the closing paren). `masked` has string
// contents blanked, so commas and parens inside strings do not count.
function argEnd(masked, start) {
  let depth = 0;
  for (let j = start; j < masked.length; j++) {
    const c = masked[j];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) return j;
      depth--;
    } else if (c === "," && depth === 0) return j;
  }
  return masked.length;
}

const callEnd = (masked, open) => {
  let j = open;
  while (masked[j] !== ")" && j < masked.length) j = argEnd(masked, j + 1);
  return j;
};

export function classify(arg) {
  arg = arg.trim().replace(/^route\s*=\s*/, "");
  let m;
  if ((m = /^"((?:[^"\\]|\\.)*)"$/.exec(arg))) return { kind: "literal", value: m[1] };
  if ((m = /^([A-Z]\w*)\.(\w+)\.route$/.exec(arg))) return { kind: "member", type: m[1], key: `${m[1]}.${m[2]}` };
  if ((m = /^([a-z_]\w*)\.route$/.exec(arg))) return { kind: "variable", name: m[1] };
  if ((m = /^(\w+)$/.exec(arg))) return { kind: "const", key: m[1] };
  if ((m = /^(?:[\w.]+\.)?(\w+)\s*\(/.exec(arg))) return { kind: "call", name: m[1] };
  return { kind: "expr", text: arg };
}

// Route strings the code declares: constants, enum and sealed-class members, and string-template functions.
function declarations(sources) {
  const consts = new Map();
  const members = new Map();
  const funcs = new Map();
  const add = (map, k, v) => map.set(k, map.has(k) && map.get(k) !== v ? null : v);
  for (const { code } of sources) {
    for (const m of code.matchAll(/\bval\s+(\w+)\s*(?::\s*String\s*)?=\s*"((?:[^"\\\n]|\\.)*)"/g)) add(consts, m[1], m[2]);
    for (const m of code.matchAll(/\bfun\s+(\w+)\s*\([^)]*\)\s*(?::\s*String\s*)?=\s*"((?:[^"\\\n]|\\.)*)"/g)) add(funcs, m[1], m[2]);
    for (const m of code.matchAll(/\bobject\s+(\w+)\s*:\s*(\w+)\s*\(\s*(?:route\s*=\s*)?"([^"\n]*)"/g)) add(members, `${m[2]}.${m[1]}`, m[3]);
    for (const m of code.matchAll(/\benum\s+class\s+(\w+)\s*\(([^)]*)\)\s*(?::[^{]*)?\{([^;}]*)/g)) {
      const index = m[2].split(",").findIndex((p) => /\broute\s*:/.test(p));
      if (index < 0) continue;
      for (const e of m[3].matchAll(/\b([A-Z]\w*)\s*\(([^()]*)\)/g)) {
        const v = /^\s*"([^"]*)"\s*$/.exec(e[2].split(",")[index] ?? "");
        if (v) add(members, `${m[1]}.${e[1]}`, v[1]);
      }
    }
  }
  return { consts, members, funcs };
}

function resolve(t, decl) {
  if (t.kind === "literal") return t.value;
  if (t.kind === "member") return decl.members.get(t.key) ?? null;
  if (t.kind === "const") return decl.consts.get(t.key) ?? null;
  if (t.kind === "call") return decl.funcs.get(t.name) ?? null;
  return null;
}

export function routeMatches(route, target) {
  if (route === target) return true;
  const brace = route.indexOf("{");
  if (brace < 0) return false;
  const q = route.indexOf("?");
  if (q >= 0 && q < brace) return target === route.slice(0, q) || target.startsWith(route.slice(0, q + 1));
  const prefix = route.slice(0, brace);
  return prefix.length > 0 && target.startsWith(prefix);
}

export function navCheck(root = ".") {
  const sources = walk(root)
    .map((full) => ({ full, file: rel(root, full) }))
    .filter(({ file }) => isMain(file) && file.endsWith(".kt"))
    .map(({ full, file }) => {
      const raw = readFileSync(full, "utf8");
      return { file, raw, code: stripKotlin(raw), masked: stripKotlin(raw, { blankStrings: true }) };
    });
  const decl = declarations(sources);
  const destinations = [];
  const targets = [];
  for (const { file, raw, code, masked } of sources) {
    for (const m of masked.matchAll(/(?<![\w@.])composable\s*\(/g)) {
      const start = m.index + m[0].length;
      const line = lineAt(code, m.index);
      const rawLines = raw.split("\n");
      const optOut = /\/\/\s*nav-check:/.test(rawLines[line - 1] ?? "") || /^\s*\/\/\s*nav-check:/.test(rawLines[line - 2] ?? "");
      const deepLinks = /\bdeepLinks\s*=/.test(masked.slice(start, callEnd(masked, start - 1)));
      if (!optOut && !deepLinks) destinations.push({ file, line, ...classify(code.slice(start, argEnd(masked, start))) });
    }
    for (const m of masked.matchAll(/(?:(?<![\w])navigate\s*\(|\bstartDestination\s*=)/g)) {
      const start = m.index + m[0].length;
      const t = classify(code.slice(start, argEnd(masked, start)));
      if (t.kind === "variable") t.type = new RegExp(`\\b${t.name}\\s*:\\s*([A-Z]\\w*)`).exec(code)?.[1] ?? null;
      targets.push(t);
    }
  }

  // A navigate(x) whose x cannot be resolved may receive a route passed along from elsewhere, so a constant or
  // literal destination that the code also uses outside its declaration and its composable(...) counts as reached.
  const unresolved = targets.some((t) => t.kind !== "variable" && resolve(t, decl) === null);
  const all = sources.map((s) => s.code).join("\n");
  const count = (re) => (all.match(re) ?? []).length;
  const passedAlong = (d) =>
    (d.kind === "const" && count(new RegExp(`\\b${d.key}\\b`, "g")) > 2) ||
    (d.kind === "literal" && count(new RegExp(`"${d.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "g")) > 1);

  const reached = (d) => {
    const route = resolve(d, decl);
    if (unresolved && passedAlong(d)) return true;
    return targets.some((t) => {
      if (t.kind === "variable") return d.kind === "member" && (t.type === null || t.type === d.type);
      if (d.key && t.key === d.key) return true;
      if (d.kind === "expr" && t.kind === "expr") return d.text === t.text;
      const target = resolve(t, decl);
      return route !== null && target !== null && routeMatches(route, target);
    });
  };

  return destinations
    .filter((d) => !reached(d))
    .map((d) => `${d.file}:${d.line}: route ${resolve(d, decl) ?? d.key ?? d.text ?? d.name} has no navigate(...) call or start destination; users cannot reach it`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = navCheck(process.argv[2] ?? ".");
  for (const p of problems) console.error(`nav: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
