import { describe, expect, it } from "vitest";
import { protectedChanges } from "./protected-paths.mjs";

describe("protectedChanges", () => {
  it("allows app code, new migrations and the change folder", () => {
    const status = ["M\tapps/web/src/lib/x.ts", "A\tsupabase/migrations/20261201000000_chores.sql", "M\topenspec/changes/c/tasks.md"].join("\n");
    expect(protectedChanges(status)).toEqual([]);
  });

  it("flags edits to docs, workflows and env files", () => {
    const status = ["M\tdocs/experiment/DECISIONS.md", "A\t.github/scripts/x.mjs", "A\tapps/web/.env.local"].join("\n");
    expect(protectedChanges(status)).toEqual(["docs/experiment/DECISIONS.md", ".github/scripts/x.mjs", "apps/web/.env.local"]);
  });

  it("flags changed, deleted or renamed migrations but not added ones", () => {
    const status = [
      "M\tsupabase/migrations/20261127090000_families_and_parents.sql",
      "D\tsupabase/migrations/20261127090001_x.sql",
      "R100\tsupabase/migrations/a.sql\tsupabase/migrations/b.sql",
      "A\tsupabase/migrations/20261201000000_new.sql",
    ].join("\n");
    expect(protectedChanges(status)).toEqual([
      "supabase/migrations/20261127090000_families_and_parents.sql",
      "supabase/migrations/20261127090001_x.sql",
      "supabase/migrations/a.sql",
    ]);
  });

  it("ignores blank lines", () => {
    expect(protectedChanges("\n\n")).toEqual([]);
  });
});
