import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main, parseArgs } from "./cli.mjs";
import { CORE } from "./onboard.mjs";

let root;
let log;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-"));
  cpSync(join(CORE, "test/fixtures/new-app"), root, { recursive: true });
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
  rmSync(root, { recursive: true, force: true });
});
const printed = () => log.mock.calls.map((c) => c.join(" ")).join("\n");

describe("parseArgs", () => {
  it("separates flags, valued options and words", () => {
    expect(parseArgs(["init", "--ref", "v2", "--full", "--feature", "watchdog"])).toEqual({ _: ["init"], ref: "v2", full: true, feature: "watchdog" });
  });

  it("treats an option without a value as a switch (usage --post --issue 39)", () => {
    expect(parseArgs(["usage", "--post", "--issue", "39"])).toEqual({ _: ["usage"], post: true, issue: "39" });
    expect(parseArgs(["usage", "--issue", "39", "--post"])).toEqual({ _: ["usage"], post: true, issue: "39" });
    expect(parseArgs(["gates", "--post", "12"])).toEqual({ _: ["gates"], post: "12" });
  });

  it("refuses gates --post without a PR number", () => {
    expect(() => main(["gates", "--post"], process.cwd())).toThrow(/needs the PR number/);
  });
});

describe("main", () => {
  it("prints help, and exits 2 on an unknown command", () => {
    expect(main([], root)).toBe(0);
    expect(main(["frobnicate"], root)).toBe(2);
    expect(printed()).toMatch(/init, commit and push, setup-repo, secrets, doctor/);
  });

  it("init then doctor --local: the only failure left is the skipped openspec install", () => {
    expect(main(["init", "--no-install"], root)).toBe(0);
    expect(printed()).toMatch(/ wrote \.factory\/config\.yml/);
    expect(main(["doctor", "--local"], root)).toBe(1);
    expect(printed()).toMatch(/FAIL\s+@fission-ai\/openspec is not a dev dependency/);
  });

  it("a dry run plans without writing and rejects unknown features", () => {
    expect(main(["init", "--dry-run", "--no-install"], root)).toBe(0);
    expect(printed()).toMatch(/ plan \.github\/workflows\/factory-build\.yml/);
    expect(existsSync(join(root, ".factory/config.yml"))).toBe(false);
    expect(() => main(["init", "--feature", "teleport"], root)).toThrow(/unknown feature teleport/);
  });
});

describe("run (the npx entry point)", () => {
  it("awaits a command that finishes later, so process.exit gets a number", async () => {
    vi.resetModules();
    vi.doMock("./land.mjs", () => ({ land: async () => ({ ok: true, why: "PR #5 merged at abc1234" }) }));
    const { run } = await import("./cli.mjs");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(run(["land", "5", "--repo", "o/r"])).resolves.toBe(0);
    expect(log).toHaveBeenCalledWith("PR #5 merged at abc1234");
    log.mockRestore();
    vi.doUnmock("./land.mjs");
  });

  it("turns a thrown usage error into exit code 2", async () => {
    const { run } = await import("./cli.mjs");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run(["land"])).resolves.toBe(2);
    err.mockRestore();
  });
});

