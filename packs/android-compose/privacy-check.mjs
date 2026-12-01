// Static privacy check for on-device apps (PulsePath ADR 0001: health data stays on the phone). Runs in
// milliseconds with Node only, so it adds no Gradle time.
//   1. No src/main/AndroidManifest.xml requests android.permission.INTERNET, unless the entry carries
//      tools:node="remove" (it strips a library's permission from the merged manifest).
//   2. No Kotlin or Java under src/main/ imports or uses an HTTP client (OkHttp, Ktor client, Retrofit,
//      HttpURLConnection, URL.openConnection/openStream, HttpClient).
//   3. With FC_ANDROID_NO_LOGGING=on: no android.util.Log, Log.x(, print(, println(, printStackTrace( or Timber.
// Modules listed in FC_ANDROID_NETWORK_MODULES (comma list of module paths such as data/ai-summary or
// :data:ai-summary) may use the network; logging stays forbidden everywhere. The module of a file is its
// path up to /src/. Comments are ignored.
// Usage: node privacy-check.mjs [appRoot]   (default: the current directory)
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isMain, lineAt, moduleOf, rel, stripKotlin, walk } from "./kotlin-source.mjs";

const NETWORK = [
  [/\bimport\s+(okhttp3|io\.ktor\.client|retrofit2|java\.net\.http|java\.net\.HttpURLConnection|javax\.net\.ssl\.HttpsURLConnection)\b/, (m) => `imports ${m[1]}`],
  [/\b(okhttp3|io\.ktor\.client|retrofit2)\./, (m) => `uses ${m[1]}`],
  [/\b(OkHttpClient|HttpsURLConnection|HttpURLConnection|HttpClient)\b/, (m) => `uses ${m[1]}`],
  [/\.(openConnection|openStream)\s*\(/, (m) => `calls ${m[1]}()`],
];

const LOGGING = [
  [/\bandroid\.util\.Log\b/, () => "uses android.util.Log"],
  [/(?<![\w.])Log\.(v|d|i|w|e|wtf)\s*\(/, (m) => `calls Log.${m[1]}()`],
  [/(?<![\w.])(println|print)\s*\(/, (m) => `calls ${m[1]}()`],
  [/\.printStackTrace\s*\(/, () => "calls printStackTrace()"],
  [/\bTimber\./, () => "uses Timber"],
];

export const normalizeModule = (m) => m.trim().replace(/:/g, "/").replace(/^\/+|\/+$/g, "") || ".";

export function settingsFromEnv(env = process.env) {
  const networkModules = (env.FC_ANDROID_NETWORK_MODULES ?? "").split(",").map(normalizeModule).filter((m) => m !== ".");
  return { networkModules, noLogging: (env.FC_ANDROID_NO_LOGGING ?? "off").trim().toLowerCase() === "on" };
}

export function manifestProblems(file, text, allowed = false) {
  if (allowed) return [];
  const problems = [];
  text = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));
  for (const m of text.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*>/g)) {
    if (!/android:name\s*=\s*["']android\.permission\.INTERNET["']/.test(m[0])) continue;
    if (/tools:node\s*=\s*["']remove["']/.test(m[0])) continue;
    problems.push(`${file}:${lineAt(text, m.index)}: requests android.permission.INTERNET; health data stays on the phone (remove it with tools:node="remove" or list the module in FC_ANDROID_NETWORK_MODULES)`);
  }
  return problems;
}

export function kotlinProblems(file, text, { network = true, logging = false } = {}) {
  const problems = [];
  const groups = [
    ...(network ? [[NETWORK, "health data stays on the phone; only FC_ANDROID_NETWORK_MODULES may reach the network"]] : []),
    ...(logging ? [[LOGGING, "logging is off (FC_ANDROID_NO_LOGGING=on); logs can leak health data"]] : []),
  ];
  stripKotlin(text, { blankStrings: true }).split("\n").forEach((line, i) => {
    for (const [rules, why] of groups) {
      const hit = rules.map(([re, what]) => [re.exec(line), what]).find(([m]) => m);
      if (hit) problems.push(`${file}:${i + 1}: ${hit[1](hit[0])}; ${why}`);
    }
  });
  return problems;
}

export function privacyCheck(root = ".", { networkModules = [], noLogging = false } = {}) {
  const allowed = new Set(networkModules.map(normalizeModule));
  const problems = [];
  for (const full of walk(root)) {
    const file = rel(root, full);
    if (!isMain(file)) continue;
    const networkOk = allowed.has(moduleOf(file));
    if (file.endsWith("/src/main/AndroidManifest.xml") || file === "src/main/AndroidManifest.xml") {
      problems.push(...manifestProblems(file, readFileSync(full, "utf8"), networkOk));
    } else if (/\.(kt|java)$/.test(file)) {
      problems.push(...kotlinProblems(file, readFileSync(full, "utf8"), { network: !networkOk, logging: noLogging }));
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = privacyCheck(process.argv[2] ?? ".", settingsFromEnv());
  for (const p of problems) console.error(`privacy: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
