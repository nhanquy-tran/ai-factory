import { describe, expect, it } from "vitest";
import { mergeSection, testPath } from "./refresh-evidence.mjs";

const section = "<!-- evidence:latest:start -->\n## Evidence (latest push, abc1234)\nnew\n<!-- evidence:latest:end -->\n";

describe("mergeSection", () => {
  it("puts the first latest-push section above the build-time evidence", () => {
    expect(mergeSection("Closes #1\n\n## Evidence (at build time)\nold", section)).toBe(`Closes #1\n\n${section}\n## Evidence (at build time)\nold`);
  });

  it("replaces an earlier latest-push section", () => {
    const body = "Closes #1\n<!-- evidence:latest:start -->\nstale\n<!-- evidence:latest:end -->\n## Evidence (at build time)";
    expect(mergeSection(body, section)).toBe(`Closes #1\n${section}## Evidence (at build time)`);
  });

  it("appends when the body has no evidence", () => {
    expect(mergeSection("Closes #1", section)).toBe(`Closes #1\n\n${section}`);
  });
});

describe("testPath", () => {
  it("keeps a path that exists and resolves one relative to the web root", () => {
    const files = new Set(["apps/web/src/lib/a.test.ts", "packages/shared/src/b.test.ts"]);
    const exists = (f) => files.has(f);
    expect(testPath("packages/shared/src/b.test.ts", "apps/web/src", exists)).toBe("packages/shared/src/b.test.ts");
    expect(testPath("lib/a.test.ts", "apps/web/src", exists)).toBe("apps/web/src/lib/a.test.ts");
    expect(testPath("lib/missing.test.ts", "apps/web/src", exists)).toBeNull();
  });
});
