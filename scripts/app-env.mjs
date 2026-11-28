// App values the workflows export from .factory/config.yml (see config.mjs), with the defaults used
// when a script runs outside a workflow (tests, the desktop gate).
export const envList = (name, fallback = []) => {
  const v = process.env[name];
  return v === undefined ? fallback : v.split(",").map((s) => s.trim()).filter(Boolean);
};

export const migrationsPath = () => (process.env.FC_MIGRATIONS || "supabase/migrations").replace(/\/+$/, "");

export const webRoot = () => (process.env.FC_WEB_ROOT || "apps/web/src").replace(/\/+$/, "");

export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
