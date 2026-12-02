import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideScope, expandScope, gradleModuleOf, scopeSettings } from "./gates-scope.mjs";

// PulsePath, 1 Dec 2026: every story ran the full Gradle suite 4-6 times (5-14 min each) on the laptop.
let root;
const put = (p, t = "") => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const ANDROID = () => scopeSettings(["android-compose"]);
// The settings an app had before scope was on by default: shared app/core, risk runs in full, one module.
const STRICT = () => ({ ...ANDROID(), full_paths: `^(app|core)/|${ANDROID().full_paths}`, max_modules: 1, full_on_risk: true });
const NORMAL = { risky: false, reasons: [] };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "scope-"));
  for (const m of ["app", "core/ui", "feature/today", "feature/body"]) put(`${m}/build.gradle.kts`);
  put("build.gradle.kts");
  put("settings.gradle.kts");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("gradleModuleOf", () => {
  it("finds the nearest module, the root project, or none", () => {
    expect(gradleModuleOf(root, "feature/today/src/main/kotlin/Today.kt")).toBe(":feature:today");
    expect(gradleModuleOf(root, "core/ui/src/test/kotlin/UiTest.kt")).toBe(":core:ui");
    expect(gradleModuleOf(root, "gradle.properties")).toBe("");
  });
});

describe("decideScope with the android-compose defaults", () => {
  const decide = (changed, risk = NORMAL, scope = ANDROID()) => decideScope({ root, changed, risk, scope });

  it("scopes a normal-risk change in one feature module, ignoring specs and docs", () => {
    expect(decide(["feature/today/src/main/kotlin/Today.kt", "feature/today/src/test/kotlin/TodayTest.kt", "openspec/changes/archive/x/proposal.md", "docs/feature-map.md"])).toEqual({ scoped: true, modules: [":feature:today"], reason: "risk normal" });
  });

  it("is on by default and scopes risk-high changes and app or core modules too (CI runs the full suite)", () => {
    const risky = { risky: true, reasons: ["new capability today"] };
    expect(decide(["feature/today/src/main/kotlin/Today.kt"], risky)).toEqual({ scoped: true, modules: [":feature:today"], reason: "risk high, scoped by the pack" });
    expect(decide(["app/src/main/kotlin/Shell.kt", "core/ui/src/main/kotlin/Card.kt", "feature/today/src/main/A.kt"]).modules).toEqual([":app", ":core:ui", ":feature:today"]);
  });

  it("runs in full for build files, more modules than max_modules, root files, or with scope off", () => {
    expect(decide(["feature/today/build.gradle.kts"]).reason).toBe("touches feature/today/build.gradle.kts");
    expect(decide(["gradle/libs.versions.toml"]).reason).toBe("touches gradle/libs.versions.toml");
    expect(decide(["app/src/A.kt", "core/ui/src/B.kt", "feature/today/src/C.kt", "feature/body/src/D.kt"]).reason).toMatch(/^changes 4 modules/);
    expect(decide(["README.md"]).reason).toBe("changes README.md outside a module");
    expect(decide(["feature/today/src/main/A.kt"], NORMAL, { ...ANDROID(), enabled: false }).reason).toBe("scope off");
  });

  it("keeps the strict behaviour for an app that asks for it", () => {
    expect(decide(["feature/today/src/main/kotlin/Today.kt"], { risky: true, reasons: ["database migration"] }, STRICT()).reason).toBe("risk high (database migration)");
    expect(decide(["app/src/main/kotlin/Shell.kt"], NORMAL, STRICT()).reason).toBe("touches app/src/main/kotlin/Shell.kt");
    expect(decide(["feature/today/src/main/A.kt", "feature/body/src/main/B.kt"], NORMAL, STRICT()).reason).toBe("changes 2 modules (:feature:today, :feature:body)");
  });

  it("scopes a specs-only change to no module", () => {
    expect(decide(["openspec/changes/x/proposal.md"])).toEqual({ scoped: true, modules: [], reason: "risk normal" });
  });
});

describe("expandScope and scopeSettings", () => {
  it("expands module tasks and keeps root tasks", () => {
    expect(expandScope("./gradlew {modules:testDebugUnitTest} {modules:lintDebug} traceCheck", [":feature:today"])).toBe("./gradlew :feature:today:testDebugUnitTest :feature:today:lintDebug traceCheck");
    expect(expandScope("./gradlew {modules:assembleDebug} traceCheck", [])).toBe("./gradlew traceCheck");
  });

  it("lets the app override the pack's defaults key by key", () => {
    const s = scopeSettings(["android-compose"], { enabled: true, check: "./gradlew {modules:testDebugUnitTest} traceCheck featureMapCheck" });
    expect(s).toMatchObject({ enabled: true, max_modules: 3, full_on_risk: false, build: "./gradlew {modules:assembleDebug}", check: "./gradlew {modules:testDebugUnitTest} traceCheck featureMapCheck" });
  });
});
