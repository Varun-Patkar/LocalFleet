import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Sidebar } from "./Sidebar.tsx";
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
