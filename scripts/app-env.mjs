import { readFileSync } from "node:fs";
// App values the workflows export from .factory/config.yml (see config.mjs), with the defaults used
// when a script runs outside a workflow (tests, the desktop gate).
export const envList = (name, fallback = []) => {
  const v = process.env[name];
  return v === undefined ? fallback : v.split(",").map((s) => s.trim()).filter(Boolean);
};

export const migrationsPath = () => (process.env.FC_MIGRATIONS || "supabase/migrations").replace(/\/+$/, "");

export const webRoot = () => (process.env.FC_WEB_ROOT || "apps/web/src").replace(/\/+$/, "");

export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// tests.pattern (config.mjs): which repo paths are test files.
export const testPattern = () => new RegExp(process.env.FC_TEST_PATTERN || "\\.(test|spec)\\.tsx?$");

// Test files named in prose (tasks.md, a scenario's `File:` line): every path-like word the pattern matches.
export const namedTestFiles = (text, re = testPattern()) =>
  [...text.matchAll(/[\w./-]+/g)].map((m) => m[0].replace(/\.+$/, "")).filter((t) => re.test(t));

// Spec and test text with LF line endings: on a Windows checkout (CRLF) a regex `.` stops at `\r`.
export const readText = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
