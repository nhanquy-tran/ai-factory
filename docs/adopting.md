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
paths:
  migrations: supabase/migrations
  protected: [docs/, .github/, .factory/, .env]
  append_only: [packages/shared/src/i18n.ts]
risk:
  sensitive: [auth, profiles]    # capabilities that always get the architect and two review stages
models:
  build: { provider: deepseek, model: deepseek-v4-pro, min_balance_usd: 5 }
  review: { provider: anthropic, model: claude-sonnet-5-5 }
scheduler: { enabled: true, max_parallel: 3, web_lanes: 2, min_queue: 5 }
dashboard: { colour: "#2f8f6b" }
```

2. **Callers.** Copy `templates/app/.github/workflows/factory-*.yml` and add the `factory` job from `ci-factory-job.yml.snippet` to the app's `ci.yml`. Keep `@v1` and `factory_ref: v1` equal.
3. **Ignore.** Add `.factory/core/` and `.factory/tmp/` to `.gitignore`. The workflows clone the factory into `.factory/core/` at run time.
4. **Setup action.** The app provides `.github/actions/setup` (Node and `npm ci`); the workflows call it.
5. **Overlays.** App rules for an agent go in `.factory/overlay/<role>.md` (for example the privacy rules of the domain). The prompt is the core role, then each pack's rules, then the overlay.
6. **Desktop.** For the spec writer and the gate on the desktop, run `npm run factory:core` (clones the factory into `.factory/core/`), and keep `.claude/agents/<role>.md` as a pointer to the three files.
7. **Secrets.** `DEEPSEEK_API_KEY` for builds, `CLAUDE_API_KEY` for reviews and the architect. Optional `FACTORY_TOKEN` (a PAT) if pushes by the factory should start other workflows.
8. **Labels.** The workflows create the labels they need, except `ready`, `build-now`, `in-progress`, `in-review`, `needs-human`, `on-hold`, `spec`, `factory`; create those once.

Repo variables override the config for quick changes: `FACTORY_SCHEDULER=off`, `FACTORY_MAX_PARALLEL`, `FACTORY_WEB_LANES`, `FACTORY_MIN_QUEUE`, `FACTORY_BUILD_PROVIDER`, `FACTORY_BUILD_MODEL`, `FACTORY_REVIEW_MODEL`, `FACTORY_MIN_BALANCE_USD`.
