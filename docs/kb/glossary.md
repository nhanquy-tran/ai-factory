# Glossary

| Term | Meaning |
|---|---|
| ADR | Architecture decision record. App ADRs live in the app; factory decisions in [decisions/README.md](../decisions/README.md). |
| Archive | `openspec archive <change>`: folds a change's deltas into `openspec/specs/`. Done on the factory PR, so main's specs always match main's code. |
| Builder notes | Low findings written into the change's NOTES.md for the developer, instead of a fix round. |
| Capability | A spec area (`openspec/specs/<capability>/spec.md`); with `modules.roots`, also a code folder imported only through its index. |
| Control pane | The dashboard at nhanquy-tran.github.io/ai-factory. |
| Delegated gate | Claude on the desktop taking the human gates for the owner, within written limits ([decision 0006](../decisions/README.md)). |
| Delta spec | ADDED / MODIFIED / REMOVED requirements in a change, written against main's specs. |
| Evidence table | The gate results in a factory PR body; "Evidence (latest push)" is recomputed on each push. |
| Factory state | The single issue the scheduler rewrites with every autopilot issue and what it waits for. |
| Fix round | One request to fix proven high or medium findings, then one re-check. |
| Full / light mode | How much checking a build gets ([pipeline.md](pipeline.md#light-and-full-mode)). |
| Golden set | An app's AI eval cases; may only grow without `evals-approved`. |
| Hidden acceptance tests | 3 to 6 tests the developer never sees (full mode). |
| Lane | A scheduler slot type: database, shared, web. |
| Laptop cost | API-equivalent price of local Claude Code work; not a bill. |
| Local build | A build on the desktop by Claude sub-agents, held to the same gates by `ai-factory gates`. |
| Overlay | `.factory/overlay/<role>.md`: app rules appended to a role prompt. |
| Pack | `packs/<stack>/`: a stack's gates, rules, notes and defaults. |
| pass^k | An eval case passes only when all k runs pass. |
| Red / green | Tests fail before the implementation / pass after it. |
| Risk tier | `risk-tier.mjs` output, low or high; high adds design sections, the architect and two review stages. |
| Should not build | An architect verdict that puts the issue on hold. |
| Spec gate | The decision to merge a spec PR: the approval of what gets built. |
| Test-arbitrated | Label for a test the debugger changed in a way that alters an assertion; the gate checks it. |
| Touches | Files or areas a change edits, from its proposal; the scheduler locks on them. |
