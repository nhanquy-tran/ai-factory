#!/usr/bin/env node
// Tells a Claude subscription usage limit apart from other agent failures, from the claude-code-action
// execution file, and says when to try again. A limited build goes back to the queue (label usage-limit)
// instead of needs-human; the scheduler starts it again after `until`.
//   node usage-limit.mjs <execution_file>   prints {"limited":bool,"until":epochSeconds}
import { existsSync, readFileSync } from "node:fs";

const LIMIT = /usage limit reached|hit your (?:session |weekly |5-hour )?limit|usage limit|rate_limit_error|out of extra usage/i;
export const RETRY_SECONDS = 3600;

export function limitOf(text, now = Math.floor(Date.now() / 1000)) {
  if (!LIMIT.test(text || "")) return { limited: false, until: 0 };
  // Claude Code reports "Claude AI usage limit reached|<reset epoch>"; without it, retry in an hour.
  const epoch = Number((text.match(/limit reached\|(\d{9,11})/i) || [])[1] || 0);
  return { limited: true, until: epoch > now ? epoch : now + RETRY_SECONDS };
}

export const marker = (until) => `<!-- factory-usage-limit {"until":${until}} -->`;

// The latest marker in a list of comment bodies; 0 when there is none.
export function untilFrom(bodies) {
  let until = 0;
  for (const b of bodies) {
    for (const m of String(b).matchAll(/<!-- factory-usage-limit \{"until":(\d+)\} -->/g)) until = Number(m[1]);
  }
  return until;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const file = process.argv[2];
  const text = file && existsSync(file) ? readFileSync(file, "utf8") : "";
  console.log(JSON.stringify(limitOf(text)));
}
