import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capabilityDirs, importFindings, importSpecifiers, moduleCheck, resolveImport, tableOwners, writeFindings } from "./module-check.mjs";

const caps = ["apps/api/src/capabilities/contacts", "apps/api/src/capabilities/deals", "packages/db/src/contacts"];

describe("importSpecifiers", () => {
  it("reads static, re-export, dynamic, require and side-effect imports, not comments", () => {
    const text = `import a from "./a";
      import { b } from '../b';
      export * from "./c";
      const d = await import("./d");
      const e = require("./e");
      import "./f";
      // import g from "./g";
      /* import h from "./h"; */`;
    expect(importSpecifiers(text)).toEqual(["./a", "../b", "./c", "./d", "./e", "./f"]);
  });
});

describe("resolveImport", () => {
  it("resolves relative paths and app aliases, and skips other packages", () => {
    expect(resolveImport("apps/api/src/capabilities/deals/routes.ts", "../contacts/repo")).toBe("apps/api/src/capabilities/contacts/repo");
    expect(resolveImport("apps/web/src/x.ts", "@db/contacts/repo", { "@db/": "packages/db/src/" })).toBe("packages/db/src/contacts/repo");
    expect(resolveImport("apps/web/src/x.ts", "hono")).toBe(null);
  });
});

describe("importFindings", () => {
  const file = (path, text) => ({ path, text });

  it("allows a capability's index from outside and anything from inside", () => {
    const files = [
      file("apps/api/src/capabilities/deals/routes.ts", `import { getContact } from "../contacts";\nimport { x } from "../contacts/index.js";\nimport { y } from "./repo";`),
      file("apps/api/src/app.ts", `import { routes } from "./capabilities/deals";`),
    ];
    expect(importFindings(files, caps)).toEqual([]);
  });

  it("flags deep imports into another capability", () => {
    const files = [file("apps/api/src/capabilities/deals/routes.ts", `import { repo } from "../contacts/repo";`)];
    expect(importFindings(files, caps)).toEqual([
      'apps/api/src/capabilities/deals/routes.ts: imports "../contacts/repo", inside capability apps/api/src/capabilities/contacts; import its index ("apps/api/src/capabilities/contacts") instead',
    ]);
  });

  it("flags deep imports through an alias from a file outside every capability", () => {
    const files = [file("apps/web/src/page.tsx", `import { sql } from "@db/contacts/queries";`)];
    expect(importFindings(files, caps, { "@db/": "packages/db/src/" })).toHaveLength(1);
  });
});

describe("tableOwners and writeFindings", () => {
  const migrations = [
    {
      path: "packages/db/migrations/0002_contacts.sql",
      text: `-- Contacts.\n-- owner: contacts\ncreate table contacts (id uuid);\n\ncreate table notes (id uuid);\n-- owner: deals\nCREATE TABLE IF NOT EXISTS public."deals" (id uuid);`,
    },
  ];

  it("reads owner comments and reports tables without one", () => {
    const { owners, missing } = tableOwners(migrations);
    expect(owners).toEqual({ contacts: "contacts", deals: "deals" });
    expect(missing).toEqual(["packages/db/migrations/0002_contacts.sql: table notes has no owner (add \"-- owner: <capability>\" right before it)"]);
  });

  it("lets only the owner capability write, and skips tests and code outside capabilities", () => {
    const owners = { contacts: "contacts", deals: "deals" };
    const files = [
      { path: "apps/api/src/capabilities/contacts/repo.ts", text: "await db.query(`insert into contacts (id) values ($1)`);" },
      { path: "packages/db/src/contacts/write.ts", text: "update contacts set name = $1" },
      { path: "apps/api/src/capabilities/deals/repo.ts", text: "await db.query('delete from public.contacts where id = $1'); select * from contacts;" },
      { path: "apps/api/src/capabilities/deals/repo.test.ts", text: "insert into contacts (id) values (1)" },
      { path: "packages/db/src/seed.ts", text: "insert into contacts (id) values (1)" },
    ];
    expect(writeFindings(files, caps, owners, (p) => /\.test\.ts$/.test(p))).toEqual([
      "apps/api/src/capabilities/deals/repo.ts: writes table contacts (delete from), owned by contacts; call contacts's index instead",
    ]);
  });

  it("reports an owner that is not a capability folder", () => {
    expect(writeFindings([], caps, { invoices: "billing" })).toEqual(["table invoices: owner billing is not a capability folder"]);
  });
});

describe("moduleCheck on a repo", { timeout: 30_000 }, () => {
  let root;
  const put = (p, t) => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "module-check-"));
    execFileSync("git", ["init", "-q"], { cwd: root });
    put("apps/api/src/capabilities/contacts/index.ts", "export const a = 1;\n");
    put("apps/api/src/capabilities/contacts/repo.ts", "export const r = 1;\n");
    put("apps/api/src/capabilities/deals/index.ts", `import { r } from "../contacts/repo";\n`);
    put("packages/db/src/contacts/index.ts", "export {};\n");
    put("packages/db/migrations/0001_contacts.sql", "create table contacts (id uuid);\n");
    execFileSync("git", ["add", "-A"], { cwd: root });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("is off without roots, and expands a * root", () => {
    expect(moduleCheck(root, {})).toEqual([]);
    expect(capabilityDirs(root, ["packages/*/src"])).toEqual(["packages/db/src/contacts"]);
  });

  it("finds deep imports and, with owners on, tables without an owner", () => {
    const env = { FC_MODULE_ROOTS: "apps/api/src/capabilities,packages/*/src", FC_SOURCES: "apps,packages", FC_MIGRATIONS: "packages/db/migrations", FC_MODULE_OWNERS: "on" };
    const found = moduleCheck(root, env);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/deals\/index.ts: imports "..\/contacts\/repo"/);
    expect(found[1]).toMatch(/table contacts has no owner/);
  });
});
