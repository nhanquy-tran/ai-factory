// Loads the app's .factory/config.yml into the FC_* variables the scripts read, when nothing exported them.
// Workflows and `ai-factory gates` export them; a script run by hand on the desktop
// (`node .factory/core/scripts/factory-eval.mjs spec <change>`) would otherwise use the npm defaults and
// report Android modules or Kotlin tests as problems. Variables that are already set win.
//   node app-config.mjs sh     export lines for a shell script (pack-gates.sh)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { envLines, loadConfig } from "./config.mjs";

export async function ensureAppEnv(root = ".", env = process.env, importYaml = () => import("yaml")) {
  if (env.FC_PACKS !== undefined) return { status: "exported" };
  const file = join(root, ".factory", "config.yml");
  if (!existsSync(file)) return { status: "no-config" };
  let parse;
  try {
    ({ parse } = await importYaml());
  } catch {
    return {
      status: "no-yaml",
      warning:
        "factory: .factory/config.yml was not loaded (the core's dependencies are not installed), so npm defaults apply. " +
        "Run `npx -y github:nhanquy-tran/ai-factory#v1 eval ...`, or `npm --prefix .factory/core ci --omit=dev` once.",
    };
  }
  const { config, problems } = loadConfig(parse(readFileSync(file, "utf8")));
  if (problems.length) return { status: "invalid", warning: `factory: .factory/config.yml: ${problems.join("; ")}` };
  const set = {};
  for (const line of envLines(config, "")) {
    const [k, v] = line.split(/=(.*)/s);
    if (env[k] === undefined) env[k] = set[k] = v ?? "";
  }
  if (env.MODE === undefined) env.MODE = set.MODE = config.mode;
  return { status: "loaded", set };
}

const shQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href && process.argv[2] === "sh") {
  const r = await ensureAppEnv(".");
  if (r.warning) console.error(r.warning);
  for (const [k, v] of Object.entries(r.set ?? {})) console.log(`export ${k}=${shQuote(v)}`);
}
