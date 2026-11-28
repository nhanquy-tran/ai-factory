// Stops a build before any agent runs when the DeepSeek balance is below the floor.
// The balance comes from DeepSeek's own billing API, so it is the real spend, not an estimate.
// Fails closed: no key, a failed call or an unreadable answer all stop the build.
import { pathToFileURL } from "node:url";

export function checkBudget(response, floorUsd) {
  const floor = Number(floorUsd);
  if (!Number.isFinite(floor) || floor < 0) return { ok: false, reason: `invalid floor "${floorUsd}"` };
  const usd = response?.balance_infos?.find((b) => b?.currency === "USD");
  const balance = Number(usd?.total_balance);
  if (!usd || !Number.isFinite(balance)) return { ok: false, reason: "no USD balance in the DeepSeek answer" };
  if (balance < floor) return { ok: false, balance, reason: `balance $${balance.toFixed(2)} is below the floor $${floor.toFixed(2)}` };
  return { ok: true, balance, reason: `balance $${balance.toFixed(2)}, floor $${floor.toFixed(2)}` };
}

async function main() {
  const floor = process.argv[2] ?? "5";
  const key = process.env.DEEPSEEK_API_KEY;
  let result;
  if (!key) {
    result = { ok: false, reason: "DEEPSEEK_API_KEY is not set" };
  } else {
    try {
      const res = await fetch("https://api.deepseek.com/user/balance", {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      result = res.ok ? checkBudget(await res.json(), floor) : { ok: false, reason: `balance call failed with HTTP ${res.status}` };
    } catch (e) {
      result = { ok: false, reason: `balance call failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.ok ? 0 : 1);
}

// CLI: DEEPSEEK_API_KEY=... node budget-check.mjs <floor-usd>  ->  prints {"ok":..,"balance":..,"reason":..}, exit 1 when not ok
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
