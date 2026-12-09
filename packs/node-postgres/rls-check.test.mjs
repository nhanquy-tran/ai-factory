import { describe, expect, it } from "vitest";
import { rlsFindings } from "./rls-check.mjs";

const good = `
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id),
  name text not null
);
alter table public.contacts enable row level security;
create policy contacts_workspace on public.contacts
  using (workspace_id = current_setting('app.workspace_id')::uuid);
`;

describe("rlsFindings", () => {
  it("passes a table with the tenant column, RLS and a policy", () => {
    expect(rlsFindings(good)).toEqual([]);
  });

  it("reports each missing piece", () => {
    const sql = "create table deals (id uuid primary key, title text);";
    expect(rlsFindings(sql)).toEqual([
      expect.stringContaining("deals: no workspace_id column"),
      "deals: row level security is not enabled in this file",
      "deals: no policy in this file",
    ]);
  });

  it("matches names across schema, quotes and case", () => {
    const sql = `CREATE TABLE IF NOT EXISTS "Notes" ("workspace_id" uuid not null, body text);
      ALTER TABLE ONLY public."Notes" ENABLE ROW LEVEL SECURITY;
      CREATE POLICY p ON "Notes" USING (true);`;
    expect(rlsFindings(sql)).toEqual([]);
  });

  it("needs the policy for the same table, not another one", () => {
    const sql = `${good}
      create table tasks (workspace_id uuid not null);
      alter table tasks enable row level security;`;
    expect(rlsFindings(sql)).toEqual(["tasks: no policy in this file"]);
  });

  it("honours the waivers written right before the table", () => {
    const sql = `
      -- factory: no-tenant the tenants table itself
      create table workspaces (id uuid primary key);
      alter table workspaces enable row level security;
      create policy w on workspaces using (true);
      -- factory: no-rls global country list
      create table countries (code text primary key);`;
    expect(rlsFindings(sql)).toEqual([]);
  });

  it("does not apply a waiver without a reason or one for an earlier table", () => {
    const sql = `
      -- factory: no-rls global list
      create table a (code text primary key);
      create table b (code text primary key);
      -- factory: no-rls
      create table c (code text primary key);`;
    const found = rlsFindings(sql);
    expect(found.some((f) => f.startsWith("a:"))).toBe(false);
    expect(found.some((f) => f.startsWith("b:"))).toBe(true);
    expect(found.some((f) => f.startsWith("c:"))).toBe(true);
  });

  it("skips temporary tables, partitions, comments, strings and function bodies", () => {
    const sql = `
      create temp table scratch (x int);
      create table events_2026 partition of events for values from ('2026-01-01') to ('2027-01-01');
      -- create table ignored (x int);
      comment on column x.y is 'create table nope (x int)';
      create function f() returns void language plpgsql as $$ begin create table inner_t (x int); end $$;`;
    expect(rlsFindings(sql)).toEqual([]);
  });

  it("checks unlogged tables and does not count a column named like the tenant column", () => {
    const sql = `create unlogged table cache (workspace_id_old uuid);
      alter table cache enable row level security; create policy p on cache using (true);`;
    expect(rlsFindings(sql)).toEqual([expect.stringContaining("cache: no workspace_id column")]);
  });

  it("uses the configured tenant column, or skips that check when it is empty", () => {
    const sql = `create table t (org_id uuid); alter table t enable row level security; create policy p on t using (true);`;
    expect(rlsFindings(sql, { tenantColumn: "org_id" })).toEqual([]);
    expect(rlsFindings("create table t (x int); alter table t enable row level security; create policy p on t using (true);", { tenantColumn: "" })).toEqual([]);
  });
});
