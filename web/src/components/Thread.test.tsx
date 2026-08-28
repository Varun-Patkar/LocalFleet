import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Thread } from "./Thread.tsx";

test("renders streamed assistant text and a tool chip", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { type: "turn.started", threadId: "t1" } as any,
        { type: "item.started", itemType: "tool", title: "Bash", threadId: "t1" } as any,
        { type: "content.delta", streamKind: "assistant_text", delta: "Hi there", threadId: "t1" } as any,
      ]}
    />,
  );
  expect(screen.getByText("Hi there")).toBeTruthy();
  expect(screen.getByText(/Bash/)).toBeTruthy();
});

test("renders user text as its own bubble row", () => {
  render(
    <Thread
      botId="b1"
      events={[
        {
          eventId: "e-user",
          provider: "fake",
          threadId: "b1",
          createdAt: "2026-08-28T00:00:00.000Z",
          type: "item.completed",
          itemType: "user_text",
          text: "hi",
        } as any,
      ]}
    />,
  );

  expect(screen.getByText("hi").closest(".bubble-row")).toHaveClass("user");
});

// ── streaming caret ──────────────────────────────────────────────────────

const base = { eventId: "e", provider: "fake", threadId: "t1", createdAt: "2026-08-28T00:00:00.000Z" };

test("an in-flight assistant response shows the streaming caret", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "content.delta", streamKind: "assistant_text", delta: "Hi" } as any,
      ]}
    />,
  );
  expect(screen.getByTestId("streaming-caret")).toBeInTheDocument();
  expect(screen.getByText("Streaming response")).toBeInTheDocument();
});

test("a completed assistant response has no caret", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "content.delta", streamKind: "assistant_text", delta: "Hi" } as any,
        { ...base, eventId: "e3", type: "item.completed", itemType: "assistant_text", text: "Hi" } as any,
        { ...base, eventId: "e4", type: "turn.completed", ok: true } as any,
      ]}
    />,
  );
  expect(screen.queryByTestId("streaming-caret")).not.toBeInTheDocument();
});

test("only the latest streamed response carries the caret", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "item.completed", itemType: "assistant_text", text: "old" } as any,
        { ...base, eventId: "e3", type: "turn.completed", ok: true } as any,
        { ...base, eventId: "e4", type: "turn.started" } as any,
        { ...base, eventId: "e5", type: "content.delta", streamKind: "assistant_text", delta: "new" } as any,
      ]}
    />,
  );
  const carets = screen.getAllByTestId("streaming-caret");
  expect(carets).toHaveLength(1);
  expect(carets[0].closest(".bubble")).toHaveTextContent("new");
});

test("a turn that ended without item.completed drops the caret", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "content.delta", streamKind: "assistant_text", delta: "Hi" } as any,
        { ...base, eventId: "e3", type: "turn.completed", ok: false } as any,
      ]}
    />,
  );
  expect(screen.queryByTestId("streaming-caret")).not.toBeInTheDocument();
});
