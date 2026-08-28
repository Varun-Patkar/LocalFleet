import { afterEach, test, expect, vi } from "vitest";
import { mergeEvents, reduce, useFleetStore } from "./store.ts";

function event(eventId: string, createdAt: string) {
  return {
    eventId,
    provider: "fake",
    threadId: "bot-2",
    createdAt,
    type: "item.completed",
    itemType: "assistant_text",
    text: eventId,
  } as any;
}

afterEach(() => {
  useFleetStore.setState({ bots: [], threads: {}, streaming: {}, activeBot: null });
  localStorage.clear();
  vi.restoreAllMocks();
});

test("content.delta accumulates assistant text per thread", () => {
  let s = { threads: {} as Record<string, string> };
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "He" } as any);
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "llo" } as any);
  expect(s.threads["t1"]).toBe("Hello");
});

test("mergeEvents deduplicates history and live events by eventId", () => {
  const history = [event("e1", "2026-08-28T10:00:00.000Z")];
  const live = [event("e2", "2026-08-28T10:00:01.000Z")];

  expect(mergeEvents(live, [...history, live[0]])).toEqual([history[0], live[0]]);
});

test("selectBot persists the active bot id in localStorage", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [] }) as typeof fetch,
  );

  await useFleetStore.getState().selectBot("bot-2");

  expect(localStorage.getItem("localfleet.activeBot")).toBe("bot-2");
});
