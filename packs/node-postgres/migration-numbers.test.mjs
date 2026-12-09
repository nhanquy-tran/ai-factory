import { describe, expect, it } from "vitest";
import { mainDuplicates, next, numberFindings } from "./migration-numbers.mjs";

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

describe("a number used twice on main", () => {
  const main = ["0033_a.sql", "0034_memory_facts_move.sql", "0034_proposals.sql"];
  it("does not fail a PR that adds no migration or a correctly numbered one (mycrm #237, #247)", () => {
    expect(numberFindings({ all: main, main, added: [] })).toEqual([]);
    expect(numberFindings({ all: [...main, "0035_x.sql"], main, added: ["0035_x.sql"] })).toEqual([]);
    expect(mainDuplicates(main)).toEqual(["0034"]);
  });

  it("still fails a new file that takes a used number", () => {
    expect(numberFindings({ all: [...main, "0034_y.sql"], main, added: ["0034_y.sql"] })).toContain("number 0034 is used twice");
  });
});
