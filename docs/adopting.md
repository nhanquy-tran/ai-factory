# Adopting the factory in an app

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
  protected: [docs/, .github/, .factory/, .env]
  append_only: [packages/shared/src/i18n.ts]
  sources: [apps, packages, supabase/functions]   # what the architecture check counts
risk:
  sensitive: [auth, profiles]    # capabilities that always get the architect and two review stages
models:
  build: { provider: deepseek, model: deepseek-v4-pro, min_balance_usd: 5 }
  review: { provider: anthropic, model: claude-sonnet-5-5 }
scheduler: { enabled: true, max_parallel: 3, web_lanes: 2, min_queue: 5 }
dashboard: { colour: "#2f8f6b" }
features:                        # Family Guardian's extras, all off by default
  full_mode_label: false         # a `full-mode` issue label builds (and specs) that issue in full mode
  spec_in_actions: false         # spec writer in Actions (factory-spec.yml); router `needs-spec`; scheduler specs `autopilot` issues
  watchdog: false                # factory-watchdog.yml; the scheduler and watchdog also revive missed cron slots
  evidence: false                # factory-evidence.yml: evidence and spec eval refreshed on every push
  docs_job: false                # factory-docs.yml: applies "Docs to update" notes
  architecture_check: false      # factory-architecture.yml: weekly architecture steward report
  claude_fixer: false            # claude.yml: owner's @claude comments; the watchdog asks it to resolve conflicts
```

`mode: full` adds hidden acceptance tests (`acceptance/<change>/`, run with `npx vitest run acceptance/<change>`, so the app's Vitest config must include that folder), the debugger's hidden-test verdict and the verifier (needs the `openspec-verify-change` skill) before the archive. Light mode skips them. `templates/examples/family-guardian/.factory/` is a complete config with overlays.

2. **Callers.** Copy `templates/app/.github/workflows/factory-*.yml` and add the `factory` job from `ci-factory-job.yml.snippet` to the app's `ci.yml`. Keep `@v1` and `factory_ref: v1` equal. The callers for the extras (`factory-spec.yml`, `factory-watchdog.yml`, `factory-evidence.yml`, `factory-docs.yml`, `factory-architecture.yml`, `claude.yml`) are needed only with their switch on; with the switch off they skip.
3. **Ignore.** Add `.factory/core/` and `.factory/tmp/` to `.gitignore`. The workflows clone the factory into `.factory/core/` at run time.
4. **Setup action.** The app provides `.github/actions/setup` (Node and `npm ci`, with an `ignore-scripts` input); the workflows call it. `.github/actions/setup/action.yml` here is the template.
5. **Overlays.** App rules for an agent go in `.factory/overlay/<role>.md` (for example the privacy rules of the domain). The prompt is the core role, then each pack's rules, then the overlay.
6. **Desktop.** For the spec writer and the gate on the desktop, run `npm run factory:core` (clones the factory into `.factory/core/`), and keep `.claude/agents/<role>.md` as a pointer to the three files.
7. **Secrets.** `DEEPSEEK_API_KEY` for builds, `CLAUDE_API_KEY` for reviews and the architect (and for builds when `models.build.provider` is `anthropic`). Optional `FACTORY_TOKEN` (a PAT) if pushes by the factory should start other workflows; with `spec_in_actions` it lets the spec PR start the architect and CI, and the watchdog's `@claude` request start the fixer.
8. **Labels.** The workflows create the labels they need, except `ready`, `build-now`, `in-progress`, `in-review`, `needs-human`, `on-hold`, `spec`, `factory`; create those once. With the extras also `autopilot`, `needs-spec`, `spec-in-progress`, `spec-review`, `full-mode`.

Repo variables override the config for quick changes: `FACTORY_SCHEDULER=off`, `FACTORY_MAX_PARALLEL`, `FACTORY_WEB_LANES`, `FACTORY_MIN_QUEUE`, `FACTORY_BUILD_PROVIDER`, `FACTORY_BUILD_MODEL`, `FACTORY_CLAUDE_MODEL`, `FACTORY_REVIEW_PROVIDER`, `FACTORY_REVIEW_MODEL`, `FACTORY_MIN_BALANCE_USD`, and for the extras `FACTORY_SPEC_MODEL`, `FACTORY_DOCS_MODEL`, `FACTORY_FIXER_MODEL`, `FACTORY_STEWARD_MODEL`.
