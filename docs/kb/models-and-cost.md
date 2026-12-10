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

## Open ideas

- **Count reworked passes as failures** ([research 2026-12-10](research/2026-12-10.md), idea 2). First pass today means the first gates run passed. A PR that then needed a review fix round, a `Gate (Claude):` fix, a `review-overruled` or a revert is not a clean pass; fold those into a per-model first-pass rate on the Health tab, so model choice ([decision 0011](../decisions/README.md)) rests on the real rate. mycrm never measured first pass at all.
