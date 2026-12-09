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

  it("prefers the proposal that claims the issue over a batch spec commit (mycrm #17, #25, #32)", () => {
    put("openspec/changes/us-1304-egress-log/proposal.md", "Implements #16\n");
    put("openspec/changes/us-1304-egress-log/tasks.md", "- [ ] 1\n- [ ] 2\n");
    put("openspec/changes/us-1304-egress-log/design.md", "d\n");
    put("openspec/changes/us-0201-google-connect/proposal.md", "Depends on: #2\nImplements #17\n");
    put("openspec/changes/us-1302-provider-settings/proposal.md", "Implements #23, #32\n");
    commit("spec: wave 2 (#16) (#17) (#23) (#40)");
    expect(changeFor(17)).toBe("us-0201-google-connect");
    expect(changeFor(16)).toBe("us-1304-egress-log");
    expect(changeFor(32)).toBe("us-1302-provider-settings");
    expect(changeFor(3)).toBe("");
    expect(changeFor(1)).toBe("");
  });

  it("returns nothing when two proposals claim the issue, and never picks another issue's folder from a commit", () => {
    put("openspec/changes/a/proposal.md", "Implements #9\n");
    put("openspec/changes/b/proposal.md", "Implements #9\n");
    put("openspec/changes/other/proposal.md", "Implements #50\n");
    put("openspec/changes/other/tasks.md", "x\n");
    commit("spec: two (#9) (#11) (#41)");
    expect(changeFor(9)).toBe("");
    expect(changeFor(11)).toBe("");
  });
});
