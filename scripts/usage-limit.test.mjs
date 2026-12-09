import { describe, expect, it } from "vitest";
import { RETRY_SECONDS, limitOf, marker, untilFrom } from "./usage-limit.mjs";

const now = 1_765_300_000;

describe("limitOf", () => {
  it("reads the reset time Claude Code reports", () => {
    const text = JSON.stringify([{ type: "result", is_error: true, result: `Claude AI usage limit reached|${now + 7200}` }]);
    expect(limitOf(text, now)).toEqual({ limited: true, until: now + 7200 });
  });

  it("retries in an hour when the message has no reset time, or one in the past", () => {
    expect(limitOf("You've hit your session limit · resets 3pm", now)).toEqual({ limited: true, until: now + RETRY_SECONDS });
    expect(limitOf(`usage limit reached|${now - 10}`, now)).toEqual({ limited: true, until: now + RETRY_SECONDS });
    expect(limitOf('{"type":"error","error":{"type":"rate_limit_error"}}', now).limited).toBe(true);
  });

  it("does not treat other failures as a usage limit", () => {
    expect(limitOf('{"is_error":true,"result":"Invalid API key"}', now)).toEqual({ limited: false, until: 0 });
    expect(limitOf('{"error":{"type":"overloaded_error"}}', now).limited).toBe(false);
    expect(limitOf("", now).limited).toBe(false);
  });
});

describe("markers", () => {
  it("round-trips and takes the latest marker", () => {
    expect(untilFrom(["no marker", `limited ${marker(100)}`, `again ${marker(200)}`])).toBe(200);
    expect(untilFrom([])).toBe(0);
  });
});
