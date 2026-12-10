# AI factory knowledge base

What the factory is, how it works, what it has learned and how it ran on real apps, in one place. Start here if you are new, adopting it in an app, or debugging a run.

The KB summarises; the primary sources stay where they are: [adopting.md](../adopting.md) (setup and every config key), [decisions/README.md](../decisions/README.md) (decisions), [learnings.md](../learnings.md) (lessons, by date), [`agents/`](../../agents/) (prompts) and [`scripts/`](../../scripts/) (gates). When they disagree, the source wins; fix the KB.

| Page | Read it when you want to know |
|---|---|
| [overview.md](overview.md) | what the factory is, its five rules and three layers |
| [pipeline.md](pipeline.md) | how one change moves from issue to merge; risk tiers, light and full mode, labels |
| [agents.md](agents.md) | each role, what it may and may not touch, reviewer rules |
| [gates.md](gates.md) | every deterministic check, the script behind it and when it fails; the human gate checklist |
| [operations.md](operations.md) | scheduler, watchdog, sync, landing, local builds, the control pane, a stuck-run playbook |
| [models-and-cost.md](models-and-cost.md) | which model runs what, measured costs, what moved them |
| [learn-loop.md](learn-loop.md) | how a lesson becomes a rule, and the recurring failure patterns |
| [projects.md](projects.md) | how Family Guardian, Family Chores, Waypoint, PulsePath and mycrm ran, with numbers |
| [glossary.md](glossary.md) | terms |
| [research/](research/README.md) | weekly digests of outside practice: governance, security, autonomy, tools, talks |

## Five things to know before your first run

1. **Specs decide quality.** Across five apps, first-pass rate followed spec quality, not model price. Spend your attention at the spec gate.
2. **Deterministic gates first, AI review second, a person merges.** Only proven high or medium findings block; at most two fix rounds.
3. **Read the Factory state issue** at the start of a session; it says what every autopilot issue waits for.
4. **A PR with no checks is usually a conflict.** GitHub runs nothing on a conflicting PR.
5. **Every lesson goes into a file that enforces it,** with a test that fails on the old code.

## Keeping the KB current

- A new decision or a lesson that changes how the factory works: update the page it affects in the same PR.
- A new app run worth learning from: add a section to [projects.md](projects.md) with dates and sources.
- This repository is public: no secrets, personal data, billing details or third-party product names.

Last reviewed: 10 Dec 2026 (factory v1.23).
