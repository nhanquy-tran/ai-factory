# Adopting the factory in an app

## Quickstart (about 15 minutes)

Needs: an npm project or a Gradle (Android) project on GitHub with `main` as its default branch, Node 22, git and the `gh` CLI signed in as a repo admin. Run everything from the app's root. The app itself does not need npm: Node runs the factory's own tools (the CLI, the OpenSpec CLI), and a Gradle app gets a tools-only `package.json` for them.

```bash
git switch -c chore/adopt-ai-factory
npx -y github:nhanquy-tran/ai-factory#v1 init          # writes every file below; never overwrites one
# review .factory/config.yml (commands, packs, web_root, risk.sensitive), then:
git add -A && git commit -m "chore(factory): adopt nhanquy-tran/ai-factory v1" && git push -u origin HEAD
npx -y github:nhanquy-tran/ai-factory#v1 setup-repo    # labels, and lets Actions open pull requests
gh secret set DEEPSEEK_API_KEY                         # builds
gh secret set CLAUDE_API_KEY                           # reviews and the architect
npx -y github:nhanquy-tran/ai-factory#v1 doctor        # must end with "Ready for the factory."
```

Open the PR, let CI pass (the `factory` job is the spec gate and pack CI), merge it. Then:

1. **Pilot build.** Open a small issue, write its spec on the desktop (`npm run factory:core` once, then the `spec-writer` agent or the `openspec-propose` skill) on a `spec/<issue>` branch, commit it as `spec: <title> (#<issue>)`, merge the spec PR (the issue gets `ready`), then run `gh workflow run factory-build.yml -f issue=<issue>`. Gate the PR it opens.
2. **Turn on the scheduler** once the pilot passed: `scheduler: { enabled: true }` in `.factory/config.yml`.
3. **Add the app to the control pane and the factory's CI**: one line in `dashboard/projects.json` of this repo. The factory's CI then runs `doctor --local` on the app for every factory change.

Public repo without a `FACTORY_TOKEN` (a PAT with repo and workflow scopes): GitHub holds the PR's own `pull_request` CI for your approval, because the workflow token opened it. The build dispatches CI on its branch anyway, and `factory/review` reports on the PR, so you can gate without approving; a `FACTORY_TOKEN` removes the wait.

`init` options: `--full` (full mode and its agents), `--feature watchdog,evidence,docs_job,architecture_check,product_check,evals,spec_in_actions,claude_fixer`, `--ref v1.2.0` (pin a release), `--dry-run`, `--no-install` (skip `npm install -D @fission-ai/openspec`). What it detects: the app name, the packs (`next` or `supabase/` → `nextjs-supabase`, `wxt` → `extension-wxt`, `settings.gradle(.kts)` or `gradlew` → `android-compose`; no `supabase/` but `packages/db/migrations`, `db/migrations`, `migrations/` or a `pg`/`postgres` dependency → `node-postgres`), the check/build/typecheck commands from `package.json` scripts (`./gradlew check` and `./gradlew assembleDebug` for Gradle), ESLint, the web root (`apps/web/src`, `src` or `.`) and the migrations folder. A package.json with scripts of its own keeps an app on npm even if it also has Gradle files. It patches an existing `ci.yml` (dispatch trigger, `pull-requests: read`, factory job) and prints a TODO when it cannot do that safely.

## Reference: what init writes, and why

1. **Config.** Add `.factory/config.yml` (all keys optional; defaults in `scripts/config.mjs`):

```yaml
factory: v1
name: Waypoint
packs: [nextjs-supabase]
mode: light                      # light | full
commands:
  check: npm run check:ci        # typecheck + lint + tests with coverage
  build: npm run build
  typecheck: npm run typecheck
  lint_fix: cd apps/web && npx eslint --fix .
  prepare: ""                    # run after an install without scripts (evidence), e.g. wxt prepare
paths:
  migrations: supabase/migrations
  web_root: apps/web/src         # folder holding app/ (Next.js); the wiring check and spec lint read it
  protected: [docs/, .github/, .factory/, .env]
  append_only: [packages/shared/src/i18n.ts]
  sources: [apps, packages, supabase/functions]   # what the architecture check counts
tests:                           # how the build runs the test writer's tests; the defaults are Vitest's
  run: npx vitest run            # takes test files or folders (red, green and hidden gates)
  glob: ["**/*.test.ts", "**/*.test.tsx"]   # the test writer's files: the developer may not edit them
  pattern: '\.(test|spec)\.tsx?$'         # regex that finds test files in a commit; follows glob if omitted
  acceptance_dir: acceptance     # hidden acceptance tests (full mode) go in <dir>/<change>/
  acceptance_glob: "*.test.ts"
  no_run: "No test files found|SyntaxError|Transform failed"   # output meaning the tests did not run at all
  retry_missing: 2               # up to this many scenarios without a test with their title: one more test-writer run (0: off)
tools:
  allow: []                      # extra allowlist entries for the build agents, e.g. ["Bash(./gradlew:*)"]
risk:
  sensitive: [auth, profiles]    # capabilities that get the architect and two review stages when their requirements change
  sensitive_data: []             # capabilities that do so only together with a migration (their risk is stored data)
  new_capability_is_risky: true  # false for a greenfield app: a new capability alone no longer needs the risky design sections
  migration_is_risky: true       # false: an additive migration alone is normal; a destructive one stays risky
spec: {}                         # spec gate overrides; see "Spec gate rules" below
postgres: { tenant_column: workspace_id, migrate: "npm run db:migrate" }   # node-postgres: tenant column ("" skips it); builds get a Postgres service (image: pgvector/pgvector:pg17), DATABASE_URL, and `migrate` runs first
models:
  build: { provider: deepseek, model: deepseek-v4-pro, min_balance_usd: 5 }
  build_high: { provider: anthropic, model: claude-sonnet-5-5 }   # optional: risk-high builds on Claude (CLAUDE_CODE_OAUTH_TOKEN or CLAUDE_API_KEY)
  review: { provider: anthropic, model: claude-sonnet-5-5 }
scheduler: { enabled: true, max_parallel: 3, web_lanes: 2, min_queue: 5 }   # max_parallel 1-10; lanes: database 1, shared shared_lanes, web web_lanes
dashboard: { colour: "#2f8f6b" }
features:                        # Family Guardian's extras, all off by default
  full_mode_label: false         # a `full-mode` issue label builds (and specs) that issue in full mode
  spec_in_actions: false         # spec writer in Actions (factory-spec.yml); router `needs-spec`; scheduler specs `autopilot` issues
  watchdog: false                # factory-watchdog.yml; the scheduler and watchdog also revive missed cron slots
  evidence: false                # factory-evidence.yml: evidence and spec eval refreshed on every push
  docs_job: false                # factory-docs.yml: applies "Docs to update" notes
  architecture_check: false      # factory-architecture.yml: weekly architecture steward report
  claude_fixer: false            # claude.yml: owner's @claude comments; the watchdog asks it to resolve conflicts
  evals: false                   # factory-evals.yml: the app's AI golden set, replay on PRs and live nightly (see evals)
  product_check: false           # factory-product.yml: the stack in docker compose, every product page in Chromium (see product)
```

`mode: full` adds hidden acceptance tests (`<tests.acceptance_dir>/<change>/`, run with `<tests.run> <that folder>`, so the app's test setup must include it: the Vitest config for npm apps, a source set such as `app/src/test/kotlin/acceptance` for Gradle), the debugger's hidden-test verdict and the verifier (needs the `openspec-verify-change` skill) before the archive. Light mode skips them. `templates/examples/family-guardian/.factory/` is a complete config with overlays.

2. **Callers.** Copy `templates/app/.github/workflows/factory-*.yml` and add the `factory` job from `ci-factory-job.yml.snippet` to the app's `ci.yml`. Keep `@v1` and `factory_ref: v1` equal. The callers for the extras (`factory-spec.yml`, `factory-watchdog.yml`, `factory-evidence.yml`, `factory-docs.yml`, `factory-architecture.yml`, `claude.yml`) are needed only with their switch on; with the switch off they skip.
3. **Ignore.** Add `.factory/core/` and `.factory/tmp/` to `.gitignore`. The workflows clone the factory into `.factory/core/` at run time.
4. **Setup action.** The app provides `.github/actions/setup` (Node and `npm ci`, with an `ignore-scripts` input); the workflows call it. `.github/actions/setup/action.yml` here is the template; for an Android app it is `packs/android-compose/setup-action.yml` (JDK 17 Temurin, Android SDK, Gradle cache, and Node for the factory's tools).
5. **Overlays.** App rules for an agent go in `.factory/overlay/<role>.md` (for example the privacy rules of the domain). The prompt is the core role, then each pack's rules, then the overlay.
6. **Desktop.** For the spec writer and the gate on the desktop, run `npm run factory:core` (clones the factory into `.factory/core/`), and keep `.claude/agents/<role>.md` as a pointer to the three files.
7. **Secrets.** `DEEPSEEK_API_KEY` for builds, `CLAUDE_API_KEY` for reviews and the architect (and for builds when `models.build.provider` is `anthropic`). Optional `FACTORY_TOKEN` (a PAT) if pushes by the factory should start other workflows; with `spec_in_actions` it lets the spec PR start the architect and CI, and the watchdog's `@claude` request start the fixer.
8. **Labels.** The workflows create the labels they need, except `ready`, `build-now`, `in-progress`, `in-review`, `needs-human`, `on-hold`, `spec`, `factory`; create those once. With the extras also `autopilot`, `needs-spec`, `spec-in-progress`, `spec-review`, `full-mode`.

**Owner labels on a PR.** `re-review` reviews the head again. `review-overruled` overrules a failing AI review you disagree with: it counts only when the repository owner adds it and the latest verdict has no high finding. Then `factory/review` passes on that commit, "overruled by <owner>", and a comment records it; otherwise a comment says why and the label is removed. The next push or `re-review` reviews again and removes it. Both need the current `factory-review.yml` caller.

Workflows that check a PR (review, architect, spec gate, pack CI, evidence) read `.factory/config.yml` and the agents' `.factory/overlay/` from the PR's base branch, so a change to them takes effect for the PRs after it merges, and no PR is checked by settings it wrote itself.

Repo variables override the config for quick changes: `FACTORY_SCHEDULER=off`, `FACTORY_MAX_PARALLEL`, `FACTORY_WEB_LANES`, `FACTORY_MIN_QUEUE`, `FACTORY_BUILD_PROVIDER`, `FACTORY_BUILD_MODEL`, `FACTORY_CLAUDE_MODEL`, `FACTORY_REVIEW_PROVIDER`, `FACTORY_REVIEW_MODEL`, `FACTORY_MIN_BALANCE_USD`, and for the extras `FACTORY_SPEC_MODEL`, `FACTORY_DOCS_MODEL`, `FACTORY_FIXER_MODEL`, `FACTORY_STEWARD_MODEL`.

## Security scanning

Free scans on every app, no licence needed:

- **Secrets** (gitleaks) and **known vulnerable dependencies** (OSV-Scanner) run in the `factory` job of `ci.yml` on every PR and push to main, on the new commits and on the lockfiles. `security.secrets` defaults to `block` (a leaked key fails the check), `security.dependencies` to `report` (a warning); set it to `block` once the app is clean. A Gradle app needs dependency locking (`gradle.lockfile`) for OSV-Scanner to see its libraries.
- **CodeQL** runs from `factory-security.yml` on public repos (free there; a private repo would need GitHub Code Security, so the job skips it). `security.codeql: off` turns it off.
- `setup-repo` turns on Dependabot alerts (free on every repo) and, on a public repo, secret scanning with push protection.

## Apps that do not build with npm

The workflows run the app's own commands, so any stack works once its config says how to check, build and run tests: `commands.check`, `commands.build`, `tests.run` (a command that takes test files or folders and fails when a test fails), `tests.glob`, the acceptance folder and `tools.allow`. When `tests.run` or `tools.allow` differ from the defaults, the build agents also get one prompt line naming the app's commands, and their allowlists gain `tests.run` and `tools.allow`; npm apps on the defaults see no change. A stack pack bundles these values with rules and platform notes: `packs/android-compose/README.md` is the Gradle example.

### Spec gate rules

The spec eval (`scripts/spec-lint.mjs`) starts from rules calibrated on Next.js apps, then applies each pack's `packs/<pack>/spec-rules.json` in `packs` order, then the app's `spec:` key. Set only what differs:

| Key | Default (npm) | Meaning |
|---|---|---|
| `max_names` / `warn_names` | 12 / 8 | backticked function, type and component names in proposal and design: above `max_names` fails, above `warn_names` warns |
| `max_pages`, `page_pattern` | 2, Next.js `page.tsx` paths | distinct matches of the pattern; above the limit fails |
| `ui_pattern`, `wiring_lines` | `.tsx` or `<web_root>/app/`; `Forms:`, `Navigation:` | a plan that matches needs `## Wiring` with these lines |
| `data_pattern`, `access_lines` | migrations folder, `lib/data/`, RLS, `.from(`, `.rpc(`; five lines | a plan that matches needs `## Access` with these lines |
| `module_pattern` | none | `Touches:` entries that match are modules or hot paths, never capabilities |

An empty pattern turns its rule off; empty `*_lines` require the heading only. `config.mjs env` checks the values (numbers, valid regexes) and exports the app's `spec:` as `FC_SPEC_RULES`.

`risk.new_capability_is_risky: false` suits a greenfield app where almost every change adds a capability: those changes no longer need `## Data model`, `## Contracts`, `## Failure modes`, `## Alternatives` and `## ADR impact` for that reason alone. Sensitive capabilities, migrations, three or more capabilities, a new dependency, a new ADR and owner labels still make a change risky.

A capability in `risk.sensitive` makes a change risky when the change has a delta spec for it (its requirements change); naming it in `Touches:` alone does not. When most changes touch a sensitive capability or add a migration, so nearly everything gets the architect and two review stages (mycrm: 89 % of changes), narrow the tier:

- `risk.sensitive_data: [...]`: capabilities whose risk is their stored data. They make a change risky only when their requirements change and the change adds a migration. Keep auth, tokens and external access in `risk.sensitive`.
- `risk.migration_is_risky: false`: an additive migration alone is normal (the pack's migration gates check numbering, RLS and owners). A destructive one (drop, truncate, rename, retype, or a design that says it waits for `migration-approved`) stays risky.

The design's own "no migration" or "None. No table, column or migration" never counts as a migration.

## Local builds on the desktop

When the factory cannot build an app in Actions (no API credit, or a build model too slow for the stack), Claude Code on the desktop builds it, held to the same gates. The procedure is the `factory-local-build` skill (`init` copies it to `.claude/skills/`):

1. A test-writer sub-agent writes the tests in a worktree; they are committed alone as `test: scenarios for <change> (#<issue>)`.
2. A separate developer sub-agent implements, archives the change and commits.
3. `npx -y github:nhanquy-tran/ai-factory#v1 gates` runs the build's gates on the branch:
   - a `test:` commit exists; a fix round that adds tests commits them as another `test:` commit before its fix, and every `test:` commit on the branch counts;
   - each test file unchanged since the last `test:` commit that touched it, and protected paths untouched;
   - each `test:` commit's tests fail on that commit alone (red, in a temporary worktree; `--no-red` skips it);
   - every scenario has a test with its title;
   - check, pack gates (and the trace check) and build pass;
   - the tests pass now (green).
4. `gates --post <pr>` comments the evidence on the PR, dispatches the AI review (`models.review`; DeepSeek keeps a second model family checking Claude's code) and moves the issue the PR closes to `in-review`.

**Faster local gates.** `gates` stores its result per commit in the worktree's git directory, so `gates --post` after a passing `gates` posts that evidence instead of running everything again (`--rerun` forces a new run). With `scope: { enabled: true }` a change that touches no shared path (`scope.full_paths`) and changes at most `scope.max_modules` Gradle modules runs check and build for those modules only; a risk-high change runs in full unless `scope.full_on_risk` is false (`scope.check` and `scope.build`, where `{modules:task}` expands to each module's task); the evidence says "scoped ... full suite in CI". Anything else runs `commands.check` and `commands.build` in full, and the evidence says why. The android-compose pack turns scope on by default (`packs/android-compose/scope.json`: up to 3 modules, risk-high included, only build files, `gradle/`, schemas and migrations force a full run); CI runs the full suite on every PR. Red and green already run only the change's test files.

**Retries are visible.** Every fresh `gates` run, passing or not, is recorded in the worktree's git directory. The evidence says how many runs the branch took and which gates failed, and a `factory-gates` marker lets the control pane count failed runs as retries of a laptop build.

**Build slots.** `ai-factory slot -- <command>` runs a heavy command when one of `local.max_builds` slots (default 2; 0 turns the limit off) is free, counted across every worktree of the repo. The gates hold a slot while they run, the Android test runner (`gradle-test.sh`) takes one by itself outside CI, and the Android pack tells builders to run `./gradlew` through it. Many agents can work at once while only N builds run.

**Seeing local builds on the control pane.** The pane reads labels, Actions runs and `factory-metrics` comments, so a local build shows up only through these:

- `ai-factory start <issue>` puts the issue in the `in-progress` column (a factory build's label), and `gates --post` moves it to `in-review`.
- A PR on a `feat/<issue>-...` or `fix/<issue>-...` branch, or one whose body says `Closes #<issue>`, counts as the issue's build PR, so its reviews and fix rounds land on the issue's row.
- `ai-factory usage` reads this laptop's Claude Code transcripts (`~/.claude/projects/*/<session>.jsonl` and `<session>/subagents/`) for the sessions that mostly worked on the repo. It prices every message once at Anthropic's public API prices (cache writes at 1.25x and 2x input, cache reads at the model's read price). `--post` comments one `factory-metrics` line per sub-agent on its issue or PR, with `provider: claude-local` and `cost_source: api-equivalent`. Spec batches and the lead session go on `--issue <n>`, for example the Factory state issue. Running it again posts only new runs and updates the lead's current day. The pane shows this as "laptop" cost, next to "paid" API spend: it is what the work would have cost on the API, not a bill.

Related settings:

| Setting | Effect |
|---|---|
| `local: { max_builds: 2 }` | at most this many heavy builds at once on the desktop (`ai-factory slot`, the gates, the Android test runner) |
| `models.local: { developer: sonnet, test-writer: sonnet, debugger: sonnet }` | `ai-factory agents` writes a `model:` line into each factory agent pointer in `.claude/agents/`, so builders use a faster model and the lead keeps the strongest one |
| `traceability: { id: "[A-Z]+-\d{2,}" }` | every requirement ID in `openspec/specs` (`### Requirement: BODY-01 ...`) must appear in a test (run with the pack gates) |
| `modules: { roots: [apps/api/src/capabilities, "packages/*/src"], aliases: { "@db/": packages/db/src/ }, owners: true }` | module boundaries (run with the pack gates): a folder under a root is a capability, imported from outside only through its index; with `owners`, every `create table` has `-- owner: <capability>` right before it and only that capability's non-test code writes the table. Merge with `npx -y github:nhanquy-tran/ai-factory#v1 land <pr>`: it updates the PR from main once, waits for the checks and workflow runs on that head and squash-merges it (a merge queue for repos without one). A run waiting for approval stops it; a risk-high PR also needs a passing `factory/review` (build PR) or architect check (spec PR); `--require security,e2e` adds checks that must be present and pass |
| `product: { services: [db, api, web], url: "http://localhost:8090", pages: [/, /contacts], ui_paths: [apps/web], setup: "npm run seed:demo", storage_state: "", ignore_console: "" }` | with `features.product_check`: `docker compose up --wait` the services, run `setup` (seed data; it may write a Playwright `storage_state` file for signed-in pages), then open each page in Chromium. A page fails on HTTP 400+, a script error, a console error (unless `ignore_console` matches) or a blank body. Screenshots and container logs are a run artifact. Runs nightly and by hand on main (an issue "Product check fails on main" while it fails) and on PRs that are risk-high or touch `ui_paths` (one PR comment, updated each run). |
| `evals: { command: "npm run evals", results: evals/results.json, golden: evals/golden, min_pass: 0.9, suites: { extraction: 0.9, safety: 1 }, must_pass_tags: [injection], nightly_runs: 3, secrets: [ANTHROPIC_API_KEY] }` | with `features.evals`: the app's own runner reads its golden set (`golden/*.jsonl`, one case with a unique `id` per line) and writes `results` as `{ cases: [{ suite, id, tags, runs: [true, ...] }] }`. It gets `EVAL_MODE` (`replay` on PRs: recorded provider answers, no keys; `live` nightly on main with the `secrets` listed) and `EVAL_RUNS` (1, or `nightly_runs` live). A case passes only when every run passes (pass^k); a suite fails below its minimum; a case with a must-pass tag must always pass. On a PR the golden set may only grow: removing or changing a case needs the label `evals-approved`. One PR comment; an issue "AI evals fail on main" while the nightly fails. |
| `android: { network_modules: [], no_logging: true }` | the `android-compose` privacy gate: modules allowed network code; no logging in `src/main` |
| `CLAUDE_CODE_OAUTH_TOKEN` secret | every agent step with a Claude model runs on a Claude Code subscription token (`claude setup-token`) instead of `CLAUDE_API_KEY`; usage counts against the subscription's limits, shared with the desktop. Check your plan's terms before turning it on. |
