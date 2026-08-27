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
