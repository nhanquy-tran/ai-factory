import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultSpecRules, lintChange, MAX_NAMES, MAX_PAGES, sizeOf, specRules, WARN_NAMES } from "./spec-lint.mjs";

let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const scenario = (title) => `#### Scenario: ${title}\n- **GIVEN** a parent\n- **WHEN** it happens\n- **THEN** it works\n`;
const requirement = (name, scenarios = 1) =>
  `### Requirement: ${name}\nThe system SHALL do it.\n\n${Array.from({ length: scenarios }, (_, i) => scenario(`${name} ${i + 1}`)).join("\n")}\n`;
const proposal = (touches, depends = "none") => `Depends on: ${depends}\nTouches: ${touches}\n\n## Why\nBecause.\n`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "spec-lint-"));
  put("openspec/specs/daily-limits/spec.md", `# daily-limits Specification\n\n## Purpose\nLimits.\n\n## Requirements\n\n${requirement("Limits are stored per child")}`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("lintChange", () => {
  it("passes a change that modifies an existing requirement and lists its capability", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    const r = lintChange({ root, change: "a" });
    expect(r.problems).toEqual([]);
    expect(r.scenarios).toBe(1);
  });

  it("flags a missing Depends on or Touches line", () => {
    put("openspec/changes/a/proposal.md", "## Why\nBecause.\n");
    put("openspec/changes/a/specs/daily-limits/spec.md", `## ADDED Requirements\n\n${requirement("New thing")}`);
    const r = lintChange({ root, change: "a" });
    expect(r.problems).toContain("proposal.md has no `Depends on:` line");
    expect(r.problems).toContain("proposal.md has no `Touches:` line");
  });

  it("flags requirement text over 500 characters, which openspec --strict rejects in the main spec", () => {
    const long = "The system SHALL " + "do it carefully ".repeat(32) + ".";
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements

### Requirement: Limits are stored per child
${long}

${scenario("x")}`);
    expect(lintChange({ root, change: "a" }).problems).toContain(
      `daily-limits: "Limits are stored per child" text is ${long.length} characters; keep it at 500 or less (move detail into scenarios or split it)`,
    );
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements

${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
  });

  it("flags ADDED for a requirement that already exists", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## ADDED Requirements\n\n${requirement("limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toContain(
      'daily-limits: "limits are stored per child" already exists; use MODIFIED',
    );
  });

  it("flags MODIFIED or REMOVED for a requirement that does not exist", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Ghost")}\n## REMOVED Requirements\n\n### Requirement: Phantom\n`);
    const { problems } = lintChange({ root, change: "a" });
    expect(problems).toContain('daily-limits: MODIFIED "Ghost" does not exist in openspec/specs');
    expect(problems).toContain('daily-limits: REMOVED "Phantom" does not exist in openspec/specs');
  });

  it("requires a Purpose for a new capability", () => {
    put("openspec/changes/a/proposal.md", proposal("weekly-report"));
    put("openspec/changes/a/specs/weekly-report/spec.md", `## ADDED Requirements\n\n${requirement("Send it")}`);
    expect(lintChange({ root, change: "a" }).problems).toContain("weekly-report: new capability needs a `## Purpose` section");
    put("openspec/changes/a/specs/weekly-report/spec.md", `## Purpose\nWeekly mail.\n\n## ADDED Requirements\n\n${requirement("Send it")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
  });

  it("requires every delta capability in Touches and every Touches capability to exist", () => {
    put("openspec/changes/a/proposal.md", proposal("web-ui, packages/shared/src/index.ts"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    const { problems } = lintChange({ root, change: "a" });
    expect(problems).toContain("Touches does not list daily-limits");
    expect(problems).toContain('Touches names "web-ui", which is not a capability in openspec/specs or this change');
  });

  it("caps scenarios at 12 in light mode and 30 in full mode", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child", 13)}`);
    expect(lintChange({ root, change: "a", light: true }).problems).toContain("13 scenarios; the light-mode limit is 12 (split the issue)");
    expect(lintChange({ root, change: "a", light: false }).problems).toEqual([]);
    process.env.FC_SPEC_RULES = JSON.stringify({ light_scenarios: 40 });
    try {
      expect(lintChange({ root, change: "a", light: true }).problems).toEqual([]);
    } finally {
      delete process.env.FC_SPEC_RULES;
    }
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child", 12)}`);
    expect(lintChange({ root, change: "a", light: true }).problems).toEqual([]);
  });

  it("fails a change that names more than 12 functions, actions or types, and warns above 8", () => {
    const names = (n) => Array.from({ length: n }, (_, i) => `- \`saveAction${i}(formData)\``).join("\n");
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n## What changes\n${names(13)}\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toContain("too large for one build: 13 named functions, actions or types (limit 12); split the issue");
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n## What changes\n${names(9)}\n`);
    const r = lintChange({ root, change: "a" });
    expect(r.problems).toEqual([]);
    expect(r.warnings).toContain("9 named functions, actions or types; above 8 builds often need the debugger");
  });

  it("does not count data ids, error codes or field names as code to build", () => {
    const ids = Array.from({ length: 30 }, (_, i) => `\`strength_${i}\`, \`invalid\`, \`map_failed${i}\``).join(", ");
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n${ids}\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
  });

  it("fails a change with more than 2 pages", () => {
    const pages = ["dashboard", "progress", "settings"].map((p) => `- \`apps/web/src/app/(app)/${p}/page.tsx\``).join("\n");
    const wiring = "## Wiring\nForms: None.\nNavigation: nav items.\n";
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n${pages}\n`);
    put("openspec/changes/a/design.md", wiring);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual(["too large for one build: 3 pages (limit 2); split the issue"]);
  });

  it("finds UI under the app's own web root (FC_WEB_ROOT)", () => {
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n- \`src/app/settings/\` gets a section\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
    process.env.FC_WEB_ROOT = "src/";
    try {
      expect(lintChange({ root, change: "a" }).problems).toEqual(["design.md lacks `## Wiring` (Forms: Navigation:)"]);
    } finally {
      delete process.env.FC_WEB_ROOT;
    }
  });

  it("requires a Wiring section with Forms and Navigation for a change with UI", () => {
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits")}\n- \`apps/web/src/components/limit-form.tsx\`\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    expect(lintChange({ root, change: "a" }).problems).toEqual(["design.md lacks `## Wiring` (Forms: Navigation:)"]);
    put("openspec/changes/a/design.md", "## Wiring\n- **Forms**: the limit form posts to `saveLimit`; success shows the saved value.\n\n## Other\nNavigation: not here.\n");
    expect(lintChange({ root, change: "a" }).problems).toEqual(["design.md `## Wiring` has no `Navigation:` line"]);
    put("openspec/changes/a/design.md", "## Wiring\nForms: None.\nNavigation: reached from the dashboard link.\n");
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
  });

  it("requires an Access section with all five lines for a change that stores data", () => {
    put("openspec/changes/a/proposal.md", `${proposal("daily-limits, supabase/migrations")}\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    put("openspec/changes/a/design.md", "## Access\nRead: the owner (RLS).\nWrite: the owner.\nFilter: user_id = auth.uid().\n");
    expect(lintChange({ root, change: "a" }).problems).toEqual([
      "design.md `## Access` has no `Volume:` line",
      "design.md `## Access` has no `Access columns:` line",
    ]);
    put("openspec/changes/a/design.md", "## Access\nRead: the owner (RLS).\nWrite: the owner.\nFilter: user_id = auth.uid().\nVolume: at most 50 rows.\nAccess columns: None.\n");
    expect(lintChange({ root, change: "a" }).problems).toEqual([]);
  });

  it("warns when another open change modifies the same requirement", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    put("openspec/changes/b/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    put("openspec/changes/archive/old/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    const r = lintChange({ root, change: "a" });
    expect(r.problems).toEqual([]);
    expect(r.warnings).toEqual(['daily-limits: "Limits are stored per child" is also changed by open change b; state the order in Depends on']);
  });

  it("requires the design template sections for a risky change, also in light mode", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    put("openspec/changes/a/design.md", "## Data model\nNone.\n\n## Failure modes\n- Store down: fail closed.\n");
    expect(lintChange({ root, change: "a", light: true }).problems).toEqual([]);
    expect(lintChange({ root, change: "a", light: true, risky: true }).problems).toEqual([
      "design.md lacks `## Contracts` (required for risky changes)",
      "design.md lacks `## Alternatives` (required for risky changes)",
      "design.md lacks `## ADR impact` (required for risky changes)",
    ]);
  });

  it("accepts a risky change whose design has every template section", () => {
    put("openspec/changes/a/proposal.md", proposal("daily-limits"));
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
    put("openspec/changes/a/design.md", ["Data model", "Contracts", "Failure modes", "Alternatives", "ADR impact"].map((h) => `## ${h}\nNone.\n`).join("\n"));
    expect(lintChange({ root, change: "a", risky: true }).problems).toEqual([]);
  });
});

describe("spec rules per pack and app", () => {
  const android = () => specRules({ packs: ["android-compose"], app: {} });
  const names = (n) => Array.from({ length: n }, (_, i) => `- \`TodayCard${i}\``).join("\n");
  const shell = (touches, extra = "") => {
    put("openspec/changes/a/proposal.md", `${proposal(touches)}\n${extra}\n`);
    put("openspec/changes/a/specs/daily-limits/spec.md", `## MODIFIED Requirements\n\n${requirement("Limits are stored per child")}`);
  };

  it("defaults to today's npm rules when no pack has a rules file and the app sets none", () => {
    const rules = specRules({ packs: ["nextjs-supabase", "extension-wxt"], app: {} });
    expect(rules).toEqual(defaultSpecRules());
    expect([rules.max_names, rules.warn_names, rules.max_pages]).toEqual([MAX_NAMES, WARN_NAMES, MAX_PAGES]);
    expect(rules.module_pattern).toBe("");
    expect(specRules()).toEqual(defaultSpecRules());
  });

  it("applies the android-compose pack: larger name limit, Compose screens as pages", () => {
    const rules = android();
    expect([rules.max_names, rules.warn_names, rules.max_pages]).toEqual([64, 48, 2]);
    shell("daily-limits", names(40));
    expect(lintChange({ root, change: "a" }).problems).toContain("too large for one build: 40 named functions, actions or types (limit 12); split the issue");
    expect(lintChange({ root, change: "a", rules }).problems).toEqual([]);
    shell("daily-limits", names(65));
    expect(lintChange({ root, change: "a", rules }).problems).toEqual(["too large for one build: 65 named functions, actions or types (limit 64); split the issue"]);
    expect(sizeOf("`TodayScreen`, `BodyScreen` and `TodayScreen.kt`; `BodyScreenTest`", rules).pages).toBe(2);
  });

  it("requires Wiring for Compose UI and Access for Room data, without the web's line labels", () => {
    const rules = android();
    shell("daily-limits, feature/today", "- `TodayScreen` gets a `@Composable` card; the DAO is a Room `@Dao`.");
    expect(lintChange({ root, change: "a", rules }).problems).toEqual(["design.md lacks `## Wiring`", "design.md lacks `## Access`"]);
    put("openspec/changes/a/design.md", "## Wiring\n\n| Module | Add or change |\n|---|---|\n| `:feature:today` | card |\n\n## Access\n- Reads the day's rows from Room.\n");
    expect(lintChange({ root, change: "a", rules }).problems).toEqual([]);
  });

  it("accepts Gradle modules in Touches only when the module pattern names them", () => {
    shell("daily-limits, app, core");
    expect(lintChange({ root, change: "a" }).problems).toEqual([
      'Touches names "app", which is not a capability in openspec/specs or this change',
      'Touches names "core", which is not a capability in openspec/specs or this change',
    ]);
    expect(lintChange({ root, change: "a", rules: android() }).problems).toEqual([]);
    shell("app, core");
    expect(lintChange({ root, change: "a", rules: android() }).problems).toEqual(["Touches does not list daily-limits"]);
  });

  it("lets the app's spec settings win over the pack, also through FC_SPEC_RULES", () => {
    expect(specRules({ packs: ["android-compose"], app: { max_names: 80, page_pattern: "" } })).toMatchObject({ max_names: 80, warn_names: 48, page_pattern: "" });
    process.env.FC_PACKS = "android-compose";
    process.env.FC_SPEC_RULES = JSON.stringify({ warn_names: 30 });
    try {
      expect(specRules()).toMatchObject({ max_names: 64, warn_names: 30 });
      shell("daily-limits", names(31));
      expect(lintChange({ root, change: "a" }).warnings).toEqual(["31 named functions, actions or types; above 30 builds often need the debugger"]);
    } finally {
      delete process.env.FC_PACKS;
      delete process.env.FC_SPEC_RULES;
    }
  });

  it("turns a rule off with an empty pattern", () => {
    const rules = { ...defaultSpecRules(), page_pattern: "", ui_pattern: "" };
    const pages = ["a", "b", "c"].map((p) => `- \`apps/web/src/app/${p}/page.tsx\``).join("\n");
    shell("daily-limits", pages);
    expect(lintChange({ root, change: "a", rules }).problems).toEqual([]);
  });

  it("refuses a pack or app rule with a bad regex or value", () => {
    put("core/packs/broken/spec-rules.json", JSON.stringify({ ui_pattern: "(" }));
    expect(() => specRules({ packs: ["broken"], app: {}, core: join(root, "core") })).toThrow("packs/broken/spec-rules.json.ui_pattern is not a valid regular expression");
    expect(() => specRules({ packs: [], app: { max_names: "many" } })).toThrow("spec.max_names must be a whole number, 0 or more");
  });
});
