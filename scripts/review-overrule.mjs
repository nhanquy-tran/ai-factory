// The owner overrules a failing AI review by adding the `review-overruled` label (mycrm #277). It counts only when
// the repository owner added it, the head's factory/review status failed, and the latest verdict has no high
// finding. Then factory/review passes on that head, "overruled by <owner>", and a comment records it. A new
// review (the next push or `re-review`) removes the label, so an overrule never outlives the commit it judged.
// Usage: node review-overrule.mjs <pr>   Env: GH_TOKEN, GITHUB_REPOSITORY, OWNER, RUN_URL (optional)
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LABEL = "review-overruled";
const MARKER = "<!-- factory-review ";

// The last factory-review JSON in the latest verdict comment, or null.
export function latestVerdict(comments = []) {
  const body = [...comments].reverse().find((c) => c.user?.login === "github-actions[bot]" && /Verdict:|factory-review/.test(c.body ?? ""))?.body ?? "";
  const tags = body.split("\n").filter((l) => l.includes(MARKER));
  if (!tags.length) return null;
  try {
    return JSON.parse(tags.at(-1).slice(tags.at(-1).indexOf(MARKER) + MARKER.length).replace(/\s*-->.*$/, ""));
  } catch {
    return null;
  }
}

// { ok, why } for an overrule request; `ok` with `description` sets the status, otherwise `why` says what stopped it.
export function overruleDecision({ owner, labels = [], events = [], status, verdict }) {
  if (!labels.includes(LABEL)) return { ok: false, skip: true, why: `the ${LABEL} label is not on the PR` };
  const added = events.filter((e) => e.event === "labeled" && e.label?.name === LABEL).at(-1);
  if (!owner || added?.actor?.login !== owner) return { ok: false, why: `only the repository owner (${owner}) can overrule the review; ${added?.actor?.login ?? "someone else"} added the label` };
  if (status?.state === "success") return { ok: false, skip: true, why: "factory/review already passes on this commit" };
  if (status?.state !== "failure") return { ok: false, why: "this commit has no failing review verdict to overrule (the review did not run or is still running): re-run it first" };
  if (!verdict || typeof verdict.high !== "number") return { ok: false, why: "the latest review verdict has no finding counts, so a high finding cannot be ruled out" };
  if (verdict.high > 0) return { ok: false, why: `the review found ${verdict.high} high finding${verdict.high === 1 ? "" : "s"}; a high finding cannot be overruled` };
  return { ok: true, description: `AI review: overruled by ${owner} (${verdict.medium ?? 0} medium, ${verdict.low ?? 0} low)` };
}

function main() {
  const pr = process.argv[2];
  const repo = process.env.GITHUB_REPOSITORY;
  const owner = process.env.OWNER;
  if (!pr || !repo) throw new Error("usage: review-overrule.mjs <pr> (needs GITHUB_REPOSITORY and OWNER)");
  const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 26 });
  const lines = (s) => s.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const pv = JSON.parse(gh("pr", "view", pr, "--repo", repo, "--json", "headRefOid,labels"));
  const head = pv.headRefOid;
  const events = lines(gh("api", "--paginate", `repos/${repo}/issues/${pr}/events?per_page=100`, "--jq", ".[] | {event, label: {name: .label.name}, actor: {login: .actor.login}}"));
  const comments = lines(gh("api", "--paginate", `repos/${repo}/issues/${pr}/comments?per_page=100`, "--jq", ".[] | {user: {login: .user.login}, body}"));
  const status = JSON.parse(gh("api", `repos/${repo}/commits/${head}/status`, "--jq", '[.statuses[] | select(.context == "factory/review")] | first // {}'));
  const d = overruleDecision({ owner, labels: pv.labels.map((l) => l.name), events, status, verdict: latestVerdict(comments) });
  if (d.skip) return console.log(`No overrule: ${d.why}.`);
  if (!d.ok) {
    gh("pr", "edit", pr, "--repo", repo, "--remove-label", LABEL);
    gh("pr", "comment", pr, "--repo", repo, "--body", `Review overrule refused: ${d.why}. The \`${LABEL}\` label was removed.`);
    return console.log(`Refused: ${d.why}.`);
  }
  gh("api", `repos/${repo}/statuses/${head}`, "-f", "state=success", "-f", "context=factory/review", "-f", `description=${d.description.slice(0, 140)}`, "-f", `target_url=${process.env.RUN_URL ?? ""}`);
  try {
    gh("pr", "edit", pr, "--repo", repo, "--remove-label", "review-changes-needed");
  } catch {}
  gh("pr", "comment", pr, "--repo", repo, "--body", `<!-- factory-overrule -->\nReview overruled by ${owner} on ${head.slice(0, 7)}: factory/review passes on this commit with the reviewer's medium and low findings still open. The next push or \`re-review\` reviews again and removes the \`${LABEL}\` label.`);
  console.log(d.description);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
