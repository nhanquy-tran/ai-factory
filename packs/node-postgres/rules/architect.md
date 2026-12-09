## Node + plain Postgres (node-postgres stack pack)

- Check that each new table has an owner capability, the tenant column, RLS with policies that fail closed when no tenant is set, and that the app reaches it as a role that does not own it (or with `force row level security`).
- Check that the design keeps applied migrations unchanged, and calls out every destructive statement (it needs the owner's `migration-approved` label).
- Read `.factory/core/packs/node-postgres/platform-notes.md`; flag designs that rely on session-level settings with a connection pool.
