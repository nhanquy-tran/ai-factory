# Factory improvements, planned 10 Dec 2026

From the KB review of 10 Dec (mycrm data to 02:30 UTC, the five apps' history, research digest 2026-12-10). Factory tooling, so each item is built directly as one PR (not through the factory), landed with `ai-factory land <pr> --require land-ready-fresh`, then tagged and `v1` moved. Data from mycrm is read in a worktree, never in its main checkout.

| Order | Issue | Item | Size | Depends on |
|---|---|---|---|---|
| 1 | [#68](https://github.com/nhanquy-tran/ai-factory/issues/68) | Review runs that fail as "workflow file issue" with no jobs | S–M (diagnosis first) | none |
| 2 | [#69](https://github.com/nhanquy-tran/ai-factory/issues/69) | auto-land: "nothing ready" is not a failure | S | none |
| 3 | [#66](https://github.com/nhanquy-tran/ai-factory/issues/66) | Checking agents read CLAUDE.md, .claude/, .gitattributes from base | S | none |
| 4 | [#65](https://github.com/nhanquy-tran/ai-factory/issues/65) | Risk tier: stop rating almost everything high | M | none |
| 5 | [#67](https://github.com/nhanquy-tran/ai-factory/issues/67) | Real first-pass rate per model | M | #68, #69 (clean run data) |
| 6 | [#70](https://github.com/nhanquy-tran/ai-factory/issues/70) | Spec-approval-to-build-start wait, then cut the largest cause | M–L | #67 (same metrics plumbing) |

## Status (10 Dec)

| Issue | Result |
|---|---|
| #68 | done, v1.23.1 (#73): phantom runs from workflow-token pushes are a GitHub behaviour; the scheduler deletes the failed ones, `land` ignores failed ones with no jobs. Follow-up v1.24.1 (#77): `land` also ignores waiting phantoms, and sync dispatches the security workflow on its push. |
| #69 | done, v1.23.2 (#74): auto-land is red only for a refusal; "Merged n, still waiting n, refused n". |
| #66 | done, v1.23.3 (#72): `CLAUDE.md`, `.claude/`, `.mcp.json`, `.gitattributes` from the base for review and architect. |
| #65 | done, v1.24.0 (#75): precise migration and sensitive rules, `risk.sensitive_data`, `risk.migration_is_risky`. mycrm 89 % to 82 % unchanged, 46 % with a narrower config (owner's call). |
| #67 | done, v1.25.0 (#80): first pass per build model on the Health tab and `scripts/first-pass.mjs`. mycrm (Sonnet) 47 of 110 (43 %; debugger 54, review fix round 28, test-arbitrated 19); Waypoint (DeepSeek) 40 of 57 (70 %). Different stacks and story sizes: not a model ranking. |
| #70 | done, v1.26.0 (#81): wait breakdown on the Health tab and `scripts/wait-times.mjs`. mycrm queue 133 h of 193 h; after the 9 Dec lock fixes 82 % of queue time is dependencies (mostly plan chains). Fixed: a `Depends on` that names a PR now resolves to its issue (mycrm #288 waited 2.5 h). |

## Parallel lanes

- **Lane A (workflows):** #68 then #69. Both touch the land and review workflows and `land.mjs`; keep them in one lane.
- **Lane B (gate inputs):** #66, then #65. `base-config.sh` and `risk-tier.mjs`; no shared files with lane A.
- **Lane C (metrics):** #67 then #70, after lane A merges. Control pane (`dashboard/`) and new metrics scripts.

Lanes A and B can run at the same time in separate worktrees.

## Per item: done means

- A test that fails on the old code; `npm run check` passes.
- The KB page it touches is updated in the same PR (`docs/kb/`), and the research tracker row closed where there is one.
- A `docs/learnings.md` row.
- Verified on real mycrm data where the item is about mycrm (replay or the next real run), and the result written on the issue.

## Not in this plan

Item 7 (slower factory releases: test on one real build or batch per day) is a working rule, not a build; item 8 (UI-smell checklist, log secret scan, usage-limit wait setting) stays in the research tracker.
