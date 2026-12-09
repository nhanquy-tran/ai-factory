import { describe, expect, it } from "vitest";
import { destructiveStatements } from "./destructive-sql.mjs";

describe("destructiveStatements", () => {
  it("flags statements that lose data or break the running app", () => {
    const sql = [
      "drop table public.pair_attempts;",
      "alter table devices drop column os;",
      "ALTER TABLE devices DROP COLUMN IF EXISTS os;",
      "truncate usage_minutes;",
      "delete from usage_minutes where minute_utc < now();",
      "alter table devices alter column browser type text;",
      "alter table devices alter column browser set data type text;",
      "alter table devices rename column os to platform;",
      "alter table devices rename to browsers;",
      "drop schema legacy cascade;",
    ].join("\n");
    expect(destructiveStatements(sql)).toHaveLength(10);
  });

  it("ignores recreatable objects, cascades, comments and strings", () => {
    const sql = [
      "drop policy if exists p on children;",
      "drop function if exists bump();",
      "alter table devices drop constraint if exists devices_browser_check;",
      "drop index if exists i; drop trigger if exists t on x; drop view if exists v;",
      "create table x (id uuid references children on delete cascade);",
      "-- delete from usage_minutes is done by the purge job",
      "comment on table x is 'we never drop table here';",
      "create function purge() returns void language sql as $$ delete from usage_minutes where minute_utc < now() $$;",
      "create function f() returns trigger language plpgsql as $body$ begin delete from t; return null; end $body$;",
    ].join("\n");
    expect(destructiveStatements(sql)).toEqual([]);
  });

  it("scans DO blocks, which run when the migration applies, including dynamic SQL", () => {
    expect(destructiveStatements("do $$ begin drop table x; end $$;")).toHaveLength(1);
    expect(destructiveStatements("DO $body$ begin execute 'truncate usage_minutes'; end $body$;")).toHaveLength(1);
    expect(destructiveStatements("do $$ begin raise notice 'ok'; end $$;")).toEqual([]);
  });

  it("skips privilege and trigger statements that name truncate or delete, keeping real ones (mycrm 0007_audit_log)", () => {
    const sql = [
      "revoke update, delete, truncate on audit_events from public, mycrm_app;",
      "grant select, insert, delete, truncate on t to app;",
      "create trigger audit_events_no_truncate before truncate on audit_events for each statement execute function audit_events_refuse_change();",
      "create or replace trigger no_delete before update or delete on audit_events for each row execute function audit_events_refuse_change();",
      "create policy p on t for delete using (true);",
    ].join("\n");
    expect(destructiveStatements(sql)).toEqual([]);
    expect(destructiveStatements("do $$ begin revoke truncate on t from app; end $$;")).toEqual([]);
    expect(destructiveStatements("truncate table audit_events;")).toHaveLength(1);
    expect(destructiveStatements("TRUNCATE ONLY a, b CASCADE;")).toHaveLength(1);
    expect(destructiveStatements("with old as (select id from t) delete from t using old where t.id = old.id;")).toHaveLength(1);
  });

  it("returns the matched statement text", () => {
    expect(destructiveStatements("select 1;\nDELETE FROM t where a = 1;")).toEqual(["DELETE FROM t where a = 1"]);
  });
});
