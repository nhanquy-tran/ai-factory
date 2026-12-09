## Node + plain Postgres (node-postgres stack pack)

- For each new table, the design names the tenant column, the RLS policies (read, insert, update, delete) and the role the app connects as. A table that is not tenant data says so and why; the developer then adds the waiver comment.
- Add a scenario for cross-tenant isolation (another workspace can neither see nor change the rows) and one for "no tenant set sees nothing".
- New migrations are numbered `NNNN_snake_case.sql`; the design never edits a migration that is on main.
