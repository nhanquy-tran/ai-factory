import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { privacyCheck, settingsFromEnv } from "./privacy-check.mjs";
import { stripKotlin } from "./kotlin-source.mjs";

let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const manifest = (body) => `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n    xmlns:tools="http://schemas.android.com/tools">\n${body}\n</manifest>\n`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "privacy-"));
  put("app/src/main/AndroidManifest.xml", manifest('    <uses-permission android:name="android.permission.health.READ_STEPS" />'));
  put("app/src/main/java/app/pp/Main.kt", 'package app.pp\n\nfun greet(name: String) = "Hello $name"\n');
  put("data/samsung/src/main/kotlin/app/pp/Source.kt", "package app.pp\n\nclass Source { fun read() = listOf(1, 2) }\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("privacyCheck", () => {
  it("passes an app with no network permission, HTTP client or logging", () => {
    expect(privacyCheck(root, { noLogging: true })).toEqual([]);
  });

  it("flags the INTERNET permission with file and line", () => {
    put("app/src/main/AndroidManifest.xml", manifest('    <uses-permission android:name="android.permission.INTERNET" />'));
    expect(privacyCheck(root)).toEqual([expect.stringMatching(/^app\/src\/main\/AndroidManifest\.xml:4: requests android\.permission\.INTERNET/)]);
  });

  it("accepts an INTERNET permission removed from a library with tools:node=\"remove\"", () => {
    put("app/src/main/AndroidManifest.xml", manifest('    <uses-permission\n        android:name="android.permission.INTERNET"\n        tools:node="remove" />'));
    expect(privacyCheck(root)).toEqual([]);
  });

  it("ignores a permission inside an XML comment", () => {
    put("app/src/main/AndroidManifest.xml", manifest('    <!-- <uses-permission android:name="android.permission.INTERNET" /> -->'));
    expect(privacyCheck(root)).toEqual([]);
  });

  it.each([
    ["import okhttp3.OkHttpClient", /imports okhttp3/],
    ["import io.ktor.client.HttpClient", /imports io\.ktor\.client/],
    ["import retrofit2.Retrofit", /imports retrofit2/],
    ["import java.net.HttpURLConnection", /imports java\.net\.HttpURLConnection/],
    ['val c = java.net.URL("https://example.com").openConnection()', /calls openConnection\(\)/],
    ["val client = HttpClient()", /uses HttpClient/],
  ])("flags an HTTP client: %s", (line, message) => {
    put("data/samsung/src/main/kotlin/app/pp/Net.kt", `package app.pp\n\n${line}\n`);
    const problems = privacyCheck(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^data\/samsung\/src\/main\/kotlin\/app\/pp\/Net\.kt:3: /);
    expect(problems[0]).toMatch(message);
  });

  it("allows network code and the INTERNET permission in a listed network module", () => {
    put("data/ai-summary/src/main/AndroidManifest.xml", manifest('    <uses-permission android:name="android.permission.INTERNET" />'));
    put("data/ai-summary/src/main/kotlin/app/pp/Api.kt", "package app.pp\n\nimport okhttp3.OkHttpClient\n");
    expect(privacyCheck(root).length).toBe(2);
    expect(privacyCheck(root, { networkModules: ["data/ai-summary"] })).toEqual([]);
    expect(privacyCheck(root, settingsFromEnv({ FC_ANDROID_NETWORK_MODULES: " :data:ai-summary , feature/x" }))).toEqual([]);
  });

  it("does not allow a module that only shares a prefix with a listed one", () => {
    put("data/ai-summary-extra/src/main/kotlin/app/pp/Api.kt", "package app.pp\n\nimport okhttp3.OkHttpClient\n");
    expect(privacyCheck(root, { networkModules: ["data/ai-summary"] })).toHaveLength(1);
  });

  it("ignores tests, comments and strings", () => {
    put("app/src/test/kotlin/app/pp/NetTest.kt", "import okhttp3.OkHttpClient\nfun t() { println(1) }\n");
    put("app/src/main/java/app/pp/Doc.kt", '// import okhttp3.OkHttpClient\n/* HttpClient() and\n   Log.d("x", "y") */\nval s = "use HttpClient or println("\n');
    expect(privacyCheck(root, { noLogging: true })).toEqual([]);
  });

  it("flags logging only when no-logging is on, also in network modules", () => {
    put("data/ai-summary/src/main/kotlin/app/pp/Api.kt", 'import android.util.Log\nfun a() { Log.d("t", "hr") }\nfun b() { println("x") }\nfun c() { Timber.i("x") }\n');
    expect(privacyCheck(root, { networkModules: ["data/ai-summary"] })).toEqual([]);
    const problems = privacyCheck(root, { networkModules: ["data/ai-summary"], noLogging: true });
    expect(problems.map((p) => p.split(": ")[0])).toEqual([1, 2, 3, 4].map((n) => `data/ai-summary/src/main/kotlin/app/pp/Api.kt:${n}`));
  });

  it("reads its settings from the environment with safe defaults", () => {
    expect(settingsFromEnv({})).toEqual({ networkModules: [], noLogging: false });
    expect(settingsFromEnv({ FC_ANDROID_NO_LOGGING: "on", FC_ANDROID_NETWORK_MODULES: "" })).toEqual({ networkModules: [], noLogging: true });
  });
});

describe("stripKotlin", () => {
  it("keeps line numbers and code inside string templates", () => {
    const text = 'val a = "x // not a comment ${b /* c */}"\n/* outer /* nested */ still */ val d = \'"\'\n';
    const out = stripKotlin(text);
    expect(out.split("\n").length).toBe(3);
    expect(out).toContain("// not a comment");
    expect(out).not.toContain("nested");
    expect(out).toContain("val d");
    expect(stripKotlin(text, { blankStrings: true })).not.toContain("not a comment");
  });
});
