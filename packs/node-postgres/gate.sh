#!/usr/bin/env bash
# Pack gate for Node + plain Postgres apps, run by the build after the app's check command:
# every table has the tenant column, row level security and a policy in the migration that creates it.
set -euo pipefail
MIG="${FC_MIGRATIONS:-packages/db/migrations}"
[ -d "$MIG" ] || { echo "node-postgres: no $MIG yet"; exit 0; }
node "$(dirname "$0")/rls-check.mjs" "$MIG"
