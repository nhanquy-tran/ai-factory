import { describe, expect, it } from "vitest";
import { onlyConflicts } from "./conflict-only.mjs";

const watchdog = "Factory watchdog: this PR conflicts with main, so no checks run, and merging main needs a human. <!-- watchdog-conflict -->";
const reasons = (...lines) => ["Factory: this PR needs a person (label needs-human) because:", "", ...lines, "", "Remove the label once it is handled."].join("\n");

describe("onlyConflicts", () => {
  it("is true when the watchdog's conflict or a conflict-only reason list put the label on (mycrm #251)", () => {
    expect(onlyConflicts(["Review stage 1: looks good", watchdog])).toBe(true);
    expect(onlyConflicts([reasons("- Conflicts with main in: apps/web/src/api.test.ts"), watchdog])).toBe(true);
  });

  it("is false when any comment gave another reason, or none put the label on", () => {
    expect(onlyConflicts([reasons("- Tests fail before implementation: fail (tests do not run)", "- Conflicts with main in: a.ts"), watchdog])).toBe(false);
    expect(onlyConflicts([watchdog, "Factory: spec eval failed, labelled needs-human"])).toBe(false);
    expect(onlyConflicts(["Review stage 1: looks good"])).toBe(false);
  });
});
