import { describe, expect, it } from "vitest";
import { costFromResult, isPeak, priceFor } from "./token-cost.mjs";

describe("priceFor", () => {
  it("knows DeepSeek models, ignoring a context suffix", () => {
    expect(priceFor("deepseek-v4-pro").output).toBe(3.96);
    expect(priceFor("deepseek-flash[1m]").input).toBe(0.3);
  });

  it("returns null for models it does not price", () => {
    expect(priceFor("claude-sonnet-5-5")).toBeNull();
  });
});

describe("costFromResult", () => {
  it("prices each model in modelUsage from its tokens", () => {
    const result = {
      total_cost_usd: 9.99,
      modelUsage: {
        "deepseek-v4-pro": { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 0 },
        "deepseek-flash": { inputTokens: 1_000_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 1_000_000 },
      },
    };
    const cost = costFromResult(result, "deepseek-v4-pro");
    expect(cost.source).toBe("tokens");
    expect(cost.usd).toBeCloseTo(1.32 + 3.96 + 0.044 + 0.3 + 0.3, 6);
    expect(cost.tokens).toEqual({ input: 3_000_000, output: 1_000_000, cache_read: 1_000_000 });
  });

  it("falls back to result.usage with the configured model", () => {
    const result = { usage: { input_tokens: 500_000, output_tokens: 100_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
    const cost = costFromResult(result, "deepseek-flash");
    expect(cost.usd).toBeCloseTo(0.15 + 0.12, 6);
  });

  it("keeps the harness cost for models without a price", () => {
    const result = { total_cost_usd: 0.42, modelUsage: { "claude-sonnet-5-5": { inputTokens: 10, outputTokens: 10 } } };
    expect(costFromResult(result, "claude-sonnet-5-5")).toMatchObject({ usd: 0.42, source: "harness" });
  });

  it("mixes priced and unpriced models without double counting", () => {
    const result = {
      modelUsage: {
        "deepseek-flash": { inputTokens: 1_000_000, outputTokens: 0, costUSD: 5 },
        "claude-haiku-5-5": { inputTokens: 10, outputTokens: 10, costUSD: 0.01 },
      },
    };
    expect(costFromResult(result, "deepseek-flash").usd).toBeCloseTo(0.3 + 0.01, 6);
  });
});

describe("peak and off-peak pricing", () => {
  const run = { modelUsage: { "deepseek-v4-pro": { inputTokens: 1_000_000, outputTokens: 1_000_000 } } };

  it("treats 01-04 and 06-10 UTC on weekdays as peak", () => {
    expect(isPeak("2026-11-27T02:30:00Z")).toBe(true); // Friday
    expect(isPeak("2026-11-27T09:59:00Z")).toBe(true);
    expect(isPeak("2026-11-27T04:00:00Z")).toBe(false);
    expect(isPeak("2026-11-27T14:00:00Z")).toBe(false);
  });

  it("treats weekends as off-peak and an unreadable time as peak", () => {
    expect(isPeak("2026-11-28T02:30:00Z")).toBe(false); // Saturday
    expect(isPeak("not a date")).toBe(true);
  });

  it("halves the price off-peak and labels the source", () => {
    expect(costFromResult(run, "deepseek-v4-pro", "2026-11-27T14:00:00Z")).toMatchObject({ usd: (1.32 + 3.96) / 2, source: "tokens-offpeak" });
    expect(costFromResult(run, "deepseek-v4-pro", "2026-11-27T07:00:00Z")).toMatchObject({ usd: 1.32 + 3.96, source: "tokens" });
  });

  it("keeps peak prices when no time is given", () => {
    expect(costFromResult(run, "deepseek-v4-pro").usd).toBeCloseTo(1.32 + 3.96, 6);
  });
});
