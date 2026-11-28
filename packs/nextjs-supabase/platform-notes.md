# Platform notes

Facts about the platforms we build on that caused real defects in Family Guardian (FG #n) or here. Every agent reads this before writing a spec, test or code. Add a line whenever a platform behaviour surprises a gate.

## Supabase / Postgres

- **PostgREST returns at most 1000 rows per request** by default. Never read a growing table and aggregate in TypeScript; aggregate in SQL (functions with `security invoker` so RLS applies). (FG #12)
- **Migrations must be newer than the last applied one**; name new files with the current UTC time (`date -u +%Y%m%d%H%M%S`), later than every existing file. Never edit an applied migration. (FG #13)
- **Read `supabase/migrations/` on main before designing schema changes**: never create a column, function, trigger or grant that already exists; reference it. (FG #13, #14)
- **supabase-js upserts update the conflict key too** (`ON CONFLICT ... DO UPDATE SET <every payload column>`), so the key column needs `grant update`. Database tests for upserts must use that exact SQL, not a hand-written upsert that skips the key. (Waypoint: quiz save failed live)
- `security definer` functions: `set search_path = ''` and `revoke execute ... from public, anon, authenticated`. (FG #7, #10)
- `pg_cron` / `pg_net` / Vault are not available in the PGlite test harness: guard their use in migrations.

## Product behaviour

- A new secret, code or token revokes the ones it supersedes. (FG #9)
- Destructive actions need a confirmation step that names what will be deleted. (FG #9)
- Every external call (database, API) has a failure path; security controls fail closed. (FG #9)
- Deleting a parent row says what happens to derived records (earned points, history); cascades must not erase earned value. (FC #5)
- Limits and uniqueness are enforced in the database, not by count-then-insert in code; concurrent inserts must not exceed them. (FC #3)
- RLS that compares a row to the caller's own column (campus, family) is only as strong as who can edit that column: guard it. (Waypoint #36)

## Next.js

- A route handler that answers a form POST must redirect with status 303 (`NextResponse.redirect(url, 303)`). The default 307 makes the browser repeat the POST at the target, and Supabase's OAuth authorize URL answers 405, so sign-in silently fails. (Waypoint, Google sign-in)

## GitHub

- Pushes and PRs made with `GITHUB_TOKEN` do not trigger other workflows; the build dispatches CI and the review itself.
- Agent steps get no repository token in their shell (`GH_TOKEN: ""`): pushes, PRs and labels are done by workflow steps.

## Factory agent permissions

- Agents can only delete files with `git rm`. Edit and Write tools cannot delete.
- Agents prefix commands with `cd <dir> &&`; allowlists include `Bash(cd:*)` and agent files say to run from the repository root.
- Agent steps use step `timeout-minutes` with `continue-on-error`; the gates decide, not the agent's exit status.

## OpenSpec

- `openspec/specs/` is current behaviour. A change that alters existing behaviour uses MODIFIED (full requirement text) or REMOVED; ADDED for an existing requirement name fails archive.
- `openspec validate --specs --strict` needs a real `## Purpose` in every spec; a delta that creates a capability starts with `## Purpose`.
- Requirement text over 500 characters fails `--strict` on the main specs after archive.
