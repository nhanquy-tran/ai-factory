// Prices an agent run from its token counts. Claude Code prices tokens as Claude models, so its
// total_cost_usd is wrong when ANTHROPIC_BASE_URL points at another provider (DECISIONS.md D6).
// USD per million tokens at DeepSeek peak prices; off-peak is half. Cache writes count as input.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PRICES = {
  "deepseek-v4-pro": { input: 1.32, cache_read: 0.044, output: 3.96 },
  "deepseek-flash": { input: 0.3, cache_read: 0.006, output: 1.2 },
};

// DeepSeek peak hours: 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday. Chinese public holidays
// are off-peak too; they are not modelled, so those days are priced high (an upper bound).
export function isPeak(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return true;
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = d.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

export function priceFor(model, at) {
  const base = String(model ?? "").replace(/\[.*\]$/, "");
  const p = PRICES[base];
  if (!p) return null;
  if (at === undefined || isPeak(at)) return p;
  return { input: p.input / 2, cache_read: p.cache_read / 2, output: p.output / 2 };
}

const M = 1_000_000;

export function costFromResult(result, configuredModel, at) {
  const perModel = result.modelUsage
    ? Object.entries(result.modelUsage).map(([model, u]) => ({
        model,
        input: (u.inputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0),
        cache_read: u.cacheReadInputTokens ?? 0,
        output: u.outputTokens ?? 0,
        harnessUsd: u.costUSD,
      }))
    : result.usage
      ? [{
          model: configuredModel,
          input: (result.usage.input_tokens ?? 0) + (result.usage.cache_creation_input_tokens ?? 0),
          cache_read: result.usage.cache_read_input_tokens ?? 0,
          output: result.usage.output_tokens ?? 0,
        }]
      : [];

  const tokens = { input: 0, output: 0, cache_read: 0 };
  let usd = 0;
  let priced = false;
  for (const m of perModel) {
    tokens.input += m.input;
    tokens.output += m.output;
    tokens.cache_read += m.cache_read;
    const p = priceFor(m.model, at);
    if (p) {
      priced = true;
      usd += (m.input * p.input + m.cache_read * p.cache_read + m.output * p.output) / M;
    } else {
      usd += m.harnessUsd ?? 0;
    }
  }
  if (!priced) return { usd: result.total_cost_usd ?? usd, source: "harness", tokens };
  return { usd, source: at === undefined || isPeak(at) ? "tokens" : "tokens-offpeak", tokens };
}

// CLI: node token-cost.mjs <result-json-file> <model> [iso-time]  ->  prints {"usd":..,"source":..,"tokens":{..}}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const result = JSON.parse(readFileSync(process.argv[2], "utf8"));
  process.stdout.write(JSON.stringify(costFromResult(result, process.argv[3], process.argv[4])));
}
