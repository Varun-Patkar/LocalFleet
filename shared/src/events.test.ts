import { test, expect } from "vitest";
import { newEventId, newId, type RuntimeEvent } from "./events.ts";

test("event ids are unique and prefixed", () => {
  expect(newEventId()).not.toBe(newEventId());
  expect(newEventId().startsWith("ev-")).toBe(true);
  expect(newId()).toMatch(/[0-9a-f-]{36}/);
});

test("RuntimeEvent narrows on type", () => {
  const e: RuntimeEvent = {
    eventId: newEventId(), provider: "fake", threadId: "t1",
    createdAt: new Date().toISOString(), type: "content.delta",
    streamKind: "assistant_text", delta: "hi",
  };
  expect(e.type === "content.delta" && e.delta).toBe("hi");
});
