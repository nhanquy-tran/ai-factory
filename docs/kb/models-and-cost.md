# Models and cost

## Who runs on what

- **Producing agents** (spec writer, test writer, developer, debugger, verifier, docs writer, fixer) use `models.build`; risk-high builds use `models.build_high` when set ([decision 0011](../decisions/README.md)).
- **Checking agents** (reviewers, architect, architecture steward) use `models.review`.
- Default: builds on DeepSeek through its Anthropic-compatible API, reviews on Claude, so a different model family checks the code.
- Local builds run Claude sub-agents on the subscription; `models.local` sets their model. Reviews may stay on DeepSeek to keep a second family ([decision 0010](../decisions/README.md)).
- `CLAUDE_CODE_OAUTH_TOKEN` lets Actions agents use a subscription instead of an API key; usage then shares the subscription's limits with the desktop. Check your plan's terms first.

## Measured data points

| When | App | What | Number |
|---|---|---|---|
| 17 Nov | FG | day 1 | about $14: Opus spec writer 44 %, reviewer 29 %; build agents about $0.50 per item |
| 18 Nov | FG | audit of 56 light-mode runs | $2.14 per item end to end, $1.43 first pass, rework 33 % of spend |
| 18 Nov | FG | light mode vs full | about 40 % cheaper per issue |
| 17–25 Nov | FG | 37 items, 344 runs | $84.39, $2.28 per item; builders about $0.88, review about $0.11 per item |
| 23 Nov | FG | architect replay on Sonnet | 5 of 6 Opus high/medium findings plus 4 real extras, at about half the cost (with a fail-open-is-high rule) |
| 27 Nov | Family Chores | 9 items on DeepSeek | builders $0.90 real ($1.82 at peak prices); reviews $0.06–0.11 each |
| 27–28 Nov | Waypoint | 57 items overnight | $10.42 DeepSeek + about $6.79 Sonnet reviews; the reviewer cost more than the developer |
| 30 Nov | PulsePath | DeepSeek on Gradle | 24 minutes for one test writer run; projected $1–2 and 1–1.5 h per story |
| 30 Nov–2 Dec | PulsePath | local Claude builds | about $577 at API prices, $1.55 billed; test writer about $1.05, developer about $1.63 per story |
| to 3 Dec | four apps | portfolio | $108 billed plus about $945 laptop work at API prices |

## What moved the cost

| Lever | Effect | Source |
|---|---|---|
| Sonnet instead of Opus for specs | largest single cut on day 1 | FG ADR 0014 |
| One review per PR, `re-review` on demand | reviewer had run on every push (35 runs on day 1) | FG ADR 0014 |
| Light mode | about −40 % per issue | FG ADR 0018 |
| Lows never start a fix round; proof rule | fewer rounds; risky specs had cost 1.5× the spec writer in review and fixes | learnings 23 Nov |
| Read-only commands in every allowlist | up to 12 % of tool calls had been denied | learnings 23 Nov |
| Conflicts handled by the watchdog, not fix rounds | three fix rounds were only conflicts | learnings 23 Nov |
| Time limits instead of turn caps | no more discarded finished work | FG ADR 0019 |
| DeepSeek builders | about a ninth of Sonnet's build cost on small, well-specified items | Family Chores |
| Gates cached per commit, scoped checks | Gradle check had run 4–6 times per story | learnings 1 Dec |
| Balance gate (`budget-check.mjs`) | hard floor; fails closed and holds the issue | Family Chores D20 |

## Rules of thumb

- Price is rarely the constraint; spec quality and waiting time are.
- Review input dominates review cost (about 178k tokens read for a 1.5k verdict at Waypoint). Keep the context the reviewer needs small.
- Pick the build model by stack speed as well as price: DeepSeek was fine for npm items and too slow for Gradle.
- Count laptop work too: `ai-factory usage --post` shows it as API-equivalent "laptop" cost, otherwise it is invisible.
- Report any single item over about $10 before continuing (FG way of working).
- Metrics at list prices can overstate real bills (DeepSeek off-peak pricing halved Family Chores' cost); check the provider's console.

## Real first-pass rate per model

First pass used to mean the first gates run passed. `scripts/first-pass.mjs` (rules in `dashboard/first-pass-core.js`, #67) counts a merged factory build PR as first pass only if it had none of: a review fix round (a "changes needed" verdict or the `review-changes-needed` label followed by a commit other than a merge from main, a migration renumber or a CI re-run), a `Gate (Claude):` comment that accepts a finding or reports a fix, `review-overruled`, `test-arbitrated` (ever applied), a debugger run before the merge, or a later revert on main. The build model is the developer's from the metrics comments, else the test writer's, else "unknown".

- `node scripts/first-pass.mjs owner/repo [--list] [--json] [--cache file]` reads the app's whole history with `gh` (GraphQL, about 20 merged PRs per call).
- The control pane's Health tab shows the same table for the last 60 merged PRs (needs a token).

| When | App | Build model | Build PRs | First pass | Main causes |
|---|---|---|---|---|---|
| 9–10 Dec | mycrm | claude-sonnet-5-5 | 110 | 47 (43 %) | debugger 54, review fix round 28, test-arbitrated 19 |
| 27–28 Nov | Waypoint | deepseek-v4-pro | 57 | 40 (70 %) | review fix round 12, gate fix 12, test-arbitrated 10, debugger 10 |

The two apps differ in stack and spec size as well as model (mycrm stories were larger and mostly risk-high), so the numbers do not rank the models; compare models on the same app.
