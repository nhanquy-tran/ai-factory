# AI Factory

Reusable GitHub workflows, gates and agent prompts that turn approved OpenSpec changes into tested pull requests. One factory, many apps: each app keeps a small config, thin caller workflows and its own rules; the factory lives here and is released with version tags.

Used by Family Guardian, Waypoint and Family Chores. Control pane: https://nhanquy-tran.github.io/ai-factory/ (switch between projects in the header).

## How it works

| Stage | Reusable workflow | What it does |
|---|---|---|
| Spec | (desktop) + `checks.yml` | The spec writer drafts an OpenSpec change; CI runs the spec eval (size, `## Wiring`, `## Access`, risky design sections) on `spec/*` PRs |
| Design review | `architect.yml` | Risky specs (migration, stored data, sensitive capability, 3+ capabilities, new dependency) get the architect agent |
| Approve | `spec-approved.yml` | A merged spec PR marks its issue `ready` |
| Schedule | `scheduler.yml` | Starts `ready` issues by lane (database 1, shared 1, web N) when dependencies are merged; writes the "Factory state" issue |
| Build | `build.yml` | Test writer, then developer, then gates (tests not weakened, protected paths, check, pack gates, build), debugger on failure, PR with evidence |
| Review | `review.yml` | One light review; risky PRs get spec compliance then code quality |
| Sync | `sync.yml` | Keeps both sides of append-only files (i18n) when parallel PRs conflict |
| Gate | (desktop) | Claude on the desktop merges when every gate passes and the review has no high or medium finding |

Build agents run Claude Code against DeepSeek's Anthropic-compatible API by default; reviews run on Claude, so a different model family checks the code. Both are set per app in `.factory/config.yml`.

## Layout

```
.github/workflows/   reusable workflows (workflow_call) and the factory's own CI
agents/              core role prompts (spec writer, architect, test writer, developer, debugger, reviewers)
packs/<stack>/       stack packs: extra gates, CI checks, rules and platform notes (nextjs-supabase)
scripts/             gates, evals, scheduler, metrics, config loader, with tests
dashboard/           the control pane (GitHub Pages)
templates/app/       caller workflows and config for an app
docs/                factory decisions and how to adopt the factory
```

## Adopting

See [docs/adopting.md](docs/adopting.md). In short: add `.factory/config.yml`, copy `templates/app/.github/workflows/*`, add `.factory/core/` and `.factory/tmp/` to `.gitignore`, and keep `.github/actions/setup` (Node and dependencies).

## Releasing

Tag `vX.Y.Z` and move `v1`. Apps pin `@v1` (and pass `factory_ref: v1`); a breaking change gets `v2`.

## Licence

No licence is granted yet: all rights reserved by the owner. The repository is public so that public apps can call its workflows.
