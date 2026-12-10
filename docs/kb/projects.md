# Projects: how the factory ran on each app

Five apps used the factory between 17 Nov and 10 Dec 2026. Each taught it something different. Numbers come from the apps' build logs and reports; where two sources disagree, both are given.

| App | Stack (packs) | Builders | Run | Builds merged | First pass | Billed cost per build |
|---|---|---|---|---|---|---|
| Family Guardian | Next.js, Supabase, WXT extension (`nextjs-supabase`, `extension-wxt`) | Claude Sonnet in Actions | 17–25 Nov, then ongoing | 37 items in the first 9 days | 59 % | $2.34 |
| Family Chores | Next.js, Supabase (`nextjs-supabase`) | DeepSeek in Actions | 27 Nov, one day | 9 | 100 % | about $0.10 real |
| Waypoint | Next.js, Supabase (`nextjs-supabase`) | DeepSeek in Actions | one night, 27–28 Nov | 55–57 | 79 % | about $0.30 all-in |
| PulsePath | Android, Kotlin, Compose, Gradle (`android-compose`) | Claude sub-agents on the desktop | 30 Nov–7 Dec | about 63 | 89 % (visible part) | about $0.02 billed; about $11 laptop |
| mycrm | TypeScript API, Postgres, Docker (`node-postgres`) | Claude Sonnet in Actions, 8 lanes | 9–10 Dec | 109 build PRs (40 in under 5 h on day 3) | not measured | not totalled |

Portfolio to 3 Dec (four apps): about 167 build PRs and 147 spec PRs, 37.4k lines of product code, 57.9k lines of tests, $108 billed API spend plus about $945 of laptop work at API prices.

## Family Guardian: the first app (17 Nov–)

A parental monitoring extension and dashboard. The factory was born here, with Claude on the desktop as the delegated gate.

- **Config:** `mode: light` with the `full-mode` label, every feature switch on (spec in Actions, watchdog, evidence, docs job, architecture check, `@claude` fixer), 3 web lanes.
- **Outcome:** 37 items in 344 runs for $84.39 (17–25 Nov), $2.28 all-in per item. Day 1 cost $14, mostly the Opus spec writer and a review on every push.
- **Taught the factory:** the stop rule for reviews, time limits instead of turn caps, the watchdog, evidence refresh, hidden tests and the debugger's verdict, risk tiers and the architect, coverage minimums that only go up, destructive-migration approval, and most of the spec-writer rules. Its decisions are summarised in [history-family-guardian.md](../decisions/history-family-guardian.md).
- **Highest product verification** of the five: e2e on web, shared and database PRs, plus real deployments.

## Family Chores: the cheap-builder experiment (27 Nov)

A chores and pocket-money app built to test whether a cheap model can build behind the same gates.

- **Config:** DeepSeek v4-pro builders, light mode, scheduler off, builds dispatched by hand.
- **Outcome:** 9 of 9 items green on the first pass, the debugger never ran, reviews found 0 high and 0 medium. Build agents cost $0.90 in total (the peak-price metrics said $1.82). Builders cost about a ninth of what Sonnet builders cost at Family Guardian.
- **Caveats:** smaller and better-specified items than Family Guardian's, no UI, one run each (no variance data).
- **Taught the factory:** the review must fail closed when it did not run (it had copied an old verdict); a bad API key fails in 0.2 s with no message; time-of-day pricing (`token-cost.mjs`); the balance gate (`budget-check.mjs`) that refuses builds below a minimum and labels `on-hold`; protected paths checked by diff, not trusted to the model.
- **Domain rules in overlays:** money in integer cents; deleting a chore or kid never erases earned points (a spec gap found in #5, fixed by #24).

## Waypoint: the overnight run (27–28 Nov)

A bilingual school career-guidance web app with four roles, used by minors. Built unattended overnight on DeepSeek.

- **Outcome:** 57 build PRs and 56 spec PRs merged in about 10.6 hours. 45 of 57 merged with no fix; the debugger ran on 10; Claude made gate fixes on 12. Reviews: 73, with 0 high, 15 medium, 166 low. Total about $17.20 ($10.42 DeepSeek, about $6.79 Sonnet reviews). Build wall time median 8 minutes; spec merge to feature merge median 101 minutes.
- **Estimate vs actual:** planned 56 items for about $15 and 12 to 14 build days; it took one night. **Specs, not builds, were the bottleneck:** slots sat idle for 2.1 hours and effective parallelism was about 1.
- **Taught the factory:**
  - *Green gates, unusable app.* No stylesheet and a sign-in form with no handler. Now: `wiring-check.mjs`, the `## Wiring` spec section and a skeleton checklist.
  - *Spec gaps, not model gaps.* 11 of the gate fixes traced to the specs (seed data that broke count tests, unfiltered reads, a read past the 1000-row PostgREST limit). Now: the spec size check (12 names, 2 pages) and more spec-writer rules.
  - *Scheduler starvation.* Now: lanes, the Factory state issue and a low-queue warning.
  - *Review cost.* Each review read about 178k input tokens for a 1.5k verdict; the reviewer cost more than the developer.
  - A cross-family review caught a real security hole: a staff member could change their own access column (#36).
- **Not done:** never deployed or tested end to end.

## PulsePath: Android and local builds (30 Nov–7 Dec)

An on-device fitness app (15 Gradle modules, Compose, Room); health data stays on the phone.

- **Why local builds:** the first factory build on DeepSeek took 24 minutes for the test writer alone (97 % waiting on the model API); a full story was projected at 1 to 1.5 hours. Claude sub-agents in worktrees (3 in parallel) took 8 to 16 minutes per story. The scheduler stayed off; reviews ran in Actions on Claude through a subscription token.
- **Outcome:** 28 of 29 roadmap features, v1.0.0 released on 2 Dec. 291 requirements traced to tests. About $577 to $636 of work at API prices, $1.55 billed.
- **Test-first held once gates existed:** before local gates, 1 of 22 PRs had a separate red test commit; after, 28 of 29. Debugger runs fell from 15 to 2.
- **Review, not tests, caught every serious defect:** all 6 high or medium findings were behaviour the test writer missed (rotation crash, state not cleared on retry, wrong starting state, an id trusted from the caller, a cross-feature side effect).
- **Taught the factory:** stack values as config (decision 0009) and the `android-compose` pack; `ai-factory gates`, `slot`, `usage` and `start`; base-branch config for checking workflows (#79); CRLF handling; scoped checks (and their blind spot: a feature module change skipped the `:app` tests until a full check was forced for shared Kotlin modules); spec writers stay out of shared index files.
- **Gaps:** no device or journey tests; local gates first posted only the final passing run, so the real first-pass rate is unknown.

## mycrm: scale and autonomy (9–10 Dec)

An AI-assisted CRM core in TypeScript and Postgres, planned as about 232 items in 5 days.

- **Config:** `node-postgres` pack, module boundaries and table owners, traceability IDs, 8 lanes, spec writer in Actions, watchdog, `auto_land` with `land.specs`, Sonnet for builds and reviews (DeepSeek's balance fell under the floor on day 1).
- **Outcome:** on day 3, 84 merged PRs in under 5 hours (40 builds, 39 specs, 5 fixes); main verified with 44 migrations, 962 tests in 217 files and an adversarial set of 24 cases, 0 obeyed. Pace about 43 stories a day. 76 % of story time was waiting before builds started.
- **Factory releases driven by mycrm:** v1.9 to v1.22 in two days. The `node-postgres` pack, `models.build_high` and usage-limit re-queue (0011), module boundaries and `land` (0012), product check (0013), eval gate (0014), auto-land (0015), relaxed safeguards (0016), scheduler v1.19 (unblockers first, file locks), stale-MODIFIED check, fresh database per gate, duplicate-call check, scenario retry, `review-overruled`.
- **By 10 Dec, 02:30 UTC:** 109 build PRs and 102 spec PRs merged (2 spec PRs closed), none open. 97 of the 109 builds (89 %) were `risk-high`, so almost every change got the architect and two review stages; 13 builds (12 %) carried `test-arbitrated`. Build runs took about 7 to 28 minutes (median near 11), spec runs about 3; a build PR merged a median 5 minutes after it opened. About one in five pull-request runs of the AI review ended as a GitHub "workflow file issue" with no jobs, a red mark on the PR that did nothing.
- **Lessons:**
  - One issue per spec PR (batch commits confused the change lookup and the scheduler).
  - Shared wiring files (`main.ts`) locked every build; put them in `paths.append_only` and write registrations one per line so additions are insert-only.
  - Two migrations got the same number 24 seconds apart, because `land` checked against the main it had seen; one break on main then blocks every PR.
  - The architect caught a tenant fallback and an agent token that could approve its own proposal.
  - Fix a hub spec once when several dependants stop on the same gap.

## Cross-app conclusions (portfolio review, 3 Dec)

1. **Cost is not the constraint.** Billed spend per build ranged from $2.34 down to cents.
2. **First-pass quality follows spec quality, not model price.** DeepSeek at 79–100 % first pass matched or beat Sonnet on well-specified items.
3. **The human gate is still real work.** Most gate fixes trace to specs.
4. **"Built" is not "verified".** Product verification varied most between apps; the product check (0013) and e2e close part of that gap.
5. **Throughput is limited by specs and scheduling,** not build speed: idle slots at Waypoint, 76 % waiting at mycrm.
