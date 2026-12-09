import { describe, expect, it } from "vitest";
import { renames } from "./renumber-migrations.mjs";

const M = "packages/db/migrations";

describe("renames", () => {
  it("moves a PR's numbered migrations above main's latest, keeping their order", () => {
    const main = [`${M}/0006_a.sql`, `${M}/0007_contacts.sql`];
    const added = [`${M}/0008_tags.sql`, `${M}/0007_deals.sql`];
    expect(renames({ main, added })).toEqual([
      [`${M}/0007_deals.sql`, `${M}/0008_deals.sql`],
      [`${M}/0008_tags.sql`, `${M}/0009_tags.sql`],
    ]);
  });

  it("leaves migrations alone when they are already newer than main", () => {
    expect(renames({ main: [`${M}/0007_a.sql`], added: [`${M}/0008_b.sql`] })).toEqual([]);
    expect(renames({ main: [], added: [`${M}/0001_b.sql`] })).toEqual([]);
  });

  it("gives timestamped migrations the next seconds after main or now, whichever is later", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(renames({ main: ["s/20261209120000_x.sql"], added: ["s/20261209110000_y.sql"], now })).toEqual([["s/20261209110000_y.sql", "s/20261209120001_y.sql"]]);
    expect(renames({ main: ["s/20261201000000_x.sql"], added: ["s/20261130000000_y.sql"], now })).toEqual([["s/20261130000000_y.sql", "s/20261209100000_y.sql"]]);
  });
});
