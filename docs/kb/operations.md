# Operations: running the factory day to day

## Scheduler

- Starts `ready` issues whose dependencies are merged, by lane: database 1, shared `shared_lanes`, web `web_lanes`; at most `scheduler.max_parallel` (1 to 10) builds.
- Unblockers first. Locks are on files (`Touches:`), not capabilities; the migrations folder does not lock builds, and a database build holds its lane only while it runs ([decision 0016](../decisions/README.md)).
- `on-hold` wins everywhere. Issues that a hand-made PR closes are skipped.
- A `Depends on:` number that is a pull request stands for its issue (`spec/<n>`, `factory/<n>`); a merged PR of no issue counts as done. Before, the scheduler only knew issues, so a dependency on a spec PR never cleared (mycrm #288 waited 2.5 h for a hand fix, #70).
- A Claude usage limit is not a failure: the issue gets `usage-limit` and a reset time, other Claude builds wait, DeepSeek builds go on ([decision 0011](../decisions/README.md)).
  - To try: Claude Code's unattended retry setting `CLAUDE_CODE_RETRY_WATCHDOG_MAX_SUBAGENT_MODEL_LIMIT_WAIT_MS` (v2.1.336) ends a sub-agent's wait at some usage limits, so a run could hand back to the scheduler instead of sleeping out its time limit. Check first that it applies to the action's runs ([research 2026-12-10](research/2026-12-10.md), idea 3).
- Writes one `factory-state` issue. **Read it first in a new session.**
- `FACTORY_SCHEDULER=off` stops it without a config change.

## Schedules are best effort

GitHub's cron drops or delays runs, most often at :00 and :30 (none fired on Family Guardian's first day). Crons sit off those minutes (scheduler :11/:41, watchdog :26/:56), and the scheduler and watchdog run `revive-schedules.mjs`, which starts any time-based workflow that missed its slot by more than 30 minutes. Every issue and PR event also wakes the scheduler.

## Watchdog (`features.watchdog`)

Every 30 minutes and on every push to main:

- cancels and restarts an agent run older than 60 minutes that finished no step for 30 minutes; after 2 restarts, `needs-human`;
- merges main into a conflicting factory or spec PR (a conflicting PR gets **no checks at all**), or asks `@claude` when the merge is not clean. A conflict is never a fix round.

To try: Claude Code's `Interrupt` hook (v2.1.335) says whether a person, another session or the system stopped a turn, so the watchdog's metrics could tell a cancelled run from a crashed one.

## Sync

When parallel PRs conflict, sync keeps both sides of append-only files (`paths.append_only`, e.g. i18n), of insert-only conflicts (both sides only added lines), and of import/export lists per module, then typechecks. It renames migrations that main overtook and removes `needs-human` when a conflict was its only reason.

## Landing

`ai-factory land <pr>` is a merge queue for repos without one: update from main once, wait for every check and run on that exact head, squash-merge pinned to it (`--match-head-commit`). Risk-high PRs also need a passing `factory/review` or architect check; `--require security,e2e` adds checks. `features.auto_land` lands factory build PRs on its own; spec PRs only with `land.specs` and a passing architect ([decision 0015](../decisions/README.md)).

A push by the workflow token (sync, a build opening its PR) starts no workflows, but GitHub still records a `pull_request` run started by `github-actions[bot]` for each workflow that listens to it. It never runs: it waits as `action_required` (land: "wait for approval") and ends "failure" with no jobs ("workflow file issue") when the merged PR's branch is deleted. These phantom runs are not a fault in the workflow files: the scheduler deletes the failed ones and `land` ignores a failed bot-started `pull_request` run once its jobs API reports 0 jobs (#68). A waiting one is ignored the same way once its jobs API reports 0 jobs: an event of the workflow token never starts a run, so there is nothing to approve. A waiting run started by anyone else, or one with a job, still stops `land`. Sync dispatches CI and, when the app has it, `factory-security.yml` after its push, so the head gets real runs; the AI review keeps its verdict and is not re-run (no AI cost).

An auto-land run is red only when it refused a PR: a conflict, a blocking label, a failed check or run, a migration clash, or a failed update or merge. Nothing ready, or PRs that are only not ready yet (checks running, runs waiting for approval, a required check absent), leaves it green; its step summary lists each PR and ends with "Merged n, still waiting n, refused n" (#69).

## Local builds on the desktop

Use them when Actions cannot build the app (no API credit, or a build model too slow for the stack: DeepSeek took 61 minutes per story on Gradle at PulsePath). The `factory-local-build` skill keeps the roles apart:

1. a test-writer sub-agent commits `test: scenarios for <change> (#<issue>)` alone;
2. a separate developer sub-agent implements and archives;
3. `ai-factory gates` runs the build gates on the branch (cached per commit; `--rerun` forces);
4. `gates --post <pr>` posts the evidence, dispatches the AI review and moves the issue to `in-review`.

Supporting commands: `ai-factory start <issue>` (board label), `ai-factory slot -- <cmd>` (at most `local.max_builds` heavy builds at once across worktrees), `ai-factory usage --post` (prices the laptop's Claude Code transcripts at public API prices as "laptop" cost), `ai-factory agents` (writes `models.local` into the agent pointers).

Upgrade Claude Code on the desktop before a local build run: v2.1.335 to v2.1.341 fixed worktrees removed while in use and hangs when git is slow (the class of learn-loop pattern 5).

Without these, local work is invisible: at PulsePath 63 sub-agents and about $213 of API-equivalent work showed nothing on the control pane.

## Control pane

[nhanquy-tran.github.io/ai-factory](https://nhanquy-tran.github.io/ai-factory/), one page for every app in `dashboard/projects.json`. Board (issues by label), Specs, Runs, Health (time per step, retries, end-to-end, real first-pass rate per build model, waits from spec to merge), Workflow map, issue timeline (Gantt, live), Cost (paid and laptop), Lander, and token-gated actions (merge, labels, re-run). It reads labels, Actions runs and `factory-metrics` comments, trusting only the owner, collaborators and `github-actions[bot]`. The first-pass table needs a token: it reads the last 60 merged PRs, their build issues and main in about five GraphQL calls, kept 10 minutes; the rules are in `dashboard/first-pass-core.js`, shared with `scripts/first-pass.mjs` ([models-and-cost.md](models-and-cost.md)). The waits table (token, about seven calls for the last 60 issues) splits each issue's time into spec written, spec gate, merge to `ready`, queue (`ready` to build start), build and build gate, and the queue by the scheduler's note for the issue at each run: dependency, file lock, no free lane, usage limit, "scheduler not run" (no run yet since it became ready or its dependency merged), "not queued" (a run did not list it), "unknown" (the run's note was not kept: GitHub keeps only about the last 100 edits of the Factory state issue). `node scripts/wait-times.mjs owner/repo --logs` reads the whole history and the logs of the runs whose edits were dropped (rules in `dashboard/wait-core.js`).

mycrm, 9–10 Dec (110 issues, 338 scheduler runs, 335 with their notes from kept edits or run logs): the queue was 133 h of 192 h from spec to merge (medians: spec written 3 min, spec gate 9 min, queue 61 min, build 8 min, build gate 5 min). Queue causes: dependency 90 h (68 %), file lock 29 h (22 %), not queued 6.5 h, no free lane 5.8 h, scheduler not run 1.3 h. The locks were capability names, the migrations folder (factory #49, #51) and `apps/api/src/main.ts` (made append-only in mycrm); after both fixes (from 17:00 UTC on 9 Dec) the queue was dependency 19.4 h (82 %), no free lane 3.0 h, scheduler not run 0.8 h, file lock 0.4 h. Most dependency time is the dependency graph itself (the dependency not started yet 6.2 h, building 5.7 h, its PR in review or landing 8.2 h).

## Playbook: when something looks stuck

| Symptom | Likely cause | Do |
|---|---|---|
| PR has no checks after 15 minutes | conflict with main | check mergeability; dispatch the watchdog |
| AI review never posted | permission denied on the post, or a skipped `labeled` run cancelled the `opened` run | check the metrics comment's denied tool calls; `re-review` |
| Review ran on the wrong model | config read from the PR branch | fixed: checking workflows read the base branch |
| Build pushed nothing | main changed a workflow during the build | fixed: rebase before push; on conflict `needs-human` |
| Spec eval wrote nothing | a factory script fails to parse | `scripts-syntax.test.mjs` now catches it |
| Specs count 0 requirements on the laptop | CRLF line endings | fixed: text is read through `readText` |
| Red check reports "no tests" for good tests | install without scripts skipped a generator (`wxt prepare`) | set `commands.prepare` |
| `check` fails in the build, green in PR CI | database still holds a migration's first draft | fixed: `pg-reset.sh` |
| Red run "workflow file issue", no jobs, by `github-actions[bot]` | phantom run from a workflow-token push (sync), ended when the branch was deleted | nothing: the scheduler deletes it, `land` ignores it; a run with jobs is a real failure |
| `land`: runs "wait for approval" on a head pushed by sync | before v1.24.1: the same phantom runs, still waiting; from v1.24.1 `land` ignores them | if a run started by a person waits, approve it in Actions; otherwise dispatch the listed workflows on the branch, then land again |
| Auto-land green but a PR does not merge | it is still waiting (see the run's step summary) | read that PR's line in the summary: approve or re-run what it names |
| Issue built twice | queued dispatch plus scheduler | fixed: `on-hold` and selection rules; check the state issue |
| Anything | | time-box waits to 60 minutes, then check run steps, head commit, mergeability, checks |

## Turning things off quickly

Repo variables override the config: `FACTORY_SCHEDULER=off`, `FACTORY_MAX_PARALLEL`, `FACTORY_BUILD_PROVIDER`, `FACTORY_BUILD_MODEL`, `FACTORY_REVIEW_MODEL`, `FACTORY_MIN_BALANCE_USD` and others ([adopting.md](../adopting.md)).
