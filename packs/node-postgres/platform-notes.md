# Platform notes: Node + plain Postgres

Facts that make multi-tenant Postgres apps leak data or break. Every agent reads this before writing a spec, test or code. Add a line whenever a platform behaviour surprises a gate.

## Row level security

- **The table owner and superusers bypass RLS.** The app must connect as a role that does not own the tables (for example `app_user`, granted only what it needs), or every table needs `alter table ... force row level security` as well. Otherwise the policies pass review and do nothing.
- **Tests must prove isolation as the app role**: insert rows for two workspaces as the owner, then `set role app_user` (or connect as it) and check that each workspace sees only its own rows, and that inserting or updating with another workspace's id fails.
- **Set the tenant per transaction, never per session**: `select set_config('app.workspace_id', $1, true)` (the `true` means local to the transaction) inside `BEGIN ... COMMIT`. A session-level `set` leaks to the next request that gets the same pooled connection.
- **Unset must mean "nothing visible"**: write policies as `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`. `current_setting(..., true)` returns NULL or `''` when unset; casting `''` to uuid throws, and a policy that throws is an outage, not a denial.
- A policy without `with check` reuses `using` for inserts and updates; say both explicitly when they differ.
- Views run with the view owner's rights unless created `with (security_invoker = true)` (Postgres 15+). Functions are `security invoker` by default; `security definer` ones need `set search_path = ''` and `revoke execute ... from public`.

## Migrations

- Numbered files (`0007_add_contacts.sql`); the next number is the highest on main plus one. Two open PRs can pick the same number: CI fails the later one, which then renames its file. Never renumber or edit a merged file.
- `create extension vector` (pgvector) and `pgcrypto` need a privileged role on most hosts: keep them in an early migration run by the owner role.
- Adding a `not null` column to a table with rows needs a default or a backfill in the same migration.

## node-postgres (`pg`)

- `bigint` (`int8`, including `count(*)`) and `numeric` come back as **strings**. Cast in SQL (`count(*)::int`) or parse on purpose; never compare them with numbers unconverted.
- `timestamptz` comes back as a JS `Date`, and `date` as a `Date` at local midnight: return `date` columns as text (`to_char` or `::text`) when the day matters.
- Always use parameters (`$1`), never string-built SQL. Identifiers that must vary go through an allowlist.
- A `Pool` client from `pool.connect()` must be released in `finally`, including after a failed `ROLLBACK`.
- Every `Pool` needs `pool.on('error', ...)` (log it, keep running). An idle client the server terminates (`57P01`, e.g. a restart or failover) emits `error` on the pool, and with no listener Node crashes the process. Test it by emitting `error` on the pool.
- pgvector: pass vectors as the text form `'[0.1,0.2,...]'` (or use the `pgvector` package's `toSql`); `<=>` is cosine distance, so similarity is `1 - distance`. HNSW indexes need `create index ... using hnsw (embedding vector_cosine_ops)`.
