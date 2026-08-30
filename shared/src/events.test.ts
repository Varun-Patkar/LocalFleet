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

test("routine proposal events carry complete durable details through resolution", () => {
  const proposed: RuntimeEvent = {
    eventId: "event-proposed",
    provider: "localfleet",
    threadId: "bot-1",
    createdAt: "2026-08-30T10:00:00.000Z",
    type: "routine.proposed",
    proposal: {
      id: "proposal-1",
      botId: "bot-1",
      operation: "update",
      targetRoutineId: "routine-1",
      prompt: "Review current alerts",
      intervalMs: 300_000,
      reason: "Keep the user informed",
      status: "pending",
      createdAt: "2026-08-30T10:00:00.000Z",
    },
  };
  const resolved: RuntimeEvent = {
    ...proposed,
    eventId: "event-resolved",
    createdAt: "2026-08-30T10:01:00.000Z",
    type: "routine.proposal.resolved",
    proposal: {
      ...proposed.proposal,
      status: "approved",
      decidedAt: "2026-08-30T10:01:00.000Z",
    },
  };

  expect(proposed.type === "routine.proposed" && proposed.proposal.status).toBe("pending");
  expect(resolved.type === "routine.proposal.resolved" && resolved.proposal.status).toBe("approved");
});
