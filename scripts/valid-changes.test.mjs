import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { broken, validChanges } from "./valid-changes.mjs";

describe("validChanges", () => {
  it("lists open changes that validate, skipping the archive folder and the given change", () => {
    const root = mkdtempSync(join(tmpdir(), "valid-changes-"));
    for (const c of ["archive", "a-own", "b-ok", "c-bad"]) mkdirSync(join(root, "openspec", "changes", c), { recursive: true });
    expect(validChanges({ root, skip: "a-own", isValid: (c) => c !== "c-bad" })).toEqual(["b-ok"]);
  });

  it("names the changes an archive broke (mycrm #200, #209)", () => {
    expect(broken(["us-0701-settings", "us-0702-inbox"], ["us-0702-inbox"])).toEqual(["us-0701-settings"]);
    expect(broken(["x"], ["x"])).toEqual([]);
  });
});
