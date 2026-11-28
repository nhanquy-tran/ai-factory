import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const script = new URL("./provider-env.sh", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const base = { FC_BUILD_PROVIDER: "deepseek", FC_BUILD_MODEL: "deepseek-v4-pro", FC_REVIEW_PROVIDER: "anthropic", FC_REVIEW_MODEL: "claude-sonnet-5-5" };

function run(role, env) {
  const out = execFileSync("bash", [script, role], { encoding: "utf8", env: { PATH: process.env.PATH, ...base, ...env } });
  return Object.fromEntries(out.trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
}

describe("provider-env.sh", () => {
  it("builds on DeepSeek through its Anthropic-compatible URL by default", () => {
    const env = run("build", {});
    expect(env.PROVIDER).toBe("deepseek");
    expect(env.MODEL).toBe("deepseek-v4-pro");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://api.deepseek.com/anthropic");
  });

  it("builds on Claude with the configured Claude model when models.build.provider is anthropic", () => {
    expect(run("build", { FC_BUILD_PROVIDER: "anthropic", FC_BUILD_MODEL: "claude-opus-5-5" })).toEqual({ PROVIDER: "anthropic", MODEL: "claude-opus-5-5" });
    expect(run("build", { FC_BUILD_PROVIDER: "anthropic" }).MODEL).toBe("claude-sonnet-5-5");
    expect(run("build", { VAR_PROVIDER: "anthropic", VAR_MODEL: "claude-haiku-5" }).MODEL).toBe("claude-haiku-5");
  });

  it("reviews on Claude only with a key and a review provider that is not deepseek", () => {
    expect(run("review", { HAS_CLAUDE: "true" })).toEqual({ PROVIDER: "anthropic", MODEL: "claude-sonnet-5-5" });
    expect(run("review", { HAS_CLAUDE: "false" }).PROVIDER).toBe("deepseek");
    expect(run("review", { HAS_CLAUDE: "true", FC_REVIEW_PROVIDER: "deepseek" }).PROVIDER).toBe("deepseek");
  });
});
