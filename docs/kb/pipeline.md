# Pipeline: one change from issue to merge

```
issue (Depends on: #a)
  │  owner labels autopilot / needs-spec, or writes the spec on the desktop
  ▼
SPEC   spec writer → spec PR (spec/<n>)
       spec eval: structure, openspec validate --strict, spec lint, stale MODIFIED check
       risk tier high? → architect review (comments; may say "should not build")
  ▼
GATE 1 person or Claude on the desktop merges the spec PR  → issue gets `ready`
  ▼
SCHEDULE  scheduler starts `ready` issues when dependencies are merged and lanes are free
  ▼
BUILD  test writer → tests commit → red check (tests fail first) → coverage (a test per scenario)
       developer → lint fix → gates: tests not weakened, protected paths, check, pack gates, build, green
       debugger once if a gate fails
       full mode: hidden acceptance tests + verifier → archive into openspec/specs/
       PR with the evidence table (+ needs-human if anything failed)
  ▼
REVIEW CI, then one AI review (risky PRs: spec compliance, then code quality)
       sync keeps both sides of append-only conflicts; evidence refreshes on every push
  ▼
GATE 2 person or Claude merges (or `ai-factory land`, or auto-land when the app opts in)
  ▼
AFTER  docs job applies "Docs to update"; weekly architecture steward report
```

## Stages and their workflows

| Stage | Workflow | Notes |
|---|---|---|
| Spec | desktop, or `spec.yml` with `features.spec_in_actions` | CI runs the spec eval on every `spec/*` push (`checks.yml`, `evidence.yml`) |
| Design review | `architect.yml` | only when the risk tier is high |
| Approve | `spec-approved.yml` | a merged spec PR labels its issue `ready` |
| Route | `router.yml` | turns owner labels into runs; refuses `build-now` without an approved spec |
| Schedule | `scheduler.yml` | lanes, dependencies, file locks, usage-limit re-queue; writes the "Factory state" issue |
| Build | `build.yml` | the only place code is produced in Actions |
| Review | `review.yml` | one review per PR; `re-review` label for another |
| Sync | `sync.yml` | append-only files, insert-only conflicts, migration renumbering |
| Land | `land.yml` | `features.auto_land`; every 15 minutes and after each review |
| Evidence | `evidence.yml` | `features.evidence` |
| Watchdog | `watchdog.yml` | `features.watchdog` |
| Fixer | `claude.yml` | `features.claude_fixer`: owner `@claude` comments |
| Docs | `docs.yml` | `features.docs_job` |
| Architecture | `architecture.yml` | `features.architecture_check` |
| Product check | `product.yml` | `features.product_check` ([decision 0013](../decisions/README.md)) |
| AI evals | `evals.yml` | `features.evals` ([decision 0014](../decisions/README.md)) |
| Security | `security.yml`, `ci.yml` factory job | gitleaks, OSV-Scanner, CodeQL on public repos |

## When a change is risky

`scripts/risk-tier.mjs` decides, deterministically. A spec is **high** risk when it adds a migration (unless `risk.migration_is_risky: false`, which keeps only destructive ones), changes the requirements of a capability in `risk.sensitive` (a delta spec; naming it in `Touches:` is not enough), changes those of a capability in `risk.sensitive_data` together with a migration, touches three or more capabilities, adds a dependency or an ADR, carries an owner label (`full-mode`, `privacy`, `security`), or (unless `risk.new_capability_is_risky: false`) adds a capability. A sentence that says there is no migration ("None. No table, column or migration") or names an earlier one ("migration 0044") does not count. High risk means:

- the design must have `## Data model`, `## Contracts`, `## Failure modes`, `## Alternatives`, `## ADR impact`;
- the architect reviews before the spec gate;
- the code review runs in two stages;
- `models.build_high` builds it when set ([decision 0011](../decisions/README.md)).

**Replay on mycrm (10 Dec 2026, 110 archived changes, its config then):** the old rule rated 98 high (89 %): "database migration" fired on 85, 22 of them only because the design said "no migration"; a sensitive capability on 76 (9 of mycrm's 18 capabilities are sensitive). The fixed rule rates 90 high (82 %) on the same config. With `sensitive: [agent-surface]`, the other eight in `sensitive_data` and `migration_is_risky: false` it rates 51 high (46 %) and keeps 8 of the 10 changes where the architect raised a high finding; the two it drops (HubSpot sync and page) had no sensitive capability and no destructive migration. The architect raised a medium or high on 83 of the 98 specs it reviewed, so its findings do not separate risky from normal changes: any tier that runs it less loses some of them.

## Light and full mode

| Step | Light | Full |
|---|---|---|
| Spec | ≤ 20 scenarios, short design | as written |
| AI review of spec PRs | none (the spec gate does it) | stage 1 |
| Architect (risk high) | runs | runs |
| Test writer | one test per scenario | plus 3 to 6 hidden acceptance tests |
| Verifier and hidden-test gate | skipped | run before the archive |
| Code review | one combined stage | spec compliance, then quality |

Light mode cut cost per issue by about 40 % at Family Guardian (FG ADR 0018). Use full mode (`mode: full`, or the `full-mode` issue label) for privacy, security, auth and data-changing work.

## Labels (the state machine)

| Label | Meaning | Set by |
|---|---|---|
| `autopilot` | scheduler may spec and build this issue | owner |
| `needs-spec`, `spec-in-progress`, `spec-review` | spec states (with `spec_in_actions`) | owner / factory |
| `ready` | spec merged, waiting for the scheduler | factory |
| `build-now` | build this ready issue now | owner / scheduler |
| `in-progress`, `in-review` | build running / PR open | factory (`ai-factory start`, `gates --post` for local builds) |
| `needs-human` | a gate failed or an agent asked a question | factory |
| `on-hold` | stops the scheduler, router and build | owner / architect "should not build" |
| `risk-high` | design template and architect | factory |
| `architect-changes-needed`, `review-changes-needed` | latest verdict asks for changes | factory |
| `test-arbitrated` | the debugger changed an assertion; the gate checks it | factory |
| `usage-limit` | Claude limit hit; re-queued after the reset | factory |
| `re-review` | review the head again | owner / gate |
| `review-overruled` | owner overrules a failing review with no high finding | owner only |
| `migration-approved` | destructive SQL allowed | owner only |
| `evals-approved` | golden set may lose or change a case | owner only |
| `factory-state`, `architecture` | the scheduler's state issue / weekly report | factory |

## Writing an issue the factory builds well

- One user-visible outcome, small enough for one night.
- Acceptance criteria as bullets; they become scenarios.
- `Depends on: #a, #b` (or `none`) on its own line at the top. The scheduler also reads the `Depends on` of the approved proposal.
- An issue that a hand-made PR already closes is skipped.
