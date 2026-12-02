import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { finalReply, resolveVerdict, verdictOf } from "./architect-verdict.mjs";

const COMMENT = 'Architecture review\nArchitect verdict: changes needed\n- high: x\n<!-- factory-architect {"verdict":"changes-needed","high":1,"medium":0,"low":0} -->';
// The shape claude-code-action writes: a JSON array of messages ending with a `result`.
const exec = (reply) => JSON.stringify([{ type: "system", subtype: "init" }, { type: "assistant", message: { content: [] } }, { type: "result", subtype: "success", result: reply }]);

describe("architect verdict", () => {
  it("reads the verdict marker", () => {
    expect(verdictOf(COMMENT)).toBe("changes-needed");
    expect(verdictOf("no marker")).toBe("");
    expect(verdictOf('<!-- factory-architect {"verdict":"maybe"} -->')).toBe("");
  });

  it("takes the final reply from a JSON array or JSON lines", () => {
    expect(finalReply(exec("hello"))).toBe("hello");
    expect(finalReply(['{"type":"system"}', '{"type":"result","result":"from lines"}'].join("\n"))).toBe("from lines");
    expect(finalReply("not json")).toBe("");
  });

  it("prefers the file, falls back to the final reply (PulsePath #177: Write denied), and finds nothing in neither", () => {
    expect(resolveVerdict(COMMENT, exec("ignored"))).toMatchObject({ source: "file", verdict: "changes-needed" });
    const r = resolveVerdict("", exec(`I reviewed the spec.\n\n${COMMENT}`));
    expect(r).toMatchObject({ source: "reply", verdict: "changes-needed" });
    expect(r.comment.startsWith("Architecture review")).toBe(true);
    expect(resolveVerdict("", exec("Done, no marker."))).toEqual({ comment: "", verdict: "", source: "none" });
  });
});

describe("architect-verdict.mjs as the workflow runs it", { timeout: 60_000 }, () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "arch-verdict-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => execFileSync(process.execPath, [resolve("scripts/architect-verdict.mjs"), ...args], { cwd: dir, encoding: "utf8" }).trim();

  it("writes the verdict file from the reply when the agent could not, and prints the verdict", () => {
    writeFileSync(join(dir, "exec.json"), exec(COMMENT.replace("changes-needed", "looks-good")));
    expect(run(".factory/tmp/architect-verdict.md", "exec.json")).toBe("looks-good");
    expect(readFileSync(join(dir, ".factory/tmp/architect-verdict.md"), "utf8")).toMatch(/^Architecture review/);
  });

  it("prints nothing when there is no verdict, so the job fails closed", () => {
    writeFileSync(join(dir, "exec.json"), exec("timed out"));
    expect(run(".factory/tmp/architect-verdict.md", "exec.json")).toBe("");
    expect(run(".factory/tmp/architect-verdict.md", "missing.json")).toBe("");
    expect(existsSync(join(dir, ".factory/tmp/architect-verdict.md"))).toBe(false);
  });
});
