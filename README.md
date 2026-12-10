# AI Factory

Reusable GitHub workflows, gates and agent prompts that turn approved OpenSpec changes into tested pull requests. One factory, many apps: each app keeps a small config, thin caller workflows and its own rules; the factory lives here and is released with version tags.

Used by Family Guardian, Waypoint and Family Chores (npm, TypeScript, Vitest) and, from PulsePath on, Android apps built with Gradle (Kotlin, Jetpack Compose). Control pane: https://nhanquy-tran.github.io/ai-factory/ (switch between projects in the header).

**Add an app:** `npx -y github:nhanquy-tran/ai-factory#v1 init`, then `setup-repo` and `doctor` ([docs/adopting.md](docs/adopting.md)).

## How it works

| Stage | Reusable workflow | What it does |
|---|---|---|
| Spec | (desktop), or `spec.yml` with `features.spec_in_actions` + `checks.yml` | The spec writer drafts an OpenSpec change; CI runs the spec eval (size, `## Wiring`, `## Access`, risky design sections) on `spec/*` PRs |
| Design review | `architect.yml` | Risky specs (migration, stored data, sensitive capability, 3+ capabilities, new dependency) get the architect agent |
| Approve | `spec-approved.yml` | A merged spec PR marks its issue `ready` |
| Schedule | `scheduler.yml` | Starts `ready` issues by lane (database 1, shared 1, web N) when dependencies are merged; with `features.spec_in_actions` also starts specs for `autopilot` issues; writes the "Factory state" issue |
| Build | `build.yml` | Test writer, then developer, then gates (tests not weakened, protected paths, check, pack gates, build), debugger on failure, PR with evidence. Full mode adds hidden acceptance tests and the verifier |
| Review | `review.yml` | One light review; risky PRs get spec compliance then code quality |
| Sync | `sync.yml` | Keeps both sides of append-only files (i18n) when parallel PRs conflict |
| Evidence | `evidence.yml` (`features.evidence`) | Recomputes a factory PR's evidence and re-runs the spec eval on spec PRs on every later push |
| Watchdog | `watchdog.yml` (`features.watchdog`) | Restarts stalled agent runs, merges main into conflicting factory/spec PRs, revives missed cron slots |
| Fixer | `claude.yml` (`features.claude_fixer`) | An owner's `@claude` comment runs Claude Code with an allowlist (gate fix rounds, conflicts) |
| Docs | `docs.yml` (`features.docs_job`) | Applies the "Docs to update" notes of archived changes in one docs PR |
| Architecture | `architecture.yml` (`features.architecture_check`) | Weekly facts plus the architecture steward's report as an `architecture` issue |
| Gate | (desktop) | Claude on the desktop merges when every gate passes and the review has no high or medium finding |

Build agents run Claude Code against DeepSeek's Anthropic-compatible API by default; reviews run on Claude, so a different model family checks the code. Both are set per app in `.factory/config.yml`: producing agents (spec writer, test writer, developer, debugger, verifier, docs writer, fixer) use `models.build`, checking agents (reviewers, architect, architecture steward) use `models.review`.

The stack is set per app too: `commands` (check, build), `tests` (the command that runs test files, the test file globs, the hidden acceptance folder) and `tools.allow` (extra commands the agents may run). The defaults are the npm and Vitest values; the `android-compose` pack holds the Gradle ones.

Family Guardian's extras are behind switches in `features` (all off by default): `full_mode_label`, `spec_in_actions`, `watchdog`, `evidence`, `docs_job`, `architecture_check`, `claude_fixer`; `mode: full` turns on hidden acceptance tests and the verifier for every build. Apps that do not set them run exactly as before.

## Layout

```
.github/workflows/   reusable workflows (workflow_call) and the factory's own CI
agents/              core role prompts (spec writer, architect, test writer, developer, debugger, verifier, reviewers,
                     docs writer, architecture steward)
packs/<stack>/       stack packs: extra gates, CI checks, rules and platform notes (nextjs-supabase, extension-wxt,
                     android-compose, node-postgres)
scripts/             gates, evals, scheduler, metrics, config loader, with tests
dashboard/           the control pane (GitHub Pages)
templates/app/       caller workflows and config for an app
templates/examples/  a full app config with overlays (Family Guardian)
docs/                factory decisions, learnings, how to adopt the factory, and the knowledge base (docs/kb)
```

## Knowledge base

[docs/kb/](docs/kb/README.md): how the factory works, its gates, operations, costs, failure patterns and how it ran on each app.

## Adopting

See [docs/adopting.md](docs/adopting.md). In short: add `.factory/config.yml`, copy `templates/app/.github/workflows/*`, add `.factory/core/` and `.factory/tmp/` to `.gitignore`, and keep `.github/actions/setup` (Node and dependencies, or Java, the Android SDK and Gradle for an Android app).

## Releasing

Tag `vX.Y.Z` and move `v1`. Apps pin `@v1` (and pass `factory_ref: v1`); a breaking change gets `v2`.

## Licence

No licence is granted yet: all rights reserved by the owner. The repository is public so that public apps can call its workflows.
