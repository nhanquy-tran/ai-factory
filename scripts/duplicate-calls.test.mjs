import { describe, expect, it } from "vitest";
import { callHeads, mergeDuplicates } from "./duplicate-calls.mjs";

const inline = 'registerHandler("external_send", sendMailHandler({ hasScope }));';
const viaDeps = 'registerHandler("external_send", sendMailHandler(sendMailDeps));';

describe("mergeDuplicates", () => {
  // mycrm #281: both sides changed the one registration; the resolution kept both.
  it("flags a call both sides changed that the merge kept twice", () => {
    const r = mergeDuplicates({ base: `a();\n${inline}`, ours: `a();\nb();\n${inline}`, theirs: `const d = 1;\n${viaDeps}`, merged: `a();\nb();\n${inline}\nconst d = 1;\n${viaDeps}` });
    expect(r).toEqual([{ head: 'registerHandler("external_send"', lines: [3, 5] }]);
  });

  it("accepts calls each side added, such as two new routes", () => {
    const base = 'app.route("/", a);';
    expect(mergeDuplicates({ base, ours: `${base}\napp.route("/", b);`, theirs: `${base}\napp.route("/", c);`, merged: `${base}\napp.route("/", b);\napp.route("/", c);` })).toEqual([]);
  });

  it("accepts a repeat marked as meant", () => {
    const merged = `${inline}\n${viaDeps} // factory: repeated call`;
    expect(mergeDuplicates({ base: inline, ours: inline, theirs: viaDeps, merged })).toEqual([]);
  });
});

describe("callHeads", () => {
  it("reads statement calls with a string first argument, ignoring console and other calls", () => {
    const h = callHeads('await c.header("cache-control", "no-store");\nconsole.log("x");\nfoo(bar);\nconst x = t("key");');
    expect([...h.keys()]).toEqual(['c.header("cache-control"']);
  });
});
