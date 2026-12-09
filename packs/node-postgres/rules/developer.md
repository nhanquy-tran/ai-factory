## Node + plain Postgres (node-postgres stack pack)

- Read `.factory/core/packs/node-postgres/platform-notes.md` before changing SQL or database code.
- New migrations go in the folder `paths.migrations` (`FC_MIGRATIONS`), named `NNNN_snake_case.sql` with the number one above the highest on main. Never edit, rename or delete a migration that is on main; add a new one.
- Every table you create needs the tenant column (`FC_TENANT_COLUMN`, default `workspace_id`), `alter table ... enable row level security` and at least one `create policy ... on <table>`, all in the same migration. The pack gate (`bash .factory/core/packs/node-postgres/gate.sh`) fails otherwise. Use a waiver comment (`-- factory: no-tenant <reason>` or `-- factory: no-rls <reason>`) only when the spec or design says the table is not tenant data.
- Set the tenant with `set_config('app.workspace_id', $1, true)` inside a transaction; never with a session-level `set`.
- Every `new Pool(...)` gets a `pool.on('error', ...)` listener that logs and keeps running, with a test that emits `error` on the pool (an idle client killed with 57P01 otherwise crashes the process).
- Dropping, truncating, deleting rows, retyping or renaming in a migration waits for the owner's `migration-approved` label: avoid it unless the spec asks for it.

## Database in factory builds

Factory builds run with a Postgres service: `DATABASE_URL` is set and the app's `postgres.migrate` command has run before you start. Run the database tests yourself and report their real result; never write that a scenario "has not run against a real database".
