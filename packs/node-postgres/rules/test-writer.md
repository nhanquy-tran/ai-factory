## Node + plain Postgres (node-postgres stack pack)

- Read `.factory/core/packs/node-postgres/platform-notes.md` first.
- For every new table, write an isolation test as the app's database role (not the owner or a superuser, which bypass RLS). Workspace A must not see, update or delete workspace B's rows, and inserting with B's tenant id while acting as A must fail. Also check that with no tenant set, nothing is visible.
- Assert database errors by SQLSTATE (`23505` unique, `23503` foreign key, `23514` check, `42501` RLS or privilege), not by message text.
- `count(*)` and `bigint` values come back from `pg` as strings: compare with strings or cast in the query.

## Database in factory builds

`DATABASE_URL` points at a real Postgres in factory builds. Database scenarios get real tests against it, not mocks.
