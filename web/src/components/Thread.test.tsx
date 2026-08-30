import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Thread } from "./Thread.tsx";

function readThemeCss(): string {
  for (const relativePath of ["src/theme.css", "web/src/theme.css"]) {
    const path = resolve(process.cwd(), relativePath);
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  throw new Error("theme.css not found");
}

const themeCss = readThemeCss();

function streamingSelectorWith(declaration: RegExp): string {
  const selectors = [...themeCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector, body]) =>
      selector.includes(".markdown--streaming") && declaration.test(body),
    )
    .map(([, selector]) => selector.replace(/\/\*[\s\S]*?\*\//g, "").trim());

  expect(selectors, `streaming CSS rule matching ${declaration}`).not.toHaveLength(0);
  return selectors.join(", ");
}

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

test("folds proposal and resolution events into one historical card with final status", () => {
  const pending = {
    id: "proposal-1",
    botId: "b1",
    operation: "update" as const,
    targetRoutineId: "routine-1",
    prompt: "Review current alerts",
    intervalMs: 300_000,
    reason: "Catch regressions",
    status: "pending" as const,
    createdAt: "2026-08-30T10:00:00.000Z",
  };
  render(
    <Thread
      botId="b1"
      events={[
        {
          ...base,
          eventId: "proposal-event",
          type: "routine.proposed",
          proposal: pending,
        },
        {
          ...base,
          eventId: "resolved-event",
          createdAt: "2026-08-30T10:01:00.000Z",
          type: "routine.proposal.resolved",
          proposal: {
            ...pending,
            status: "approved",
            decidedAt: "2026-08-30T10:01:00.000Z",
          },
        },
      ]}
    />,
  );

  expect(screen.getAllByRole("heading", { name: "Update routine" })).toHaveLength(1);
  expect(screen.getByText("Approved")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
});

test("renders assistant GitHub-flavored Markdown as semantic content with safe absolute links", () => {
  render(
    <Thread
      botId="b1"
      events={[
        {
          ...base,
          eventId: "markdown",
          type: "item.completed",
          itemType: "assistant_text",
          text: "## Deploy notes\n\n- Run `pnpm test`\n\n| State | Count |\n| --- | ---: |\n| passing | 3 |\n\n[Details](https://example.com/docs)",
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
    "noreferrer noopener",
  );
  expect(screen.getByRole("link", { name: "Details" })).not.toHaveAttribute("node");
});

test("never renders assistant Markdown images as auto-fetching image elements", () => {
  render(
    <Thread
      botId="b1"
      events={[{
        ...base,
        eventId: "image",
        type: "item.completed",
        itemType: "assistant_text",
        text: "Before ![tracking pixel](https://tracker.example/pixel.png) after",
      } as any]}
    />,
  );

  expect(document.querySelector("img")).not.toBeInTheDocument();
  expect(screen.getByText("[Image: tracking pixel]")).toBeInTheDocument();
});

test("labels an assistant reply with its ghcp transport", () => {
  const { rerender } = render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "s", type: "turn.started" } as any,
        { ...base, eventId: "tp", type: "turn.transport", transport: "acp" } as any,
        { ...base, eventId: "a", type: "item.completed", itemType: "assistant_text", text: "pong" } as any,
        { ...base, eventId: "c", type: "turn.completed", ok: true } as any,
      ]}
    />,
  );
  expect(screen.getByText("ACP")).toBeInTheDocument();

  rerender(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "s2", type: "turn.started" } as any,
        { ...base, eventId: "tp2", type: "turn.transport", transport: "cli" } as any,
        { ...base, eventId: "a2", type: "item.completed", itemType: "assistant_text", text: "pong" } as any,
        { ...base, eventId: "c2", type: "turn.completed", ok: true } as any,
      ]}
    />,
  );
  expect(screen.getByText("-p fallback")).toBeInTheDocument();
});

test.each([
  ["relative", "docs/readme"],
  ["root relative", "/settings"],
  ["protocol relative", "//example.com/docs"],
  ["javascript", "javascript:alert(1)"],
  ["data", "data:text/html,hello"],
  ["file", "file:///tmp/secret.txt"],
])("renders %s assistant href as inert text", (_label, href) => {
  render(
    <Thread
      botId="b1"
      events={[{
        ...base,
        eventId: `unsafe-${_label}`,
        type: "item.completed",
        itemType: "assistant_text",
        text: `[Unsafe destination](${href})`,
      } as any]}
    />,
  );

  expect(screen.getByText("Unsafe destination").closest("a")).toBeNull();
});

test("keeps absolute loopback http links externalized for Electron policy handling", () => {
  render(
    <Thread
      botId="b1"
      events={[{
        ...base,
        eventId: "loopback-link",
        type: "item.completed",
        itemType: "assistant_text",
        text: "[Local service](http://127.0.0.1:6900)",
      } as any]}
    />,
  );

  const link = screen.getByRole("link", { name: "Local service" });
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noreferrer noopener");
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
  const caret = screen.getByRole("status", { name: "Streaming response" });
  expect(caret.parentElement).toHaveClass("markdown", "markdown--streaming");
  expect(caret.parentElement?.querySelector("p")).toHaveTextContent("Hi");
});

test("the streaming paragraph matches the theme rule that keeps its caret inline", () => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        {
          ...base,
          eventId: "e2",
          type: "content.delta",
          streamKind: "assistant_text",
          delta: "Final paragraph",
        } as any,
      ]}
    />,
  );

  const caret = screen.getByTestId("streaming-caret");
  const paragraph = screen.getByText("Final paragraph").closest("p");
  expect(caret.previousElementSibling).toBe(paragraph);
  expect(paragraph?.matches(streamingSelectorWith(/display:\s*inline\b/))).toBe(true);
});

test.each([
  ["list", "- first\n- final", "UL"],
  ["code block", "```ts\nconst final = true;\n```", "PRE"],
])("a final streaming %s keeps block layout without margin before the caret", (_label, text, tag) => {
  render(
    <Thread
      botId="b1"
      events={[
        { ...base, eventId: "e1", type: "turn.started" } as any,
        {
          ...base,
          eventId: "e2",
          type: "content.delta",
          streamKind: "assistant_text",
          delta: text,
        } as any,
      ]}
    />,
  );

  const finalBlock = screen.getByTestId("streaming-caret").previousElementSibling;
  expect(finalBlock?.tagName).toBe(tag);
  expect(finalBlock?.matches(streamingSelectorWith(/margin-bottom:\s*0\b/))).toBe(true);
  expect(finalBlock?.matches(streamingSelectorWith(/display:\s*inline\b/))).toBe(false);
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
