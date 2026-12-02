// Scope for a local build's check and build (config `scope:`, pack defaults in packs/<pack>/scope.json).
// A change that touches no shared path (full_paths) and changes at most max_modules Gradle modules runs check and
// build for those modules only; CI still runs the full suite. With full_on_risk (the default), a risk-high change
// runs in full too; the android-compose pack turns that off (PulsePath M4/M5: 5-8 min per story on a laptop).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CORE } from "./onboard.mjs";

// Paths that never change a module's code: specs, docs and the factory's own files.
const NOT_CODE = /^(openspec|docs|\.factory|\.claude)\//;

// ":feature:today" for feature/today/src/main/Today.kt; "" for a file of the root project; undefined outside a module.
export function gradleModuleOf(root, path) {
  let dir = dirname(path);
  for (;;) {
    if (existsSync(join(root, dir, "build.gradle.kts")) || existsSync(join(root, dir, "build.gradle"))) {
      return dir === "." ? "" : `:${dir.split("/").join(":")}`;
    }
    if (dir === "." || dir === "/" || dir === "") return undefined;
    dir = dirname(dir);
  }
}

// The pack's defaults, then the app's `scope:` (raw, so a key the app leaves out keeps the pack's value).
export function scopeSettings(packs, appScope = {}) {
  const merged = { enabled: false, full_paths: "", max_modules: 1, full_on_risk: true, check: "", build: "" };
  for (const p of packs) {
    const file = join(CORE, "packs", p, "scope.json");
    if (existsSync(file)) Object.assign(merged, JSON.parse(readFileSync(file, "utf8")));
  }
  return { ...merged, ...appScope };
}

export function decideScope({ root, changed, risk, scope }) {
  if (!scope.enabled) return { scoped: false, reason: "scope off" };
  if (risk.risky && scope.full_on_risk !== false) return { scoped: false, reason: `risk high (${risk.reasons.join("; ")})` };
  const code = changed.filter((p) => !NOT_CODE.test(p));
  const full = scope.full_paths ? new RegExp(scope.full_paths) : null;
  const shared = full && code.find((p) => full.test(p));
  if (shared) return { scoped: false, reason: `touches ${shared}` };
  const modules = new Set();
  for (const p of code) {
    const m = gradleModuleOf(root, p);
    if (m === "" || m === undefined) return { scoped: false, reason: `changes ${p} outside a module` };
    modules.add(m);
  }
  if (modules.size > scope.max_modules) return { scoped: false, reason: `changes ${modules.size} modules (${[...modules].join(", ")})` };
  return { scoped: true, modules: [...modules].sort(), reason: risk.risky ? "risk high, scoped by the pack" : "risk normal" };
}

// "./gradlew {modules:testDebugUnitTest} traceCheck" with [":feature:today"] -> "./gradlew :feature:today:testDebugUnitTest traceCheck".
export function expandScope(template, modules) {
  return template.replace(/\{modules:([\w-]+)\}/g, (_, task) => modules.map((m) => `${m}:${task}`).join(" ")).replace(/\s+/g, " ").trim();
}
