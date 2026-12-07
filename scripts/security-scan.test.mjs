import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A fake docker: `docker version` exits FAKE_VERSION, any run exits FAKE_EXIT.
let bin;
beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "fake-docker-"));
  writeFileSync(join(bin, "docker"), '#!/bin/sh\n[ "$1" = version ] && exit ${FAKE_VERSION:-0}\nexit ${FAKE_EXIT:-0}\n');
  chmodSync(join(bin, "docker"), 0o755);
});
afterAll(() => rmSync(bin, { recursive: true, force: true }));

const scan = (kind, env = {}) => {
  const r = spawnSync("bash", [resolve("scripts/security-scan.sh"), kind], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, GITHUB_STEP_SUMMARY: "", ...env },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe("security-scan.sh", { timeout: 60_000 }, () => {
  it("blocks on leaked secrets by default and passes a clean range", () => {
    expect(scan("secrets", { FAKE_EXIT: "42" })).toMatchObject({ code: 1 });
    expect(scan("secrets", { FAKE_EXIT: "0" }).code).toBe(0);
  });

  it("only reports vulnerable dependencies by default, and blocks when the app asks", () => {
    expect(scan("dependencies", { FAKE_EXIT: "1" }).code).toBe(0);
    expect(scan("dependencies", { FAKE_EXIT: "1", FC_SECURITY_DEPENDENCIES: "block" }).code).toBe(1);
  });

  it("warns instead of failing when the scanner cannot run, so a Docker hiccup is not a finding", () => {
    const noDocker = scan("secrets", { FAKE_VERSION: "1" });
    expect(noDocker.code).toBe(0);
    expect(noDocker.out).toMatch(/Docker is not available/);
    expect(scan("secrets", { FAKE_EXIT: "125" }).out).toMatch(/gitleaks could not run \(exit 125\)/);
    expect(scan("dependencies", { FAKE_EXIT: "128", FC_SECURITY_DEPENDENCIES: "block" })).toMatchObject({ code: 0, out: expect.stringMatching(/no lockfile found/) });
  });

  it("skips a scan that is off", () => {
    expect(scan("secrets", { FC_SECURITY_SECRETS: "off", FAKE_EXIT: "42" })).toMatchObject({ code: 0, out: expect.stringMatching(/is off/) });
  });
});
