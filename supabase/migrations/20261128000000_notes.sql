create table if not exists public.notes (id bigint primary key);
alter table public.notes enable row level security;
