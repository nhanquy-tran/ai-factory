# Stack pack: Node + plain Postgres

For TypeScript apps that talk to their own Postgres (node-postgres `pg`, or `postgres`) with plain numbered SQL migrations, for example a Hono API, a worker and a React front end in npm workspaces. First used by mycrm.

- `ci.sh`: PR checks (`check-migrations.sh`):
  - applied migrations never change;
  - files are named `NNNN_snake_case.sql`, no number is used twice, and new files are numbered above the latest on main;
  - destructive SQL (drop, truncate, delete, retype, rename) needs the owner's PR label `migration-approved`. This reuses `nextjs-supabase/destructive-sql.mjs`.
- `gate.sh`: fast build gate (`rls-check.mjs`). Every `CREATE TABLE` must have the tenant column, plus `ENABLE ROW LEVEL SECURITY` and at least one `CREATE POLICY` for that table, all in the same migration file. Temporary tables and partitions are skipped. Waivers go in a comment right before the table, and need a reason:
  - `-- factory: no-tenant <reason>`: no tenant column, for example the tenants table itself. RLS and a policy are still required.
  - `-- factory: no-rls <reason>`: no tenant column, RLS or policy, for example a global lookup table.
- `platform-notes.md`: Postgres and node-postgres facts every agent reads.
- `rules/<role>.md`: rules appended to the role prompts for apps on this stack.

## Config

```yaml
packs: [node-postgres]
paths:
  migrations: packages/db/migrations   # required: the Supabase default does not fit (doctor fails on it)
postgres:
  tenant_column: workspace_id          # default; "" keeps the RLS and policy checks but skips the column
```

`ai-factory init` picks this pack when there is no `supabase/` folder and the app has `packages/db/migrations`, `db/migrations`, `migrations/`, or a `pg` or `postgres` dependency.

## CI: a Postgres service container

The factory's gates run the app's `commands.check`. If the app's tests need a real Postgres (rather than PGlite), give the app's `ci.yml` check job a service container, and give the factory's build the same database through the app's setup action:

```yaml
services:
  postgres:
    image: pgvector/pgvector:pg17        # or postgres:17 without pgvector
    env: { POSTGRES_USER: app, POSTGRES_PASSWORD: app, POSTGRES_DB: app }
    ports: ["5432:5432"]
    options: >-
      --health-cmd "pg_isready -U app" --health-interval 5s --health-timeout 5s --health-retries 10
env:
  DATABASE_URL: postgres://app:app@localhost:5432/app
```

The reusable build workflow has no service container. Either keep the build's tests on PGlite (fast, no service), or start Postgres in `.github/actions/setup/action.yml` with `docker run -d -p 5432:5432 ... pgvector/pgvector:pg17` and wait for `pg_isready`.
