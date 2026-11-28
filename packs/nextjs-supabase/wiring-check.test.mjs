import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formProblems, linkPrefix, wiringCheck } from "./wiring-check.mjs";

let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "wiring-"));
  put("app/layout.tsx", 'import "./globals.css";\nexport default function L() { return null; }\n');
  put("app/page.tsx", 'export default function P() { return <a href="/about">About</a>; }\n');
  put("app/about/page.tsx", "export default function A() { return null; }\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("wiringCheck", () => {
  it("passes a styled app whose pages are linked", () => {
    expect(wiringCheck(root)).toEqual([]);
  });

  it("flags a root layout without a stylesheet", () => {
    put("app/layout.tsx", "export default function L() { return null; }\n");
    expect(wiringCheck(root).join("\n")).toMatch(/imports no stylesheet/);
  });

  it("flags a page nothing links or redirects to", () => {
    put("app/(app)/progress/page.tsx", "export default function P() { return null; }\n");
    expect(wiringCheck(root).join("\n")).toMatch(/route \/progress is not linked/);
  });

  it("accepts a page reached through a redirect or a nav list", () => {
    put("app/(app)/progress/page.tsx", "export default function P() { return null; }\n");
    put("lib/nav.ts", 'export const items = [{ href: "/progress" }];\n');
    put("app/login/page.tsx", 'import { redirect } from "next/navigation";\nexport default function L() { redirect("/progress"); }\n');
    expect(wiringCheck(root)).toEqual([expect.stringMatching(/route \/login is not linked/)]);
  });

  it("does not count a link to a longer path as a link to the shorter route", () => {
    put("app/try/page.tsx", "export default function T() { return null; }\n");
    put("lib/links.ts", 'export const coding = "/try/coding";\n');
    expect(wiringCheck(root).join("\n")).toMatch(/route \/try is not linked/);
  });

  it("accepts a dynamic route linked through a template literal", () => {
    put("app/try/[id]/page.tsx", "export default function T() { return null; }\n");
    put("components/list.tsx", "export const L = ({ id }: { id: string }) => <a href={`/try/${id}`}>x</a>;\n");
    expect(wiringCheck(root)).toEqual([]);
  });

  it("ignores links that only appear in tests", () => {
    put("app/terms/page.tsx", "export default function T() { return null; }\n");
    put("components/x.test.tsx", 'const link = "/terms";\n');
    expect(wiringCheck(root).join("\n")).toMatch(/route \/terms is not linked/);
  });
});

describe("formProblems", () => {
  it("flags a form without a handler", () => {
    expect(formProblems("f.tsx", "<form>\n<input />\n</form>")).toEqual(['f.tsx:1: <form> has no action, onSubmit or method="get"; it cannot submit anything']);
  });

  it("accepts server actions, client handlers and GET forms", () => {
    const text = '<form action={save}></form><form onSubmit={go}></form><form method="get"></form><form method="post" action="/x"></form>';
    expect(formProblems("f.tsx", text)).toEqual([]);
  });

  it("accepts a wrapper that forwards its props to the form", () => {
    expect(formProblems("f.tsx", "export function ActionForm({ children, ...props }) { return <form {...props}>{children}</form>; }")).toEqual([]);
  });

  it("ignores forms mentioned in comments", () => {
    expect(formProblems("f.tsx", "  // Not a <form>: nested forms are invalid\n{/* <form> */}\nconst url = 'https://x';")).toEqual([]);
  });
});

describe("linkPrefix", () => {
  it("keeps static routes and cuts dynamic ones at the first segment parameter", () => {
    expect(linkPrefix("/about")).toBe("/about");
    expect(linkPrefix("/counselor/students/[id]")).toBe("/counselor/students/");
  });
});
