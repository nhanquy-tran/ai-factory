import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, LABELS } from "./onboard.mjs";

// Every label a workflow or script adds by name must be one setup-repo creates: a missing label failed the
// PR step of mycrm builds #7 and #13 after their branches were pushed.
const files = [
  ...readdirSync(join(CORE, ".github/workflows")).map((f) => join(CORE, ".github/workflows", f)),
  ...readdirSync(join(CORE, "scripts")).filter((f) => /\.(sh|mjs)$/.test(f) && !f.includes(".test.")).map((f) => join(CORE, "scripts", f)),
];

function labelsUsed() {
  const used = new Set();
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/--(?:add-label|label)[ =]"?([a-z][a-z:-]+)/g)) used.add(m[1]);
    for (const m of text.matchAll(/"--(?:add-label|label)",\s*"([a-z][a-z:-]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/label create "?([a-z][a-z:-]+)/g)) used.add(m[1]);
    for (const m of text.matchAll(/LABELS="([a-z][a-z:-]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/LABELS="\$LABELS,([a-z][a-z:-]+)"/g)) used.add(m[1]);
  }
  return [...used].sort();
}

describe("labels", () => {
  it("setup-repo creates every label the workflows and scripts add", () => {
    const used = labelsUsed();
    expect(used.length).toBeGreaterThan(15);
    expect(used).toContain("test-arbitrated");
    expect(used.filter((l) => !(l in LABELS))).toEqual([]);
  });
});
