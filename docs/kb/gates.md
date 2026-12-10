# Gates and evals: what is checked, where, by which script

Deterministic checks run in the workflow, never by the agent whose work they judge. Each writes a row in the PR's evidence table; a failure adds `needs-human`. Local builds run the same build gates through `ai-factory gates` ([decision 0010](../decisions/README.md)).

## Spec gate (on every `spec/*` push)

| Check | Script | Fails when |
|---|---|---|
| Structure | `factory-eval.mjs spec` | proposal, design, tasks or spec files missing; a requirement without scenarios; a scenario without WHEN/THEN; `tasks.md` names no test file |
| OpenSpec | `openspec validate --strict` | invalid delta; requirement text over 500 characters on the main specs |
| Spec lint | `spec-lint.mjs` (+ `packs/*/spec-rules.json`, app `spec:`) | too many names or pages; UI plan without `## Wiring`; data plan without `## Access`; module paths in `Touches:` |
| Risky sections | `risk-tier.mjs` | risk high without the five design sections |
| Stale MODIFIED | `stale-modified.mjs` | main changed a MODIFIED requirement since the branch was written (mycrm #263) |
| Valid changes | `valid-changes.mjs` (build, before and after archive) | the archive breaks another open change's MODIFIED block (mycrm #200, #209) |
| Scope | spec gate checks only the PR's own changes | |

## Build gates (in order)

| Gate | Script | Passes when |
|---|---|---|
| Tests commit | `build.yml`, `local-gates.mjs` | a `test:` commit exists; every `test:` commit on the branch counts |
| Red | `red-verdict.mjs` | each `test:` commit's tests fail on that commit alone, for the right reason (`tests.no_run` output, a SyntaxError or a missing import is red only if tests actually ran) |
| Coverage | `factory-eval.mjs coverage` | every scenario has a test with its exact title; 1 to `tests.retry_missing` gaps get one more test-writer run |
| Tests not weakened | `build.yml` gate step, `local-gates.mjs`, `test-diff-check.mjs` | test files unchanged since their last `test:` commit, or the edit changes no assertion and removes or skips nothing |
| Protected paths | `protected-paths.mjs` | nothing under `paths.protected`, no applied migration edited |
| Check | `commands.check` | typecheck, lint, tests (coverage minimums that only go up) |
| Pack gates | `packs/*/gate.sh`, `module-check.mjs`, `trace-check.mjs` | wiring, privacy, navigation, module boundaries, table owners, requirement IDs in tests |
| Build | `commands.build` | builds |
| Green | `tests.run` | the test writer's files pass now |
| Hidden tests (full) | `build.yml` | `acceptance/<change>/` passes; on failure the debugger proposes a verdict, the gate decides |
| Verify (full) | verifier agent | `VERIFY.md` starts with `VERIFY: PASS`; only then archive |

`pg-reset.sh` recreates the database before the check and after debugging, so migrations run as written, not as first drafted (mycrm #271).

## PR checks (CI, every PR)

| Check | Where | Fails when |
|---|---|---|
| Migrations | `packs/*/check-migrations.sh` | applied migration changed; name not unique or not newer than main; destructive SQL without `migration-approved` |
| Merge duplicates | `duplicate-calls.mjs` | a merge left a registration call more often than ours + theirs − base (mycrm #281) |
| Secrets | gitleaks | a key in new commits (`security.secrets: block`) |
| Dependencies | OSV-Scanner | known vulnerable dependency (`report` by default) |
| CodeQL | `security.yml` | public repos only |
| Script syntax | `scripts-syntax.test.mjs` (factory CI) | any factory script fails `node --check` |
| Product check | `product-check.sh` | a listed page errors, logs a console error or is blank ([0013](../decisions/README.md)) |
| AI evals | `eval-gate.mjs` | a suite below its minimum, a must-pass case fails, or the golden set shrank without `evals-approved` ([0014](../decisions/README.md)) |

## Stack pack gates

| Pack | Gate | Checks |
|---|---|---|
| nextjs-supabase | `wiring-check.mjs` | stylesheet imported, every form submits, every page linked |
| nextjs-supabase | `destructive-sql.mjs` | drop/truncate/delete/retype/rename need the owner label |
| node-postgres | `rls-check.mjs`, `migration-numbers.mjs` | every new table has the tenant column, RLS on and a policy in the same file (waivers by comment); `NNNN_snake_case.sql` numbering |
| android-compose | `privacy-check.mjs` | INTERNET permission, HTTP clients, logging, allowed network modules |
| android-compose | `nav-check.mjs` | every `composable` route is navigated to or is the start (the Waypoint "screen nobody can open" failure) |
| extension-wxt | none | the app's check and build cover the extension |

## Review gate

`factory/review` is a commit status from the AI review verdict. `review-guard.sh` decides whether a head is reviewed: never twice, and a clean merge of main into a reviewed head keeps its verdict. It is red on any high or medium finding. Ways forward: fix and push (the next push reviews again), `re-review`, or the owner's `review-overruled` when there is no high finding ([learnings 2026-12-10](../learnings.md)).

**Base-branch rules (research 2026-12-10, idea 1):** before the review and architect agents run, `base-config.sh --overlays` puts the base branch's `.factory/config.yml`, `.factory/overlay/`, every `CLAUDE.md` (root and nested), `.claude/` files, `.mcp.json` and `.gitattributes` in the working tree; a tracked copy the base does not have is removed, untracked files (what the workflow wrote) stay. Only the working tree changes, so the agents read the PR's code and still see its changes to those files in `git diff base...HEAD` and `gh pr diff`. `base-config.test.mjs` lists every restored path in a real git repo. See [research/2026-12-10.md](research/2026-12-10.md).

## The human gate

The person or Claude on the desktop merges when every gate passes and the review has no high or medium finding. Checklist used at Family Guardian (FG `docs/way-of-working.md`):

- evidence table, CI, preview, migration dry run, review verdict (re-run a skipped review);
- the PR is mergeable (a conflict means no checks ran at all);
- test diff against the test-writer commit; `test-arbitrated` edits read line by line;
- `## Test concerns` in NOTES.md answered;
- light mode: build the scenario → test → code matrix yourself;
- `Archive: skipped` fixed and archived on the branch before merging;
- every decision is a `Gate (Claude):` comment with a `Verified by me:` line (measured, read or assumed).

Always escalate to the owner: privacy or security ADRs, destructive migrations, new paid services, secrets or accounts, and any item over about $10 of agent runs.
