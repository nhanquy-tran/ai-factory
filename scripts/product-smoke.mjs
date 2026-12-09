// Opens every page of the running app in Chromium, keeps a full-page screenshot of each and writes the results.
// Playwright comes from PW_DIR (installed by the workflow, not an app dependency).
// Usage: node product-smoke.mjs <out-dir>   Env: PW_DIR, FC_PRODUCT_URL, FC_PRODUCT_PAGES, FC_PRODUCT_STORAGE_STATE,
// FC_PRODUCT_IGNORE_CONSOLE. Writes <out-dir>/results.json and <out-dir>/<n>-<page>.png; exits 1 when a page fails.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pageVerdict } from "./product-rules.mjs";

const out = process.argv[2] || "product-check";
mkdirSync(out, { recursive: true });
const { chromium } = createRequire(join(process.env.PW_DIR || process.cwd(), "noop.js"))("playwright");
const base = (process.env.FC_PRODUCT_URL || "http://localhost:3000").replace(/\/+$/, "");
const pages = (process.env.FC_PRODUCT_PAGES || "/").split(",").map((p) => p.trim()).filter(Boolean);
const state = process.env.FC_PRODUCT_STORAGE_STATE;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...(state && existsSync(state) ? { storageState: state } : {}) });
const results = [];
for (const [i, path] of pages.entries()) {
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  const seen = { status: undefined, textLength: 0, error: undefined };
  try {
    const res = await page.goto(base + path, { waitUntil: "networkidle", timeout: 30_000 });
    seen.status = res?.status();
    seen.textLength = (await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "")).trim().length;
  } catch (e) {
    seen.error = String(e.message || e).split("\n")[0];
  }
  const shot = `${String(i + 1).padStart(2, "0")}-${path.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "home"}.png`;
  await page.screenshot({ path: join(out, shot), fullPage: true }).catch(() => {});
  const v = pageVerdict({ ...seen, pageErrors, consoleErrors }, process.env.FC_PRODUCT_IGNORE_CONSOLE || "");
  results.push({ path, status: seen.status, screenshot: shot, ...v });
  console.log(`${v.ok ? "pass" : "FAIL"} ${path} ${seen.status ?? ""} ${v.problems.join("; ")}`);
  await page.close();
}
await browser.close();
writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
