# Stack pack: Next.js + Supabase (+ Vercel)

- `gate.sh`: fast build gate (wiring check: stylesheet imported, every form submits, every page linked).
- `ci.sh`: PR checks (migration versions unique and newer than main, applied migrations unchanged, destructive SQL needs `migration-approved`).
- `platform-notes.md`: Supabase, Postgres, GitHub and OpenSpec facts that caused defects before.
- `rules/<role>.md`: optional rules appended to a role prompt for apps on this stack.

Config: `paths.migrations` (default `supabase/migrations`); `FC_WEB_ROOT` for the wiring check (default `apps/web/src`).
