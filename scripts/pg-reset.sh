#!/usr/bin/env bash
# Gives the build's Postgres service back as it started: an empty `app` database and no roles but `app`, then
# the app's migrate command. The agents apply migrations while they work; a file they edit afterwards would
# otherwise never run as written (mycrm #271: a first draft of 0038 stayed applied and the gate failed).
#   bash pg-reset.sh    (needs PG_IMAGE set; does nothing without it)
set -euo pipefail
[ -n "${PG_IMAGE:-}" ] || exit 0
ADMIN="postgres://app:app@localhost:5432/postgres"
sql() {
  if command -v psql > /dev/null; then psql "$ADMIN" -v ON_ERROR_STOP=1 -qAt -c "$1"
  else docker exec -i "$(docker ps -q --filter "ancestor=$PG_IMAGE" | head -1)" psql -U app -d postgres -v ON_ERROR_STOP=1 -qAt -c "$1"; fi
}
sql "DROP DATABASE IF EXISTS app WITH (FORCE)"
# Roles the migrations created are cluster-wide: drop them so CREATE ROLE runs again as on a fresh service.
sql "DO \$\$ DECLARE r text; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname <> current_user AND rolname !~ '^pg_' LOOP
    EXECUTE format('DROP OWNED BY %I CASCADE', r);
    EXECUTE format('DROP ROLE %I', r);
  END LOOP; END \$\$"
sql "CREATE DATABASE app OWNER app"
if [ -n "${FC_PG_MIGRATE:-}" ]; then DATABASE_URL=postgres://app:app@localhost:5432/app bash -c "$FC_PG_MIGRATE"; fi
echo "Postgres reset to an empty database${FC_PG_MIGRATE:+ and migrated with: $FC_PG_MIGRATE}"
