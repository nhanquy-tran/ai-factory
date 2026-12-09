import { describe, expect, it } from "vitest";
import { testDiffFindings } from "./test-diff-check.mjs";

const diff = (file, ...lines) => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, "@@ -1,2 +1,2 @@", ...lines].join("\n");

describe("testDiffFindings", () => {
  it("lets harmless debugger fixes through (mycrm: cleanup order, cast, fixture, transaction client)", () => {
    const d = [
      diff("a.test.ts", "-  await cleanup(); await db.end();", "+  await db.end(); await cleanup();"),
      diff("b.test.ts", "-  const row = rows[0];", "+  const row = rows[0] as Row;"),
      diff("c.test.ts", "-  const fixture = { name: 'x' };", "+  const fixture = { name: 'x', workspaceId };"),
      diff("d.test.ts", "-  const r = await pool.query(sql);", "+  const r = await client.query(sql);", "+  expect(r.rowCount).toBe(1);"),
    ].join("\n");
    expect(testDiffFindings(d)).toEqual([]);
  });

  it("flags removed or changed assertions, removed tests, skips and deleted files", () => {
    expect(testDiffFindings(diff("a.test.ts", "-  expect(x).toBe(1);", "+  expect(x).toBe(2);"))).toEqual(["a.test.ts: assertion removed or changed: expect(x).toBe(1);"]);
    expect(testDiffFindings(diff("a.test.ts", "-  assert.equal(a, b);"))).toHaveLength(1);
    expect(testDiffFindings(diff("a.test.ts", "-it('rejects another workspace', async () => {"))).toEqual(["a.test.ts: test case removed or renamed: it('rejects another workspace', async () => {"]);
    expect(testDiffFindings(diff("a.test.ts", "+it.skip('flaky', () => {"))).toHaveLength(1);
    expect(testDiffFindings(diff("a.test.ts", "+describe.only('x', () => {"))).toHaveLength(1);
    expect(testDiffFindings(["diff --git a/a.test.ts b/a.test.ts", "deleted file mode 100644", "--- a/a.test.ts", "+++ /dev/null"].join("\n"))).toEqual(["a.test.ts: test file deleted"]);
  });

  it("ignores assertion words inside comments", () => {
    expect(testDiffFindings(diff("a.test.ts", "-  // expect(x) is checked below", "+  // checked below"))).toEqual([]);
  });
});
