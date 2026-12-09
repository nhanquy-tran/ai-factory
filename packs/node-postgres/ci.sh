#!/usr/bin/env bash
# Pack CI for Node + plain Postgres apps, run on every PR by the reusable checks workflow.
set -euo pipefail
bash "$(dirname "$0")/check-migrations.sh"
