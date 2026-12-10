# Learn loop and failure patterns

## How a lesson becomes a rule

1. A gate, a reviewer or a person catches something an earlier step should have caught.
2. Add a row to [learnings.md](../learnings.md) in the section where the fix belongs: core, stack pack, or the app's own learnings file ([decision 0004](../decisions/README.md)).
3. Turn it into a rule **in a file that enforces it**: a script with a test is best, then a workflow condition, then a role prompt. Prose alone is weakest; at Family Guardian 22 of 32 lessons were enforced only by prose when the trust review counted them (25 Nov 2026).
4. Write the regression test so it fails on the old code.

[learnings.md](../learnings.md) is the chronological record. This page groups the same lessons by pattern so you can spot a repeat.

## Patterns

### 1. The gate checked the wrong thing and passed

- Build picked another issue's change because its proposal mentioned the issue number; every gate passed on the wrong code (FG #7). Now: the change is found by its spec commit.
- Coverage took only the newest `test:` commit, so a review fix hid 15 scenarios (PulsePath #129). Now: every `test:` commit counts.
- A review judged the evidence written at build time, not the gate's later fixes (FG #77). Now: evidence refreshes on every push.
- Strict validation passed a MODIFIED requirement written against an older main, and main silently lost rules (mycrm #263, #267). Now: `stale-modified.mjs`.

**Ask:** does the gate look at the exact head, the exact change and all of its commits?

### 2. Something went quietly unchecked

- A trigger change made reviews skip without any error (FG #44, #45). After changing a trigger, check that the next real run executed.
- e2e write flows merged without ever running (FG #163).
- A factory script with a broken regex failed to parse; nothing imported it, so three spec runs failed after spending their budget (FG #136).
- Local builds kept the process but lost the enforcement: one builder wrote tests and code, and an archive deleted a story's tests (PulsePath TODAY-05).

**Ask:** if this check silently stopped running, what would notice?

### 3. The PR could influence its own checking

- A review read `.factory/config.yml` from the PR branch, so a PR could pick its own reviewer, rewrite reviewer rules or loosen its own limits (PulsePath #79). Now: base-branch config for every checking workflow.
- Agents never get `FACTORY_TOKEN`; the workflow pushes and labels. Owner-only labels (`migration-approved`, `review-overruled`, `evals-approved`) are checked against the actor.
- The app's `CLAUDE.md` files, `.claude/`, `.mcp.json` and `.gitattributes` came from the PR head when reviewers ran; `claude-code-action` began restoring the base `.gitattributes` for the same reason. Now: `base-config.sh --overlays` restores them from the base branch for the review and architect agents ([research 2026-12-10](research/2026-12-10.md), [gates.md](gates.md) review gate).

### 4. Parallel work collides

- Two builds made up the same migration timestamp; another used a date from its spec, earlier than migrations merged meanwhile (FG #12, #18, #47). Now: build-time name, uniqueness and order checks, renumbering in sync.
- Spec PRs conflicted on adjacent rows of a shared feature map (PulsePath). Now: spec writers never edit shared index files.
- A merge kept both copies of a handler registration; types and unit tests passed (mycrm #281). Now: `duplicate-calls.mjs`.
- Lanes stay apart by module boundaries, not by review (`module-check.mjs`, [decision 0012](../decisions/README.md)).

### 5. The environment differs from the runner

- CRLF on a Windows laptop made a regex count 0 requirements; Linux runners never showed it.
- Removing a worktree followed a junction into `.factory/core` and deleted it (first real local red check).
- An install without scripts skipped `wxt prepare`, so extension tests loaded 0 files (FG #184).
- The build's database held a migration's first draft (mycrm #271).
- Previews used the production database without the PR's migration (FG #42).

**Ask:** does the gate run on a fresh, LF, Linux-like state, the same way CI does?

### 6. The loop never ends

- Spec reviews asked for changes again and again, mostly for lows (FG #9, #10). Now: only proven high and medium block; two fix rounds; lows become builder notes.
- A merge conflict counted as a fix round. Now: the watchdog merges main.
- The owner disagreed with a medium finding and could only argue (mycrm #277). Now: `review-overruled`.

### 7. Limits that waste work

- A turn cap stopped a test writer that had already finished (FG #9). Now: time limits, `continue-on-error`, deterministic gates decide.
- About 230 denied tool calls in 56 runs, 150 of them `cd` prefixes; later 754 in 339 runs. Now: read-only commands in every allowlist, and denied calls listed in each metrics comment.

### 8. The product works in tests, not for users

- Screens nobody could open (Waypoint). Now: wiring check (Next.js) and `nav-check.mjs` (Compose).
- "Merged but not working" is caught by opening the real pages: the product check ([decision 0013](../decisions/README.md)).

### 9. Domain knowledge an agent would get wrong

Keep it in `platform-notes.md`, which every agent reads: Supabase CLI needs `--yes` in CI; `next build` type-checks test files; Samsung Health Data SDK reads need a real device; Robolectric with WorkManager and Compose dialogs that never idle; MV3 service worker facts. A new surprise goes there the same day.

### 10. Spec quality rules that came from real defects

From Family Guardian's first specs (FG #9): new stored data needs a proposed ADR; hash identifiers with a keyed HMAC, never a plain hash; every external call has a failure scenario and security controls fail closed; a new secret revokes the one it supersedes; destructive actions confirm and name what they delete; requirement text stays under 500 characters; a delta that creates a capability has a `## Purpose`.
