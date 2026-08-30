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

test("renders assistant GitHub-flavored Markdown as semantic content with safe external links", () => {
  render(
    <Thread
      botId="b1"
      events={[
        {
          ...base,
          eventId: "markdown",
          type: "item.completed",
          itemType: "assistant_text",
          text: "## Deploy notes\n\n- Run `pnpm test`\n\n| State | Count |\n| --- | ---: |\n| passing | 3 |\n\n[Details](https://example.com/docs) [Unsafe](javascript:alert(1))\n\n<img src=x onerror=alert(1)>",
        } as any,
      ]}
    />,
  );

  expect(screen.getByRole("heading", { name: "Deploy notes", level: 2 })).toBeInTheDocument();
  expect(screen.getByRole("list")).toBeInTheDocument();
  expect(screen.getByRole("table")).toBeInTheDocument();
  expect(screen.getByText("pnpm test").tagName).toBe("CODE");
  expect(screen.getByRole("link", { name: "Details" })).toHaveAttribute("target", "_blank");
  expect(screen.getByRole("link", { name: "Details" })).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  expect(screen.getByText("Unsafe").closest("a")).toHaveAttribute("href", "");
  expect(screen.getByRole("link", { name: "Details" })).not.toHaveAttribute("node");
  expect(document.querySelector("img")).not.toBeInTheDocument();
});

test("keeps user-authored Markdown syntax literal", () => {
  render(
    <Thread
      botId="b1"
      events={[
        {
          ...base,
          eventId: "user-markdown",
          type: "item.completed",
          itemType: "user_text",
          text: "# not a heading",
        } as any,
      ]}
    />,
  );

  expect(screen.getByText("# not a heading")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "not a heading" })).not.toBeInTheDocument();
});

// ── streaming caret ──────────────────────────────────────────────────────

const base = { eventId: "e", provider: "fake", threadId: "t1", createdAt: "2026-08-28T00:00:00.000Z" };

test("a started turn shows an accessible three-dot assistant typing bubble before content", () => {
  const { container } = render(
    <Thread
      botId="b1"
      events={[{ ...base, eventId: "e1", type: "turn.started" } as any]}
    />,
  );

  const status = screen.getByRole("status", { name: "Assistant is typing" });
  expect(status.closest(".bubble-row")).toHaveClass("assistant");
  expect(container.querySelectorAll(".typing-dot")).toHaveLength(3);
});

test("the first assistant content replaces typing dots and keeps the streaming caret", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "content.delta", streamKind: "assistant_text", delta: "Hi" } as any,
      ]}
    />,
  );

  expect(screen.queryByRole("status", { name: "Assistant is typing" })).not.toBeInTheDocument();
  expect(screen.getByText("Hi")).toBeInTheDocument();
  expect(screen.getByRole("status", { name: "Streaming response" })).toBeInTheDocument();
});

test("a failed turn clears pre-delta typing state", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        { ...base, eventId: "e2", type: "runtime.error", message: "provider failed" } as any,
      ]}
    />,
  );

  expect(screen.queryByRole("status", { name: "Assistant is typing" })).not.toBeInTheDocument();
});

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
