---
name: factory-local-build
description: Build an approved OpenSpec change on the desktop with Claude Code sub-agents instead of the factory in GitHub Actions, held to the same gates (ai-factory gates). Use when the user or the lead session says "build locally", "local builder", "build issue #N on the laptop", or when the factory cannot run (no API credit, model too slow for the stack).
---

# Local factory build

A local build follows the factory's order and is checked by the factory's own gates, so it is trusted like a factory build without trusting the builder. The lead session runs this; builders are sub-agents (or separate Claude Code sessions) in their own git worktrees.

## Before starting

- The change's spec is merged on `main` (issue labelled `ready`), and its dependencies are merged.
- `.factory/core/` exists (`npm run factory:core`, or the clone command in package.json); the agent pointers in `.claude/agents/` read from it. Run `npx -y github:nhanquy-tran/ai-factory#v1 agents` once to give each role its model (`models.local` in `.factory/config.yml`).
- Parallel builds only in separate lanes (different modules or features); shared files (`paths.protected`, build settings, version catalogues) are changed by the lead on `main`, never by a builder.
- On a laptop, keep it awake for the run, or a sleeping machine leaves builds half done.

## One change, end to end

1. **Start.** `npx -y github:nhanquy-tran/ai-factory#v1 start <issue>` moves the issue to the control pane's in-progress column. Then `git worktree add ../<app>-wt/<change> -b feat/<issue>-<change> main` (the `feat/<issue>-` branch name links the PR to its issue on the pane).
2. **Test writer** (sub-agent `test-writer`, its own run): writes the tests for every scenario from the change's specs, nothing else. The lead commits them as `test: scenarios for <change> (#<issue>)`. This commit is the hand-over point the gates check against.
3. **Developer** (sub-agent `developer`, a separate run that did not write the tests): implements until the tests and the app's check pass, archives the change (`openspec archive`), commits as `feat: <title> (#<issue>)`. It never edits the test files from step 2; if a test looks wrong it writes `## Test concerns` in NOTES.md and stops.
4. **Gates.** In the worktree: `npx -y github:nhanquy-tran/ai-factory#v1 gates`. It checks: a `test:` commit exists; test files unchanged since it; protected paths untouched; tests fail on the tests commit alone (red); every scenario has a test with its title; check + pack gates (+ trace check) + build pass; the tests pass now (green). Fix failures with the developer (or a `debugger` sub-agent), never by editing the tests. `--no-red` skips the red run when it is too slow, and the evidence says so.
5. **PR.** Push and open the PR (`<type>: <summary> (#<issue>)`, body `Closes #<issue>`). Then `npx -y github:nhanquy-tran/ai-factory#v1 gates --post <pr>` posts the evidence, dispatches the factory's AI review (`models.review`), moves the issue to in-review, and posts the test writer's and developer's steps (time, tokens, cost at API prices) from this laptop's Claude Code transcripts, so the issue's timeline on the control pane shows them. Start sub-agents with their factory type (`test-writer`, `developer`, `debugger`) so the pane puts each in its step.
6. **Gate and merge.** The lead merges when the gates passed and the review has no high or medium finding with proof, following the app's review rules. Remove the worktree after the merge.
7. **Later steps.** Fix rounds after the PR, spec batches and the lead session's own work reach the pane with `npx -y github:nhanquy-tran/ai-factory#v1 usage --post` (project-level work goes on the Factory state issue). It only posts what is new or grew, so run it after each merge or once a day. The control pane shows these as "laptop" cost, apart from paid API spend.

## After a pause (sleep, usage limit, restart)

- For each worktree: `git status` and `git log main..HEAD --oneline`. If files are still changing, a builder is still running: do not start a second one there.
- No `test:` commit yet: restart the test writer with "review what is there, finish the tests for every scenario".
- `test:` commit present: restart the developer with "review what is there, finish tasks.md, do not edit the tests".
- Then run step 4. The gates do not care how many sessions it took; they check the commits.

## Model use (subscription limits)

- Strongest model for the lead, spec writing and reviews; a faster model for test writer, developer and debugger (`models.local`).
- Brief sub-agents with file paths, not pasted content. One change per builder; three builders at once is a good ceiling on one laptop.
