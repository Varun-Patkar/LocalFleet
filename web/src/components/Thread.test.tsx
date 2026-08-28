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
