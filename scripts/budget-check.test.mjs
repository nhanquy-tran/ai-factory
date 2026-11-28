import { describe, expect, it } from "vitest";
import { checkBudget } from "./budget-check.mjs";

const answer = (total) => ({ is_available: true, balance_infos: [{ currency: "USD", total_balance: total }] });

describe("checkBudget", () => {
  it("lets the build start at or above the floor", () => {
    expect(checkBudget(answer("19.30"), "5")).toMatchObject({ ok: true, balance: 19.3 });
    expect(checkBudget(answer("5.00"), "5")).toMatchObject({ ok: true, balance: 5 });
  });

  it("stops the build below the floor", () => {
    expect(checkBudget(answer("4.99"), "5")).toMatchObject({ ok: false, balance: 4.99 });
  });

  it("fails closed on an answer without a USD balance", () => {
    expect(checkBudget({ balance_infos: [{ currency: "CNY", total_balance: "100" }] }, "5").ok).toBe(false);
    expect(checkBudget({}, "5").ok).toBe(false);
    expect(checkBudget(answer("n/a"), "5").ok).toBe(false);
  });

  it("fails closed on an invalid floor", () => {
    expect(checkBudget(answer("19.30"), "five").ok).toBe(false);
    expect(checkBudget(answer("19.30"), "-1").ok).toBe(false);
  });
});
