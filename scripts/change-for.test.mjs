import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "change-for.sh");
let root;
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const put = (p, t) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const commit = (msg) => {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", msg);
};
const changeFor = (n) => execFileSync("bash", [SCRIPT, String(n)], { cwd: root, encoding: "utf8" }).trim();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "change-for-"));
  git("init", "-q", "-b", "main");
  put("README.md", "x\n");
  commit("init");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("change-for.sh", { timeout: 30_000 }, () => {
  it("finds the folder the spec commit added, ignoring a merge PR suffix", () => {
    put("openspec/changes/add-contacts/proposal.md", "Touches: contacts\n");
    put("openspec/changes/add-contacts/tasks.md", "- [ ] 1\n");
    commit("spec: Add contacts (#12) (#40)");
    expect(changeFor(12)).toBe("add-contacts");
    expect(changeFor(1)).toBe("");
  });

  it("falls back to a proposal that implements the issue", () => {
    put("openspec/changes/notes/proposal.md", "Implements #7.\n");
    commit("docs: notes");
    expect(changeFor(7)).toBe("notes");
    expect(changeFor(70)).toBe("");
  });
});
