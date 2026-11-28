#!/usr/bin/env bash
# Pack CI for Next.js + Supabase apps, run on every PR by the reusable checks workflow: migration versions
# unique and newer than main, applied migrations unchanged, destructive SQL only with `migration-approved`.
set -euo pipefail
bash "$(dirname "$0")/check-migrations.sh"
