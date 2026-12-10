# Overview: what the factory is and the rules it keeps

The AI factory turns a GitHub issue into a tested, reviewed pull request. People set the target and decide at the gates. Agents write the spec, the tests and the code, often overnight. Deterministic scripts check each step before any AI reviewer looks at it.

It started inside Family Guardian on 17 Nov 2026, merged with Waypoint's factory, and moved to this repository on 28 Nov 2026 so that every app calls the same versioned workflows ([decision 0001](../decisions/README.md), [0003](../decisions/README.md)).

## The five rules

1. **No agent approves its own work.** A person (or Claude on the desktop acting as the delegated gate) merges. The factory never merges by itself unless an app opts in to `features.auto_land` ([decisions 0006, 0015](../decisions/README.md)).
2. **The checker is not the producer.** A separate agent writes the tests before the developer starts. The developer cannot edit them. Deterministic gates run before the AI review, and reviews use a different model family from builds.
3. **Every gate leaves evidence in the PR.** The evidence table, the metrics comments and every `Gate (Claude):` decision stay in GitHub.
4. **Everything is a versioned file.** Specs, agent prompts, config, overlays, decisions and lessons are all in git.
5. **Every lesson becomes a rule in a file.** A lesson that lives only in prose is not enforced. See [learn-loop.md](learn-loop.md).

## Three layers ([decision 0004](../decisions/README.md))

| Layer | Lives in | Holds | A fix goes here when |
|---|---|---|---|
| Core | this repo: `agents/`, `scripts/`, `.github/workflows/` | role prompts, gates, scheduler, reusable workflows, CLI, control pane | it would hit any app on any stack |
| Stack pack | `packs/<stack>/` | extra gates, CI checks, role rules, `platform-notes.md`, spec rules, stack defaults | it is about the stack (Supabase, Gradle, WXT, plain Postgres) |
| App | the app repo: `.factory/config.yml`, `.factory/overlay/<role>.md`, `openspec/`, app ADRs | domain rules (privacy, tenancy), commands, risk settings | it is about this product only |

An agent's prompt is assembled in that order: core role, then each pack's `rules/<role>.md`, then the app overlay. Workflows that judge a PR read the config and overlays from the **base** branch, so a PR cannot choose its own reviewer or loosen its own rules.

## What the factory is not

- Not a hosted service. It runs on GitHub Actions in each app's repo, or on the desktop through local builds.
- Not an autonomous merger by default. The spec merge is the human approval of what gets built.
- Not stack-specific. Any stack works once the config says how to check, build and run tests ([decision 0009](../decisions/README.md)).

## Vocabulary you need first

- **Change**: an OpenSpec folder in `openspec/changes/<name>/` with proposal, design, tasks, delta specs and NOTES.
- **Spec PR** (`spec/<n>`): adds the change. Merging it marks the issue `ready`.
- **Factory PR** (`factory/<n>`, or `feat/<n>-…` for local builds): implements the change and archives it into `openspec/specs/`.
- **Gate**: a point where something decides pass or fail. Deterministic gates are scripts; the human gate is a person or Claude on the desktop.
- **Light / full mode**: how much checking a build gets. See [pipeline.md](pipeline.md#light-and-full-mode).

More terms: [glossary.md](glossary.md).
