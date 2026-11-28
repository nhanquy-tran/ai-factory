// Pure rules of the factory scheduler (factory review of 28 Nov 2026, F4), kept apart so they can be
// tested without gh or git. Adapted from Family Guardian's scheduler (FG ADR 0017).

import { envList, escapeRe, migrationsPath } from "./app-env.mjs";

// Files every UI change appends to (paths.append_only in the app config). A conflict in them is resolved
// by the sync workflow, so they do not stop two web builds from running together.
export const APPEND_ONLY = envList("FC_APPEND_ONLY");

export function parseRefs(text, key) {
  const line = (text || "").split("\n").find((l) => l.toLowerCase().startsWith(`${key.toLowerCase()}:`));
  if (!line) return [];
  return line.slice(key.length + 1).split(/[,\s]+/).map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== "none");
}

export function dependsOn(issueBody, proposal) {
  const numbers = [...parseRefs(issueBody, "Depends on"), ...parseRefs(proposal, "Depends on")]
    .map((d) => Number(d.replace("#", "")))
    .filter(Boolean);
  return [...new Set(numbers)].sort((a, b) => a - b);
}

// Migrations must be newer than main when they merge, so database builds run one at a time.
export function laneOf(plan, migrations = migrationsPath()) {
  if (new RegExp(escapeRe(migrations)).test(plan || "")) return "database";
  if (/\.tsx\b|apps\/web\//.test(plan || "")) return "web";
  return "shared";
}

export function laneLimits(webLanes = 2) {
  return { database: 1, shared: 1, web: Math.max(1, webLanes) };
}

// Decides which ready issues start now. `ready` is oldest first; each has number, deps, touches, lane.
// `busy` lists builds that run or wait for the gate: { touches, lane, running }. Only running builds use
// a lane slot, except database builds, which hold their lane until merged (migration order).
export function plan({ ready, busy, isDone, maxParallel = 3, webLanes = 2, appendOnly = APPEND_ONLY }) {
  const limits = laneLimits(webLanes);
  const used = { database: 0, shared: 0, web: 0 };
  let running = 0;
  const taken = new Set();
  for (const b of busy) {
    if (b.running) running++;
    if (b.running || b.lane === "database") used[b.lane]++;
    for (const t of b.touches) if (!appendOnly.includes(t)) taken.add(t);
  }
  const decisions = [];
  for (const issue of ready) {
    const waiting = issue.deps.filter((d) => !isDone(d));
    const clash = issue.touches.filter((t) => taken.has(t));
    let start = false;
    let note;
    if (waiting.length) note = `waits for ${waiting.map((d) => `#${d}`).join(", ")} to be merged`;
    else if (clash.length) note = `waits: ${clash.join(", ")} is being changed by another build`;
    else if (running >= maxParallel) note = "queued: parallel limit";
    else if (used[issue.lane] >= limits[issue.lane]) note = `queued: ${issue.lane} lane full`;
    else {
      start = true;
      note = `build started (${issue.lane} lane)`;
      running++;
      used[issue.lane]++;
      for (const t of issue.touches) if (!appendOnly.includes(t)) taken.add(t);
    }
    decisions.push({ number: issue.number, start, note });
  }
  return decisions;
}

// The builders should never wait for specs: below the minimum, the state issue asks for more.
export function queueNote(readyCount, minQueue = 5) {
  return readyCount >= minQueue
    ? `Queue: ${readyCount} approved specs waiting (minimum ${minQueue}).`
    : `**Queue low: ${readyCount} approved specs waiting, minimum ${minQueue}. Approve ${minQueue - readyCount} more specs so builds do not stop.**`;
}
