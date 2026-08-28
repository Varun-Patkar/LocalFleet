import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { deriveBotVisualState, BotAvatar } from "./BotAvatar.tsx";
import type { RuntimeEvent } from "@localfleet/shared";

function ev(overrides: Record<string, unknown>): RuntimeEvent {
  return {
    eventId: "e1",
    provider: "fake",
    threadId: "t1",
    createdAt: "2026-08-28T00:00:00.000Z",
    ...overrides,
  } as RuntimeEvent;
}

// ── deriveBotVisualState ─────────────────────────────────────────────────

test("turn.started alone maps to thinking", () => {
  expect(deriveBotVisualState([ev({ type: "turn.started" })], true, false)).toBe("thinking");
});

test("turn.started + item.started maps to working", () => {
  expect(
    deriveBotVisualState(
      [ev({ type: "turn.started" }), ev({ type: "item.started", itemType: "tool", eventId: "e2" })],
      true,
      false,
    ),
  ).toBe("working");
});

test("turn.started + turn.completed ok maps to success", () => {
  expect(
    deriveBotVisualState(
      [ev({ type: "turn.started" }), ev({ type: "turn.completed", ok: true, eventId: "e2" })],
      true,
      false,
    ),
  ).toBe("success");
});

test("runtime.error maps to error", () => {
  expect(deriveBotVisualState([ev({ type: "runtime.error", message: "boom" })], true, false)).toBe("error");
});

test("no events, inactive, unread maps to unread", () => {
  expect(deriveBotVisualState([], false, true)).toBe("unread");
});

test("no events, active, not unread maps to idle", () => {
  expect(deriveBotVisualState([], true, false)).toBe("idle");
});

test("session.started without turn maps to switching", () => {
  expect(deriveBotVisualState([ev({ type: "session.started", sessionId: "s1" })], true, false)).toBe("switching");
});

test("turn.completed with ok false maps to error", () => {
  expect(
    deriveBotVisualState(
      [ev({ type: "turn.started" }), ev({ type: "turn.completed", ok: false, eventId: "e2" })],
      true,
      false,
    ),
  ).toBe("error");
});

// ── latest-turn boundary ────────────────────────────────────────────────

test("an error from an earlier turn does not survive into a new turn", () => {
  const events = [
    ev({ type: "turn.started" }),
    ev({ type: "runtime.error", message: "boom", eventId: "e2" }),
    ev({ type: "turn.started", eventId: "e3" }),
  ];
  expect(deriveBotVisualState(events, true, false)).toBe("thinking");
});

test("an earlier error does not mask working in the current turn", () => {
  const events = [
    ev({ type: "runtime.error", message: "boom" }),
    ev({ type: "turn.started", eventId: "e2" }),
    ev({ type: "item.started", itemType: "tool", eventId: "e3" }),
  ];
  expect(deriveBotVisualState(events, true, false)).toBe("working");
});

test("an earlier error does not mask success in the current turn", () => {
  const events = [
    ev({ type: "turn.started" }),
    ev({ type: "runtime.error", message: "boom", eventId: "e2" }),
    ev({ type: "turn.started", eventId: "e3" }),
    ev({ type: "turn.completed", ok: true, eventId: "e4" }),
  ];
  expect(deriveBotVisualState(events, true, false)).toBe("success");
});

// ── BotAvatar rendering ─────────────────────────────────────────────────

test("renders with correct data-state attribute for each state", () => {
  const states = ["idle", "switching", "thinking", "working", "success", "error", "unread"] as const;
  for (const state of states) {
    const { unmount } = render(<BotAvatar name="TestBot" state={state} />);
    const root = screen.getByRole("img", { name: "TestBot" });
    expect(root).toHaveAttribute("data-state", state);
    unmount();
  }
});

test("avatar root has stable dimensions via inline style", () => {
  const { rerender } = render(<BotAvatar name="TestBot" state="idle" size={36} />);
  const root = screen.getByRole("img", { name: "TestBot" });
  expect(root.style.width).toBe("36px");
  expect(root.style.height).toBe("36px");

  rerender(<BotAvatar name="TestBot" state="working" size={36} />);
  expect(root.style.width).toBe("36px");
  expect(root.style.height).toBe("36px");
});

test("avatar has accessible bot-name label", () => {
  render(<BotAvatar name="My Fleet Bot" state="idle" />);
  expect(screen.getByRole("img", { name: "My Fleet Bot" })).toBeInTheDocument();
});
