import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { riskOf } from "./risk-tier.mjs";
import { specRules } from "./spec-lint.mjs";

let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const delta = (name) => `## MODIFIED Requirements\n\n### Requirement: ${name}\nThe system SHALL do it.\n\n#### Scenario: it works\n- **WHEN** it happens\n- **THEN** it works\n`;
const change = ({ touches, caps = [], tasks = "- [ ] 1.1 Add a test in apps/web/src/x.test.ts\n", design = "## Decisions\n- Keep it simple.\n" }) => {
  put("openspec/changes/c/proposal.md", `Depends on: none\nTouches: ${touches}\n\n## Why\nBecause.\n`);
  put("openspec/changes/c/tasks.md", tasks);
  put("openspec/changes/c/design.md", design);
  for (const cap of caps) put(`openspec/changes/c/specs/${cap}/spec.md`, delta("Something"));
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "risk-tier-"));
  for (const cap of ["limit-badge", "daily-limits", "usage-dashboard", "web-ui", "auth"]) {
    put(`openspec/specs/${cap}/spec.md`, `# ${cap}\n\n## Purpose\nX.\n\n## Requirements\n\n### Requirement: Something\nThe system SHALL.\n`);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("riskOf", () => {
  it("rates a small change to one existing capability as normal", () => {
    change({ touches: "limit-badge", caps: ["limit-badge"] });
    expect(riskOf({ root, change: "c" })).toEqual({ risky: false, reasons: [] });
  });

  it("rates a new capability as risky", () => {
    change({ touches: "weekly-digest", caps: ["weekly-digest"] });
    expect(riskOf({ root, change: "c" }).reasons).toContain("new capability weekly-digest");
  });

  it("rates three or more capabilities as risky", () => {
    change({ touches: "limit-badge, daily-limits, usage-dashboard", caps: ["limit-badge"] });
    const r = riskOf({ root, change: "c" });
    expect(r.risky).toBe(true);
    expect(r.reasons).toContain("touches 3 capabilities");
  });

  it("does not count hot files as capabilities", () => {
    change({ touches: "limit-badge, web-ui, packages/shared/src/index.ts", caps: ["limit-badge"] });
    expect(riskOf({ root, change: "c" }).risky).toBe(false);
  });

  it("rates a database migration as risky, from Touches or from the tasks", () => {
    change({ touches: "limit-badge, supabase/migrations", caps: ["limit-badge"] });
    expect(riskOf({ root, change: "c" }).reasons).toContain("database migration");
    change({ touches: "limit-badge", caps: ["limit-badge"], tasks: "- [ ] 1.1 Add a migration with a new column\n" });
    expect(riskOf({ root, change: "c" }).reasons).toContain("database migration");
  });

  it("rates a sensitive capability as risky", () => {
    change({ touches: "auth", caps: ["auth"] });
    expect(riskOf({ root, change: "c", sensitive: ["auth"] }).reasons).toContain("sensitive capability auth");
  });

  it("rates a new dependency as risky", () => {
    change({ touches: "limit-badge", caps: ["limit-badge"], design: "## Decisions\n- Add a new dependency on date-fns.\n" });
    expect(riskOf({ root, change: "c" }).reasons).toContain("new dependency");
  });

  it("ignores a design that says no new library is needed", () => {
    change({ touches: "limit-badge", caps: ["limit-badge"], design: "## Decisions\n- No new library, no CSS-in-JS. No ADR: no new library or service.\n" });
    expect(riskOf({ root, change: "c" }).risky).toBe(false);
  });

  it("rates owner labels and a new ADR as risky", () => {
    change({ touches: "limit-badge", caps: ["limit-badge"] });
    const r = riskOf({ root, change: "c", labels: ["full-mode", "privacy", "enhancement"], addsAdr: true });
    expect(r.reasons).toEqual(["label full-mode", "label privacy", "adds an ADR"]);
  });

  it("lets a greenfield app add a capability without making the change risky", () => {
    change({ touches: "weekly-digest", caps: ["weekly-digest"] });
    expect(riskOf({ root, change: "c", newCapabilityRisky: false })).toEqual({ risky: false, reasons: [] });
    process.env.FC_NEW_CAPABILITY_RISKY = "off";
    try {
      expect(riskOf({ root, change: "c" }).risky).toBe(false);
    } finally {
      delete process.env.FC_NEW_CAPABILITY_RISKY;
    }
    expect(riskOf({ root, change: "c" }).reasons).toEqual(["new capability weekly-digest"]);
  });

  it("keeps the other triggers when new capabilities are not risky", () => {
    change({ touches: "weekly-digest, limit-badge, daily-limits", caps: ["weekly-digest"] });
    expect(riskOf({ root, change: "c", newCapabilityRisky: false }).reasons).toEqual(["touches 3 capabilities"]);
    change({ touches: "auth, weekly-digest, supabase/migrations", caps: ["auth", "weekly-digest"] });
    expect(riskOf({ root, change: "c", sensitive: ["auth"], newCapabilityRisky: false }).reasons).toEqual(["database migration", "sensitive capability auth"]);
  });

  // mycrm, 10 Dec 2026: 98 of 110 archived changes replayed as high; 36 only because the design said there was no
  // migration, and sensitive capabilities named in Touches without a delta spec counted too.
  it("does not count a design that says there is no migration, or names an earlier one", () => {
    const design = [
      "## Data model",
      "None. No table, column, grant or migration; reads go through the existing RLS policies.",
      "The owner check is the one in migration 0044. Nothing is dropped or renamed, so this needs no `migration-approved`.",
      "Adding a stage timestamp would need a new table, which is out of scope; without a migration the list is computed at query time.",
    ].join("\n");
    change({ touches: "limit-badge, apps/web/src/Badge.tsx", caps: ["limit-badge"], design });
    expect(riskOf({ root, change: "c" })).toEqual({ risky: false, reasons: [] });
  });

  it("still counts a migration the design or tasks add, in any wording", () => {
    for (const text of [
      "- [x] 2.1 New migration (next free number): `facts.retired_by`, a check and a grant.",
      "One add-only migration (next free number on main when built) on `ai_egress_log`.",
      "The migration takes the next free number when built.",
      "- [ ] 1.1 Add supabase/migrations/NNNN_badges.sql with RLS.",
    ]) {
      change({ touches: "limit-badge", caps: ["limit-badge"], tasks: `${text}\n` });
      expect(riskOf({ root, change: "c" }).reasons, text).toEqual(["database migration"]);
    }
  });

  it("counts a sensitive capability only when the change has a delta spec for it", () => {
    change({ touches: "limit-badge, auth", caps: ["limit-badge"] });
    expect(riskOf({ root, change: "c", sensitive: ["auth"] }).risky).toBe(false);
    change({ touches: "limit-badge, auth", caps: ["limit-badge", "auth"] });
    expect(riskOf({ root, change: "c", sensitive: ["auth"] }).reasons).toEqual(["sensitive capability auth"]);
  });

  it("with migration_is_risky off, rates an additive migration normal and a destructive one high", () => {
    change({ touches: "limit-badge, supabase/migrations", caps: ["limit-badge"], design: "## Data model\n- New table `badges` (owner: limit-badge), forced RLS.\n" });
    expect(riskOf({ root, change: "c", migrationRisky: false })).toEqual({ risky: false, reasons: [] });
    change({ touches: "limit-badge, supabase/migrations", caps: ["limit-badge"], design: "## Data model\nThe migration widens the status check: it contains `drop constraint`, so it waits for `migration-approved`.\n" });
    expect(riskOf({ root, change: "c", migrationRisky: false }).reasons).toEqual(["destructive migration"]);
    process.env.FC_MIGRATION_RISKY = "off";
    try {
      expect(riskOf({ root, change: "c" }).reasons).toEqual(["destructive migration"]);
    } finally {
      delete process.env.FC_MIGRATION_RISKY;
    }
  });

  it("rates a sensitive-data capability high only when its requirements change together with a migration", () => {
    const opts = { sensitive: ["auth"], sensitiveData: ["daily-limits"], migrationRisky: false };
    change({ touches: "daily-limits", caps: ["daily-limits"] });
    expect(riskOf({ root, change: "c", ...opts }).risky).toBe(false);
    change({ touches: "daily-limits, supabase/migrations", caps: ["daily-limits"] });
    expect(riskOf({ root, change: "c", ...opts }).reasons).toEqual(["sensitive data in daily-limits with a migration"]);
    process.env.FC_SENSITIVE_DATA = "daily-limits";
    process.env.FC_MIGRATION_RISKY = "off";
    try {
      expect(riskOf({ root, change: "c" }).reasons).toEqual(["sensitive data in daily-limits with a migration"]);
    } finally {
      delete process.env.FC_SENSITIVE_DATA;
      delete process.env.FC_MIGRATION_RISKY;
    }
    rmSync(join(root, "openspec/changes/c"), { recursive: true });
    change({ touches: "auth", caps: ["auth"] });
    expect(riskOf({ root, change: "c", ...opts }).reasons).toEqual(["sensitive capability auth"]);
  });

  it("does not count Gradle modules in Touches as capabilities when the pack names them", () => {
    change({ touches: "limit-badge, app, core", caps: ["limit-badge"] });
    expect(riskOf({ root, change: "c" }).reasons).toEqual(["touches 3 capabilities"]);
    const rules = specRules({ packs: ["android-compose"], app: {} });
    expect(riskOf({ root, change: "c", rules }).risky).toBe(false);
  });
});
