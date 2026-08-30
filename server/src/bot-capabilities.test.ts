import { expect, test } from "vitest";
import { BotCapabilityAuthority } from "./bot-capabilities.ts";

test("capabilities are bot-scoped, hashed at rest, replace prior grants, and expire", () => {
  let now = 1_000;
  const authority = new BotCapabilityAuthority({ ttlMs: 100, now: () => now });

  const first = authority.mint("bot-a");
  const second = authority.mint("bot-b");

  expect(first).not.toBe(second);
  expect(first.length).toBeGreaterThanOrEqual(40);
  expect(authority.authorize(first)).toEqual({ botId: "bot-a" });
  expect(authority.authorize(second)).toEqual({ botId: "bot-b" });
  expect(JSON.stringify(authority.inspectForTests())).not.toContain(first);

  const replacement = authority.mint("bot-a");
  expect(authority.authorize(first)).toBeUndefined();
  expect(authority.authorize(replacement)).toEqual({ botId: "bot-a" });

  authority.revokeBot("bot-b");
  expect(authority.authorize(second)).toBeUndefined();

  now += 101;
  expect(authority.authorize(replacement)).toBeUndefined();
});
