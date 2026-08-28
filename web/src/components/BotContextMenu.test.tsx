import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, act } from "@testing-library/react";
import { BotContextMenu, positionMenu } from "./BotContextMenu.tsx";
import { useFleetStore } from "../store.ts";
import type { Bot } from "../api.ts";

const bot: Bot = {
  id: "b1",
  name: "My Bot",
  engine: "lmstudio",
  createdAt: "2026-08-01T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

function makeActions(overrides: Record<string, unknown> = {}) {
  return {
    patchBotAction: vi.fn().mockResolvedValue({ ...bot }),
    deleteBotAction: vi.fn().mockResolvedValue(undefined),
    duplicateBotAction: vi.fn().mockResolvedValue({ ...bot, id: "b2" }),
    ...overrides,
  };
}

beforeEach(() => {
  useFleetStore.setState({
    bots: [],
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

// ── positionMenu ──────────────────────────────────────────────────────────
test("positionMenu clamps to 8px viewport margin", () => {
  expect(positionMenu(990, 790, 228, 360, { width: 1000, height: 800 })).toEqual({ left: 764, top: 432 });
});

test("positionMenu does not clamp when menu fits", () => {
  expect(positionMenu(10, 20, 228, 360, { width: 1000, height: 800 })).toEqual({ left: 10, top: 20 });
});

test("positionMenu clamps to minimum 8px margin on left/top edge", () => {
  expect(positionMenu(2, 3, 228, 360, { width: 1000, height: 800 })).toEqual({ left: 8, top: 8 });
});

// ── ARIA ──────────────────────────────────────────────────────────────────
test("menu has role=menu and all items have role=menuitem", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  expect(screen.getByRole("menu")).toBeInTheDocument();
  const items = screen.getAllByRole("menuitem");
  expect(items.length).toBeGreaterThanOrEqual(6);
});

// ── dismissal ─────────────────────────────────────────────────────────────
test("Escape closes the menu", () => {
  const onClose = vi.fn();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={vi.fn()} actions={makeActions()} />);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});

test("pointer down outside the menu closes it", () => {
  const onClose = vi.fn();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={vi.fn()} actions={makeActions()} />);
  fireEvent.pointerDown(document.body);
  expect(onClose).toHaveBeenCalled();
});

test("window blur closes the menu", () => {
  const onClose = vi.fn();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={vi.fn()} actions={makeActions()} />);
  act(() => { window.dispatchEvent(new Event("blur")); });
  expect(onClose).toHaveBeenCalled();
});

// ── actions ───────────────────────────────────────────────────────────────
test("Edit calls onEdit with 'edit' mode and closes menu", () => {
  const onEdit = vi.fn();
  const onClose = vi.fn();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={onEdit} actions={makeActions()} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /^edit$/i }));
  expect(onEdit).toHaveBeenCalledWith("edit");
  expect(onClose).toHaveBeenCalled();
});

test("Rename calls onEdit with 'rename' mode and closes menu", () => {
  const onEdit = vi.fn();
  const onClose = vi.fn();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={onEdit} actions={makeActions()} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /rename/i }));
  expect(onEdit).toHaveBeenCalledWith("rename");
  expect(onClose).toHaveBeenCalled();
});

test("Pin calls patchBotAction with { pinned: true }", async () => {
  const actions = makeActions();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /^pin$/i }));
  await waitFor(() => expect(actions.patchBotAction).toHaveBeenCalledWith("b1", { pinned: true }));
});

test("Pin on an already-pinned bot calls patchBotAction with { pinned: false }", async () => {
  const actions = makeActions();
  render(<BotContextMenu bot={{ ...bot, pinned: true }} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /unpin/i }));
  await waitFor(() => expect(actions.patchBotAction).toHaveBeenCalledWith("b1", { pinned: false }));
});

test("Mark unread calls patchBotAction with { unread: true }", async () => {
  const actions = makeActions();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /mark unread/i }));
  await waitFor(() => expect(actions.patchBotAction).toHaveBeenCalledWith("b1", { unread: true }));
});

test("Duplicate calls duplicateBotAction", async () => {
  const actions = makeActions();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /duplicate/i }));
  await waitFor(() => expect(actions.duplicateBotAction).toHaveBeenCalledWith("b1"));
});

test("Delete requires window.confirm before calling deleteBotAction", async () => {
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  const actions = makeActions();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /delete/i }));
  expect(window.confirm).toHaveBeenCalled();
  await waitFor(() => expect(actions.deleteBotAction).toHaveBeenCalledWith("b1"));
});

test("Delete does nothing when user cancels the confirm dialog", () => {
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
  const actions = makeActions();
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /delete/i }));
  expect(actions.deleteBotAction).not.toHaveBeenCalled();
});

test("API failure shows inline error and does not close menu", async () => {
  const onClose = vi.fn();
  const actions = makeActions({ patchBotAction: vi.fn().mockRejectedValue(new Error("Server error")) });
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose} onEdit={vi.fn()} actions={actions} />);
  fireEvent.click(screen.getByRole("menuitem", { name: /^pin$/i }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Server error"));
  expect(onClose).not.toHaveBeenCalled();
});

// ── keyboard navigation ───────────────────────────────────────────────────
test("first menu item receives focus on open", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const items = screen.getAllByRole("menuitem");
  expect(document.activeElement).toBe(items[0]);
});

test("ArrowDown moves focus to next item", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[0].focus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(document.activeElement).toBe(items[1]);
});

test("ArrowDown on last item wraps to first", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[items.length - 1].focus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(document.activeElement).toBe(items[0]);
});

test("ArrowUp moves focus to previous item", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[1].focus();
  fireEvent.keyDown(menu, { key: "ArrowUp" });
  expect(document.activeElement).toBe(items[0]);
});

test("ArrowUp on first item wraps to last", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[0].focus();
  fireEvent.keyDown(menu, { key: "ArrowUp" });
  expect(document.activeElement).toBe(items[items.length - 1]);
});

test("Home moves focus to first item", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[3].focus();
  fireEvent.keyDown(menu, { key: "Home" });
  expect(document.activeElement).toBe(items[0]);
});

test("End moves focus to last item", () => {
  render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={vi.fn()} onEdit={vi.fn()} actions={makeActions()} />);
  const menu = screen.getByRole("menu");
  const items = screen.getAllByRole("menuitem");
  items[0].focus();
  fireEvent.keyDown(menu, { key: "End" });
  expect(document.activeElement).toBe(items[items.length - 1]);
});

test("Escape calls the latest onClose after re-render with new reference", () => {
  const onClose1 = vi.fn();
  const onClose2 = vi.fn();
  const { rerender } = render(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose1} onEdit={vi.fn()} actions={makeActions()} />);
  rerender(<BotContextMenu bot={bot} position={{ x: 100, y: 100 }} onClose={onClose2} onEdit={vi.fn()} actions={makeActions()} />);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose2).toHaveBeenCalled();
  expect(onClose1).not.toHaveBeenCalled();
});
