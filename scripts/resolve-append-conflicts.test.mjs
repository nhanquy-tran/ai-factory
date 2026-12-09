import { describe, expect, it } from "vitest";
import { keepBoth } from "./resolve-append-conflicts.mjs";

describe("keepBoth", () => {
  it("keeps keys appended by both branches, in both dictionary blocks", () => {
    const text = [
      "const en = {",
      '  "a": "A",',
      "<<<<<<< HEAD",
      '  "quiz.next": "Next",',
      "=======",
      '  "map.retry": "Retry",',
      '  "map.saved":',
      '    "Saved",',
      ">>>>>>> origin/main",
      "};",
      "const vi = {",
      "<<<<<<< HEAD",
      '  "quiz.next": "Tiếp",',
      "=======",
      '  "map.retry": "Thử lại",',
      ">>>>>>> origin/main",
      "};",
    ].join("\n");
    expect(keepBoth(text)).toBe(
      ['const en = {', '  "a": "A",', '  "quiz.next": "Next",', '  "map.retry": "Retry",', '  "map.saved":', '    "Saved",', "};",
        "const vi = {", '  "quiz.next": "Tiếp",', '  "map.retry": "Thử lại",', "};"].join("\n"),
    );
  });

  it("drops the base section of a diff3 conflict and lines both sides added", () => {
    const text = ["<<<<<<< ours", 'export * from "./a";', 'export * from "./b";', "||||||| base", 'export * from "./a";', "=======", 'export * from "./a";', 'export * from "./c";', ">>>>>>> theirs"].join("\n");
    expect(keepBoth(text)).toBe(['export * from "./a";', 'export * from "./b";', 'export * from "./c";'].join("\n"));
  });

  it("refuses a file without conflicts or with an unfinished block", () => {
    expect(keepBoth("const a = 1;\n")).toBeNull();
    expect(keepBoth("<<<<<<< ours\na\n=======\nb\n")).toBeNull();
  });
});

describe("keepBoth with additionsOnly", () => {
  it("keeps exports both branches inserted at the same place (mycrm barrel index.ts)", () => {
    const text = ["export * from './a';", "<<<<<<< HEAD", "export * from './deals';", "||||||| base", "=======", "export * from './tags';", ">>>>>>> main", ""].join("\n");
    expect(keepBoth(text, { additionsOnly: true })).toBe(["export * from './a';", "export * from './deals';", "export * from './tags';", ""].join("\n"));
  });

  it("refuses blocks where both sides changed existing lines, or without the base section", () => {
    const changed = ["<<<<<<< HEAD", "  <Route path='/a' element={<A2 />} />", "||||||| base", "  <Route path='/a' element={<A />} />", "=======", "  <Route path='/a' element={<A3 />} />", ">>>>>>> main"].join("\n");
    expect(keepBoth(changed, { additionsOnly: true })).toBeNull();
    const noBase = ["<<<<<<< HEAD", "x", "=======", "y", ">>>>>>> main"].join("\n");
    expect(keepBoth(noBase, { additionsOnly: true })).toBeNull();
    expect(keepBoth(noBase)).toBe("x\ny");
  });
});

describe("keepBoth with Windows line endings", () => {
  it("reads conflict markers that end in CR", () => {
    const text = ["a", "<<<<<<< HEAD", "x", "||||||| base", "=======", "y", ">>>>>>> main", ""].join("\r\n");
    expect(keepBoth(text, { additionsOnly: true })).not.toBeNull();
  });
});
