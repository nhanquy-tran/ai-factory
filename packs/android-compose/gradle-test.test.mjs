import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve("packs/android-compose/gradle-test.sh");
let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const run = (...args) => spawnSync("bash", [script, ...args], { cwd: root, encoding: "utf8", env: { ...process.env, FC_GRADLE_TEST_TASK: "", CI: "1" } });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gradle-test-"));
  // A fake wrapper that prints the arguments it was given.
  put("gradlew", '#!/usr/bin/env bash\necho "GRADLE $*"\n');
  chmodSync(join(root, "gradlew"), 0o755);
  put("app/build.gradle.kts", "plugins { alias(libs.plugins.android.application) }\n");
  put("core/model/build.gradle.kts", 'plugins { kotlin("jvm") }\ndependencies { implementation(libs.androidx.annotation) }\n');
  put("app/src/test/kotlin/com/pp/roadmap/RoadmapTest.kt", "package com.pp.roadmap\n\nclass RoadmapTest {\n  class Nested\n  @Test fun `x`() {}\n}\n");
  put("app/src/test/kotlin/com/pp/hr/HrTests.kt", "package com.pp.hr\n\ninternal class PagingTest { @Test fun a() {} }\nclass OrderTest { @Test fun b() {} }\n");
  put("core/model/src/test/kotlin/com/pp/model/ZoneTest.kt", "package com.pp.model\n\nclass ZoneTest { @Test fun z() {} }\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Each case spawns bash and a fake gradlew; on a busy Windows laptop that passes the 5 s default.
describe("gradle-test.sh", { timeout: 60_000 }, () => {
  it("runs each file's top-level classes on its module's unit test task (androidx in a JVM module stays on test)", () => {
    const out = run("app/src/test/kotlin/com/pp/roadmap/RoadmapTest.kt", "core/model/src/test/kotlin/com/pp/model/ZoneTest.kt", "app/src/test/kotlin/com/pp/hr/HrTests.kt");
    expect(out.status).toBe(0);
    expect(out.stdout).toContain(
      "GRADLE --console=plain --continue :app:testDebugUnitTest --tests com.pp.roadmap.RoadmapTest --tests com.pp.hr.PagingTest --tests com.pp.hr.OrderTest :core:model:test --tests com.pp.model.ZoneTest",
    );
  });

  it("expands a folder of hidden acceptance tests", () => {
    put("app/src/test/kotlin/acceptance/weekly-plan/PlanAcceptanceTest.kt", "package acceptance\n\nclass PlanAcceptanceTest { @Test fun p() {} }\n");
    const out = run("app/src/test/kotlin/acceptance/weekly-plan");
    expect(out.stdout).toContain(":app:testDebugUnitTest --tests acceptance.PlanAcceptanceTest");
  });

  it("skips fakes and fixtures without @Test", () => {
    put("app/src/test/kotlin/com/pp/FakeHealthSource.kt", "package com.pp\n\nclass FakeHealthSource\n");
    const out = run("app/src/test/kotlin/com/pp/FakeHealthSource.kt", "core/model/src/test/kotlin/com/pp/model/ZoneTest.kt");
    expect(out.stdout).toContain("GRADLE --console=plain --continue :core:model:test --tests com.pp.model.ZoneTest\n");
  });

  it("fails with a message the red gate recognises when nothing under src/test/ was given", () => {
    put("app/src/androidTest/kotlin/UiTest.kt", "class UiTest\n");
    const out = run("app/src/androidTest/kotlin/UiTest.kt", "missing/FileTest.kt");
    expect(out.status).toBe(1);
    expect(out.stdout).toMatch(/^No test files found/);
  });
});
