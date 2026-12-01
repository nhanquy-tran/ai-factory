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
const ANDROID = () => ({ ...scopeSettings(["android-compose"]), enabled: true });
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

  it("runs in full for risk-high, shared paths, build files, several modules, or with scope off", () => {
    expect(decide(["feature/today/src/main/kotlin/Today.kt"], { risky: true, reasons: ["database migration"] }).reason).toBe("risk high (database migration)");
    expect(decide(["app/src/main/kotlin/Shell.kt"]).reason).toBe("touches app/src/main/kotlin/Shell.kt");
    expect(decide(["core/ui/src/main/kotlin/Card.kt"]).reason).toBe("touches core/ui/src/main/kotlin/Card.kt");
    expect(decide(["feature/today/build.gradle.kts"]).reason).toBe("touches feature/today/build.gradle.kts");
    expect(decide(["gradle/libs.versions.toml"]).reason).toBe("touches gradle/libs.versions.toml");
    expect(decide(["feature/today/src/main/A.kt", "feature/body/src/main/B.kt"]).reason).toBe("changes 2 modules (:feature:today, :feature:body)");
    expect(decide(["README.md"]).reason).toBe("changes README.md outside a module");
    expect(decide(["feature/today/src/main/A.kt"], NORMAL, scopeSettings(["android-compose"])).reason).toBe("scope off");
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
    expect(s).toMatchObject({ enabled: true, max_modules: 1, build: "./gradlew {modules:assembleDebug}", check: "./gradlew {modules:testDebugUnitTest} traceCheck featureMapCheck" });
  });
});
