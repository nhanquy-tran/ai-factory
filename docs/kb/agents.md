# Agents: who produces, who checks

Prompts live in [`agents/`](../../agents/). Each app adds pack rules and an overlay ([overview.md](overview.md#three-layers-decision-0004)). On the desktop, `.claude/agents/<role>.md` points at the three files (`npm run factory:core` clones the core into `.factory/core/`).

| Role | Kind | Runs | Model setting | Writes | Cannot |
|---|---|---|---|---|---|
| spec-writer | produces | per issue | `models.build` (spec on the desktop: your session) | `openspec/changes/<name>/` | product code; shared index files (feature maps) |
| architect | checks | risk-high spec PRs | `models.review` | one comment with a verdict, lows as builder notes | edit anything |
| test-writer | produces | build, first | `models.build` | visible tests, hidden acceptance tests (full), minimal stubs | product code |
| developer | produces | build, after the tests commit | `models.build` / `build_high` | code, migrations, ticked `tasks.md`, NOTES | tests, applied migrations, `docs/`, `.github/`, `.factory/`, `.env*` |
| debugger | produces | once, when a gate fails | `models.build` | root-cause fix; test edit only by the spec | weaken a test silently (`test-arbitrated` unless the edit changes no assertion, [0016](../decisions/README.md)) |
| verifier | checks | full mode | `models.build` | `VERIFY.md` | code |
| spec-reviewer | checks | review stage 1 | `models.review` | review comment and verdict marker | code |
| quality-reviewer | checks | stage 2, risky PRs | `models.review` | review comment and verdict marker | code |
| docs-writer | produces | after merge | `models.build` | `docs/` from "Docs to update" | code, specs |
| architecture-steward | checks | weekly | `models.review` | one `architecture` issue | code |
| fixer (`@claude`) | produces | owner comment | `models.build` | gate fixes, conflict merges | anything outside its allowlist |

## Why the split

- The test writer works before and apart from the developer, so tests describe the spec, not the code. The red check proves they fail first.
- The developer's STOP rule: a test that looks wrong is written up under `## Test concerns` in NOTES.md, never worked around. The debugger decides by the spec.
- Reviews run on a different model family (Claude) from builds (DeepSeek by default), so the same blind spots are less likely on both sides. For local builds on Claude, reviews may stay on DeepSeek for the same reason ([decision 0010](../decisions/README.md)).

## What every producing agent is told

- **Context budget**: read `CLAUDE.md`, platform notes, the specs the change touches, the change folder and the files it edits. No repo scans, no lockfiles, no build output.
- **Work efficiently**: one `Write` per new file, few `Edit`s, run only related tests until the end, run check and build once at the end. Every turn re-reads the whole context, so extra turns cost.
- **Time limits, not turn caps**: steps stop on wall time. `--max-turns` never stopped a run and once threw away finished work (FG #9, 37 turns against a cap of 30).
- **Leave no scratch files** (Waypoint #6: a scratch test reached the PR).
- **Follow main over the spec** when they disagree about what already exists, and say so in NOTES.md.

## Reviewer rules

- Severity high, medium, low. Only high and medium block, and only with **proof**: a `file:line` contradiction, a command output or a failing test. Unproven findings are low.
- Stop rule: at most two fix rounds per PR (three for specs at the gate). The reviewer can always find something.
- Lows never start or widen a fix round; the architect's lows go to NOTES.md as builder notes.
- A verdict ends in a `<!-- factory-review {...} -->` marker; `review-verdict.sh` turns it into the `factory/review` status and label.
- The architect may answer "should not build"; the issue goes `on-hold`.
- Fail-open of a protection is high (architect checklist item 8, from the Sonnet replay in [models-and-cost.md](models-and-cost.md)).
