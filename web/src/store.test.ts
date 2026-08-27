import { test, expect } from "vitest";
import { reduce } from "./store.ts";

test("content.delta accumulates assistant text per thread", () => {
  let s = { threads: {} as Record<string, string> };
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "He" } as any);
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "llo" } as any);
  expect(s.threads["t1"]).toBe("Hello");
});
