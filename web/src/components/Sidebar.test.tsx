import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { Sidebar, latestActivityAt, formatActivityTime } from "./Sidebar.tsx";
import { useFleetStore } from "../store.ts";
import type { Bot } from "../api.ts";

vi.mock("../api.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api.ts")>();
  return { ...real, createBot: vi.fn() };
});

const bot: Bot = {
  id: "b1",
  name: "My Bot",
  engine: "lmstudio",
  createdAt: "2026-08-01T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

beforeEach(() => {
  useFleetStore.setState({
    bots: [bot],
    threads: {},
    streaming: {},
    engines: [],
    config: null,
    settingsOpen: false,
    settingsSection: null,
    onboardingVisible: false,
    setupError: null,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ── focus restoration ─────────────────────────────────────────────────────
test("focus returns to bot row after menu closes via Escape", () => {
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);
  const row = screen.getByText("My Bot").closest("li")!;

  fireEvent.contextMenu(row);
  expect(screen.getByRole("menu")).toBeInTheDocument();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(document.activeElement).toBe(row);
});

test("focus returns to bot row after menu closes via outside pointer down", () => {
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);
  const row = screen.getByText("My Bot").closest("li")!;

  fireEvent.contextMenu(row);
  expect(screen.getByRole("menu")).toBeInTheDocument();

  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(document.activeElement).toBe(row);
});

test("opening menu with keyboard (Shift+F10) also restores focus on Escape", () => {
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);
  const row = screen.getByText("My Bot").closest("li")!;

  fireEvent.keyDown(row, { key: "F10", shiftKey: true });
  expect(screen.getByRole("menu")).toBeInTheDocument();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(document.activeElement).toBe(row);
});

// ── keyboard selection ────────────────────────────────────────────────────
test("Enter selects the focused contact row", () => {
  const onSelect = vi.fn();
  render(<Sidebar activeBot={null} onSelect={onSelect} />);

  fireEvent.keyDown(screen.getByText("My Bot").closest("li")!, { key: "Enter" });

  expect(onSelect).toHaveBeenCalledWith("b1");
});

test("Space selects the focused contact row", () => {
  const onSelect = vi.fn();
  render(<Sidebar activeBot={null} onSelect={onSelect} />);

  fireEvent.keyDown(screen.getByText("My Bot").closest("li")!, { key: " " });

  expect(onSelect).toHaveBeenCalledWith("b1");
});

// ── pinned section ────────────────────────────────────────────────────────
test("pinned bots render in their own labelled section", () => {
  useFleetStore.setState({ bots: [bot, { ...bot, id: "b2", name: "Pinned Bot", pinned: true }] });
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);

  const pinnedList = screen.getByRole("listbox", { name: "Pinned" });
  expect(within(pinnedList).getByText("Pinned Bot")).toBeInTheDocument();
  expect(within(pinnedList).queryByText("My Bot")).not.toBeInTheDocument();
  expect(within(screen.getByRole("listbox", { name: "Others" })).getByText("My Bot")).toBeInTheDocument();
});

test("no pinned section renders when nothing is pinned", () => {
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);

  expect(screen.queryByRole("listbox", { name: "Pinned" })).not.toBeInTheDocument();
  expect(screen.getByRole("listbox", { name: "Bots" })).toBeInTheDocument();
});

// ── activity timestamp ────────────────────────────────────────────────────
test("latestActivityAt returns the newest event timestamp", () => {
  const events = [
    { createdAt: "2026-08-28T09:00:00.000Z" },
    { createdAt: "2026-08-28T11:30:00.000Z" },
  ] as any;
  expect(latestActivityAt(events, "2026-08-01T00:00:00.000Z")).toBe("2026-08-28T11:30:00.000Z");
});

test("latestActivityAt falls back to the bot creation time with no events", () => {
  expect(latestActivityAt([], "2026-08-01T00:00:00.000Z")).toBe("2026-08-01T00:00:00.000Z");
});

test("formatActivityTime shows clock time today, weekday this week, date beyond", () => {
  const now = new Date(2026, 7, 28, 18, 0, 0);
  expect(formatActivityTime(new Date(2026, 7, 28, 9, 5).toISOString(), now)).toBe("09:05");
  expect(formatActivityTime(new Date(2026, 7, 26, 9, 5).toISOString(), now)).toBe("Wed");
  expect(formatActivityTime(new Date(2026, 6, 4, 9, 5).toISOString(), now)).toBe("Jul 4");
});

test("contact row renders a timestamp derived from the latest thread event", () => {
  useFleetStore.setState({
    threads: {
      b1: [{ eventId: "e1", createdAt: new Date(2026, 7, 28, 14, 7).toISOString() } as any],
    },
  });
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);

  const time = screen.getByText("My Bot").closest("li")!.querySelector("time")!;
  expect(time).toHaveAttribute("dateTime", new Date(2026, 7, 28, 14, 7).toISOString());
});

// ── new bot dialog ────────────────────────────────────────────────────────
test("New bot opens a dialog instead of a window prompt", () => {
  const promptSpy = vi.spyOn(window, "prompt");
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);

  fireEvent.click(screen.getByRole("button", { name: /new bot/i }));

  expect(promptSpy).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: /new bot/i })).toBeInTheDocument();
});

test("cancelling the new bot dialog returns focus to the New bot button", () => {
  render(<Sidebar activeBot={null} onSelect={vi.fn()} />);
  const trigger = screen.getByRole("button", { name: /new bot/i });

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.activeElement).toBe(trigger);
});
