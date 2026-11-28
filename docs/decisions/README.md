# Factory decisions

| # | Decision | Read it when you touch |
|---|---|---|
| 0001 | The factory lives in its own public repo, `nhanquy-tran/ai-factory`, and apps call its reusable workflows. Public because Family Guardian is public and a public repo cannot call workflows in a private one. No secrets or client code are kept here. Approved by the owner on 28 Nov 2026. | visibility, new apps |
| 0002 | Apps pin a tag (`@v1` plus `factory_ref: v1`); the workflows clone the core into `.factory/core/` at run time. Breaking changes get a new major tag. | releases, workflows |
| 0003 | The core started from Waypoint's factory (DeepSeek build agents, Claude review, budget gate, scheduler with lanes, spec gate, wiring check, risk-tiered review); Family Guardian's extras (spec workflow, watchdog, evidence, docs job, verifier, hidden tests) are added behind feature switches. | scope of the core |
| 0004 | Three layers: core (this repo), stack packs (`packs/<stack>`: gates, CI checks, rules, platform notes) and the app (config, overlays, specs, app ADRs). | where a fix belongs |
| 0005 | App values come from `.factory/config.yml`; repo variables override them for quick changes. | config |
| 0006 | Claude on the desktop stays the delegated gate in each app (FG ADR 0013, Waypoint D14); the factory never merges by itself. | merging |
| 0007 | Family Guardian's extras (full mode, spec writer in Actions with autopilot specs, watchdog, evidence refresh, docs job, architecture check, `@claude` fixer) are ported behind `features.*` switches and `mode: full`, all off by default, so other apps run unchanged. Every agent step honours `models.build` or `models.review`. FG-only values live in the `extension-wxt` pack or the FG example overlays. | feature switches, `build.yml` full mode |

History before the split: Family Guardian ADRs 0006, 0007, 0013–0015, 0017–0019, 0022, 0023 (summarised in [history-family-guardian.md](history-family-guardian.md)); Waypoint and Family Chores `docs/experiment/DECISIONS.md` D1–D20. Lessons: [../learnings.md](../learnings.md).
