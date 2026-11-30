// Recomputes the deterministic evidence of a factory PR after a push and writes it into the PR body as
// "## Evidence (latest push)", above the build-time table (features.evidence, from Family Guardian).
// Reviewers and the gate read this one.
// Env: GH_TOKEN, GITHUB_REPOSITORY, PR, HEAD_SHA, FC_CHECK, FC_WEB_ROOT, FC_TEST_RUN, FC_TEST_PATTERN,
// FC_ACCEPTANCE_DIR, DRY_RUN. Runs in a checkout of the
// PR head with dependencies installed.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { namedTestFiles, testPattern } from "./app-env.mjs";

const START = "<!-- evidence:latest:start -->";
const END = "<!-- evidence:latest:end -->";

// Replaces the previous latest-push section, or puts the first one above the build-time evidence.
export function mergeSection(body, section) {
  const marked = new RegExp(`${START}[\\s\\S]*?${END}\\n?`);
  if (marked.test(body)) return body.replace(marked, () => section);
  if (/^## Evidence/m.test(body)) return body.replace(/^## Evidence/m, () => `${section}\n## Evidence`);
  return `${body}\n\n${section}`;
}

// A scenario's `File:` may be relative to the web source root (FC_WEB_ROOT).
export function testPath(file, webRoot = process.env.FC_WEB_ROOT || "apps/web/src", exists = existsSync) {
  if (exists(file)) return file;
  const under = join(webRoot, file).replace(/\\/g, "/");
  return exists(under) ? under : null;
}

const stripAnsi = (s) => s.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "");

function main() {
  const { GITHUB_REPOSITORY: repo, PR: pr, HEAD_SHA: head = "" } = process.env;
  const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
  const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32" });
  const evalScript = join(dirname(fileURLToPath(import.meta.url)), "factory-eval.mjs");
  const [testCmd, ...testArgs] = (process.env.FC_TEST_RUN || "npx vitest run").split(/\s+/);
  const runTests = (files) => run(testCmd, [...testArgs, ...files]);
  const acceptanceDir = process.env.FC_ACCEPTANCE_DIR || "acceptance";

  const body = sh("gh", ["pr", "view", pr, "--repo", repo, "--json", "body", "-q", ".body"]);
  const change = /OpenSpec change: `openspec\/changes\/([^`/]+)`/.exec(body)?.[1];
  if (!change) {
    console.log("No OpenSpec change in the PR body; nothing to refresh.");
    return;
  }

  const archived = existsSync("openspec/changes/archive")
    ? readdirSync("openspec/changes/archive").filter((d) => d.endsWith(`-${change}`)).sort().pop()
    : undefined;
  const changeRef = existsSync(`openspec/changes/${change}`) ? change : archived ? `archive/${archived}` : null;
  const changeDir = changeRef && `openspec/changes/${changeRef}`;

  const testsSha = sh("git", ["log", "--format=%H", "-1", `--grep=^test: scenarios for ${change} `]);
  const testFiles = testsSha
    ? sh("git", ["show", "--name-only", "--format=", testsSha]).split("\n").filter((f) => testPattern().test(f) && !f.startsWith(`${acceptanceDir}/`))
    : [];

  // Tests named in the change's own scenarios ("File: `path`") also count, e.g. existing tests a MODIFIED requirement keeps.
  if (changeDir && existsSync(`${changeDir}/specs`)) {
    for (const cap of readdirSync(`${changeDir}/specs`)) {
      const spec = `${changeDir}/specs/${cap}/spec.md`;
      if (!existsSync(spec)) continue;
      for (const name of [...readFileSync(spec, "utf8").matchAll(/File:\s*`([^`]+)`/g)].flatMap((m) => namedTestFiles(m[1]))) {
        const f = testPath(name);
        if (f && !testFiles.includes(f)) testFiles.push(f);
      }
    }
  }
  const full = /\| Factory mode \| full \|/.test(body);

  const rows = [];
  const add = (gate, result) => rows.push(`| ${gate} | ${result} |`);

  if (testsSha) {
    const changed = testFiles.filter((f) => run("git", ["diff", "--quiet", testsSha, "HEAD", "--", f]).status !== 0);
    add("Test-writer tests unchanged since its commit", changed.length ? `changed: ${changed.join(", ")} (check the gate or debugger reason)` : "pass");
  } else add("Test-writer tests unchanged since its commit", "not found (no test-writer commit)");

  if (changeDir && testFiles.length) {
    const cov = run("node", [evalScript, "coverage", changeRef, ...testFiles]);
    const summary = /<summary>(.+?)<\/summary>/.exec(cov.stdout)?.[1] ?? "not run";
    const [covered, total] = (/(\d+)\/(\d+)/.exec(summary) ?? []).slice(1).map(Number);
    add("Eval: every scenario has a test with its title", `${total > 0 && covered === total ? "pass" : "fail"} (${summary})`);
  }

  if (testFiles.length) {
    const visible = runTests(testFiles);
    add("Test-writer tests pass", visible.status === 0 ? "pass" : "fail (see the workflow log)");
    if (visible.status !== 0) console.log(visible.stdout.slice(-3000));
  }

  if (existsSync(`${acceptanceDir}/${change}`)) {
    const hidden = runTests([`${acceptanceDir}/${change}`]);
    const count = /Tests\s+(\d+) passed/.exec(stripAnsi(hidden.stdout))?.[1];
    add("Hidden acceptance tests pass", hidden.status === 0 ? `pass (${count ?? "all"})` : "fail (see the workflow log)");
    if (hidden.status !== 0) console.log(hidden.stdout.slice(-3000));
  } else add("Hidden acceptance tests pass", full ? "not in the tree" : "skipped (light mode)");

  const verify = changeDir && existsSync(`${changeDir}/VERIFY.md`) ? readFileSync(`${changeDir}/VERIFY.md`, "utf8").split("\n")[0].trim() : "";
  add("OpenSpec verify (report from the build, not re-run)", verify || (full ? "no report" : "skipped (light mode)"));
  add("Archive: delta specs merged into openspec/specs", archived ? `done (\`${archived}\`)` : "not archived");
  add(`${process.env.FC_CHECK || "npm run check:ci"} + build`, "see the required CI check on this commit");

  const section = [
    START,
    `## Evidence (latest push, ${head.slice(0, 7)})`,
    "",
    "Recomputed on every push by `factory-evidence.yml`. Prefer this over the build-time table below.",
    "",
    "| Gate | Result |",
    "|---|---|",
    ...rows,
    END,
    "",
  ].join("\n");

  const out = join(mkdtempSync(join(tmpdir(), "evidence-")), "pr-body.md");
  writeFileSync(out, mergeSection(body, section));
  console.log(section);
  if (process.env.DRY_RUN !== "1") sh("gh", ["pr", "edit", pr, "--repo", repo, "--body-file", out]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
