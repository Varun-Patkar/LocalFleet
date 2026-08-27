import { test, expect } from "vitest";
import { EventBus } from "./bus.ts";
import { newEventId } from "@localfleet/shared";

test("bus fans out and filters by thread", async () => {
  const bus = new EventBus();
  const all: string[] = [], t1: string[] = [];
  bus.subscribe((e) => all.push(e.threadId));
  bus.subscribeThread("t1", (e) => t1.push(e.threadId));
  bus.emit({ eventId: newEventId(), provider: "fake", threadId: "t1", createdAt: "n", type: "turn.started" });
  bus.emit({ eventId: newEventId(), provider: "fake", threadId: "t2", createdAt: "n", type: "turn.started" });
  expect(all).toEqual(["t1", "t2"]);
  expect(t1).toEqual(["t1"]);
});
