// Product check rules (decision 0013): when the check runs, what a page must show, and the PR comment.
import { RISK_LABELS } from "./scheduler-rules.mjs";

export const MARKER = "<!-- factory-product-check -->";

// Nightly and manual runs always check; a PR is checked when it is risk-high or touches a UI path.
export function shouldRun({ event, labels = [], files = [], uiPaths = [] }) {
  if (event !== "pull_request") return { run: true, why: `${event} run` };
  if (labels.some((l) => RISK_LABELS.includes(l))) return { run: true, why: "risk-high PR" };
  const prefixes = uiPaths.map((p) => p.replace(/\/+$/, "") + "/");
  const ui = files.find((f) => prefixes.some((p) => f.startsWith(p)));
  return ui ? { run: true, why: `touches ${ui}` } : { run: false, why: "not risk-high and no UI path changed" };
}

// A page passes when it answered below 400, threw no script error, logged no console error (except the ones
// `ignore` matches) and shows some text.
export function pageVerdict({ status, pageErrors = [], consoleErrors = [], textLength = 0, error }, ignore = "") {
  const ignored = ignore ? new RegExp(ignore, "i") : null;
  const console = consoleErrors.filter((m) => !(ignored && ignored.test(m)));
  const problems = [];
  if (error) problems.push(error);
  else if (!status) problems.push("no response");
  else if (status >= 400) problems.push(`HTTP ${status}`);
  if (pageErrors.length) problems.push(`script error: ${pageErrors[0]}`);
  if (console.length) problems.push(`console error: ${console[0]}`);
  if (!error && status && status < 400 && textLength === 0) problems.push("blank page");
  return { ok: problems.length === 0, problems: problems.map((p) => p.replace(/\s+/g, " ").slice(0, 160)) };
}

export function report({ results, why, runUrl, sha }) {
  const failed = results.filter((r) => !r.ok);
  const head = failed.length
    ? `**Product check: ${failed.length} of ${results.length} page(s) failed**`
    : `**Product check: all ${results.length} page(s) pass**`;
  const rows = results.map((r) => `| \`${r.path}\` | ${r.ok ? "pass" : "FAIL"} | ${r.status ?? "-"} | ${r.ok ? "" : r.problems.join("; ").replace(/\|/g, "\\|")} |`);
  return [
    MARKER,
    `${head} (${why}${sha ? `, ${sha.slice(0, 7)}` : ""})`,
    "",
    "| Page | Result | HTTP | Problem |",
    "|---|---|---|---|",
    ...rows,
    "",
    `Screenshots and container logs: the \`product-check\` artifact of [this run](${runUrl}).`,
  ].join("\n");
}
