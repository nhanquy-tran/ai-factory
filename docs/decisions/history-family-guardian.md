# History: Family Guardian's factory decisions

Family Guardian (FG) ran the first version of this factory from 17 to 28 Nov 2026. Its factory ADRs are summarised here as history; the full texts stay in the FG repository (`docs/decisions/`). Where the core now carries the decision, the last line of each entry says where.

## FG 0006. AI factory: Claude Code Action, OpenSpec, GitHub Actions (17 Nov 2026)

Agents are Claude Code run in GitHub Actions by `anthropics/claude-code-action`, with role files per agent. Changes are OpenSpec proposals; issue labels drive a state machine; gates are CI, then AI review, then a human merge. BMAD, Spec Kit and hosted factories were rejected as heavier or less transparent. Spec approval is the key human gate.
Core: the whole pipeline (README, `agents/`, `.github/workflows/`).

## FG 0007. Factory authentication and cost control (17 Nov 2026)

An Anthropic Console API key (`CLAUDE_API_KEY`), not a subscription token, so runs do not use the owner's interactive limits. Cost caps: issues per run, timeouts, one factory job at a time, and a Console spend limit as the hard cap. No model gateway (a deviation accepted for a one-person project).
Core: `CLAUDE_API_KEY`, `FACTORY_MAX_PER_RUN`; DeepSeek's balance gate (`budget-check.mjs`) is the core's hard cap for DeepSeek builds.

## FG 0013. Claude as delegated human gate (17 Nov 2026)

The interactive Claude session takes the spec and build gates for the owner: critical review, fix requests, merge when no high or medium finding remains, at most 3 spec fix rounds and 2 build attempts. Privacy and security ADRs, destructive migrations, new services or secrets are always escalated. Factory agents never merge; every gate decision is a `Gate (Claude):` comment.
Core: decision 0006.

## FG 0014. Factory cost tuning (17 Nov 2026)

Day 1 cost about $14, mostly the Opus spec writer and a reviewer that ran on every push. Spec writer moved to Sonnet, one review per PR (re-review only by label or dispatch), lower caps, a context budget for every agent, and `@claude` runs serialised per issue and metered like the other agents.
Core: `review.yml` (one review, `re-review` label), context budgets in `agents/`, `claude.yml` (`features.claude_fixer`).

## FG 0015. Self-fixing factory: arbiter, watchdog, shared platform knowledge (18 Nov 2026)

A test arbiter decides wrong-test vs wrong-code by the spec (later replaced by the debugger, FG 0017); a watchdog restarts stalled runs and merges main into conflicting factory/spec PRs or asks `@claude`; `docs/platform-notes.md` collects platform surprises every agent reads; agent rules for migration timestamps, stale specs and spec size.
Core: `watchdog.yml` and `watchdog.sh` (`features.watchdog`), pack `platform-notes.md` files.

## FG 0017. Factory upgrade: specs as source of truth, verify gate, scheduler, two-stage review, debugger, hidden tests (17 Nov 2026)

Merged changes are archived into `openspec/specs/`; a verifier writes `VERIFY.md` and `VERIFY: CRITICAL` blocks the archive; the test writer adds 3 to 6 hidden acceptance tests the developer never sees; the debugger (systematic debugging) replaces the arbiter; review in two stages; a scheduler specifies and builds `autopilot` issues in `Depends on` order without `Touches` overlap; agents get no repository token; nightly docs job; lean `CLAUDE.md`. Addendum: hidden-test verdict by the debugger, evidence recomputed on every push.
Core: archive, debugger and two-stage review in the core; full mode in `build.yml` (`mode: full` or `features.full_mode_label`), `spec.yml` and autopilot specs in the scheduler (`features.spec_in_actions`), `evidence.yml` (`features.evidence`), `docs.yml` (`features.docs_job`).

## FG 0018. Factory light mode (18 Nov 2026)

`FACTORY_MODE=light` cut cost per issue by about 40 %: shorter specs, no AI review on spec PRs, no hidden tests, one test per scenario, no verifier, one combined review stage. Full mode stays for risky changes; a `full-mode` label builds one issue in full mode.
Core: `mode: light | full` in the config, `features.full_mode_label`.

## FG 0019. Factory waste cuts (18 Nov 2026)

Step time limits replace `--max-turns` (which never stopped a run); `Bash(cd:*)` in every allowlist; spec lint inside the spec eval; `openspec validate --specs --strict` in CI; the docs job works through a queue file and opens its PR even after an early stop; Dependabot patch and minor updates auto-merge; rework and denial KPIs on the dashboard.
Core: time limits and allowlists in every workflow, `spec-lint.mjs`, the docs queue in `docs.yml`.

## FG 0022. Design review for risky specs and a weekly architecture check (19 Nov 2026)

A deterministic risk tier (`risk-tier.mjs`) marks specs with migrations, new data, sensitive capabilities, 3+ capabilities, new dependencies or ADRs as high; those need a design template and an architect review before the spec gate. A weekly architecture steward reads `arch-facts.mjs` facts and posts one `architecture` issue. Amendment (23 Nov): architect on Sonnet by default, Opus for `security` or `privacy` issues, after a replay of three reviews.
Core: `risk-tier.mjs` (`risk.sensitive`), `architect.yml`, `architecture.yml` (`features.architecture_check`). The Opus-for-security model switch is not in the core (`FACTORY_REVIEW_MODEL` sets one model).

## FG 0023. Coverage minimums per area that only go up (19 Nov 2026)

`@vitest/coverage-v8` with line and branch minimums per area in `vitest.config.ts`; `autoUpdate` raises them as coverage grows and the gate commits the new numbers; `npm run check:ci` runs coverage in CI and in the factory gate; the evidence shows coverage by area.
Core: `commands.check` (`check:ci` by default) and `coverage-table.mjs`.
