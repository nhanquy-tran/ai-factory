import { describe, expect, it } from "vitest";
import { next, numberFindings } from "./migration-numbers.mjs";

const main = ["packages/db/migrations/0001_extensions.sql", "packages/db/migrations/0002_workspaces.sql"];

describe("numberFindings", () => {
  it("accepts a new file numbered above main", () => {
    const added = ["packages/db/migrations/0003_contacts.sql"];
    expect(numberFindings({ all: [...main, ...added], main, added })).toEqual([]);
  });

  it("rejects a number at or below the latest on main and names the next one", () => {
    const added = ["0002_contacts.sql"];
    expect(numberFindings({ all: [...main, ...added], main, added })).toEqual([
      "number 0002 is used twice",
      "0002_contacts.sql: number must be above the latest on main (0002); use 0003",
    ]);
  });

  it("rejects badly named files", () => {
    const added = ["20261209_contacts.sql", "0003-Contacts.sql"];
    expect(numberFindings({ all: [...main, ...added], main, added })).toHaveLength(2);
  });

  it("starts at 0001 on an empty main and ignores non-SQL files", () => {
    expect(numberFindings({ all: ["README.md", "0001_init.sql"], main: [], added: ["0001_init.sql"] })).toEqual([]);
  });

  it("pads the next number", () => {
    expect(next("0009")).toBe("0010");
    expect(next("0000")).toBe("0001");
  });
});
