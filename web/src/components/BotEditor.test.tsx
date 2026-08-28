import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { BotEditor } from "./BotEditor.tsx";
import { useFleetStore } from "../store.ts";
import type { Bot } from "../api.ts";
import type { EngineDescription } from "@localfleet/shared";

const bot: Bot = {
  id: "b1",
  name: "My Bot",
  engine: "lmstudio",
  model: "llama3",
  system: "You are helpful",
  createdAt: "2026-08-01T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

const engine: EngineDescription = {
  engine: "lmstudio",
  displayName: "LM Studio",
  access: "custom",
  state: "available",
  models: {
    default: "llama3",
    options: [
      { id: "llama3", label: "Llama 3" },
      { id: "mistral", label: "Mistral" },
    ],
  },
};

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

test("rename mode focuses the name input on mount", () => {
  render(<BotEditor bot={bot} engine={engine} mode="rename" onClose={vi.fn()} actions={{ patchBotAction: vi.fn() }} />);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
});

test("rename mode does not show model select or system textarea", () => {
  render(<BotEditor bot={bot} engine={engine} mode="rename" onClose={vi.fn()} actions={{ patchBotAction: vi.fn() }} />);
  expect(screen.queryByRole("combobox", { name: "Model" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "System prompt" })).toBeNull();
});

test("edit mode shows name input, model select, and system textarea", () => {
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={vi.fn()} actions={{ patchBotAction: vi.fn() }} />);
  expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Model" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "System prompt" })).toBeInTheDocument();
});

test("model select is populated from engine descriptor options", () => {
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={vi.fn()} actions={{ patchBotAction: vi.fn() }} />);
  expect(screen.getByRole("option", { name: "Llama 3" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Mistral" })).toBeInTheDocument();
});

test("save with only a name change sends one PATCH with only the changed field", async () => {
  const mockPatch = vi.fn().mockResolvedValue({ ...bot, name: "Renamed" });
  const onClose = vi.fn();
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={onClose} actions={{ patchBotAction: mockPatch }} />);

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Renamed" } });
  fireEvent.click(screen.getByRole("button", { name: /save/i }));

  await waitFor(() => expect(mockPatch).toHaveBeenCalledWith("b1", { name: "Renamed" }));
  expect(mockPatch).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test("save with no changes does not call patchBotAction and closes editor", async () => {
  const mockPatch = vi.fn();
  const onClose = vi.fn();
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={onClose} actions={{ patchBotAction: mockPatch }} />);

  fireEvent.click(screen.getByRole("button", { name: /save/i }));

  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(mockPatch).not.toHaveBeenCalled();
});

test("save sends only changed fields when model is also changed", async () => {
  const mockPatch = vi.fn().mockResolvedValue({ ...bot, model: "mistral" });
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={vi.fn()} actions={{ patchBotAction: mockPatch }} />);

  fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: "mistral" } });
  fireEvent.click(screen.getByRole("button", { name: /save/i }));

  await waitFor(() => expect(mockPatch).toHaveBeenCalledWith("b1", { model: "mistral" }));
});

test("API failure shows inline error and keeps editor open", async () => {
  const mockPatch = vi.fn().mockRejectedValue(new Error("Server error"));
  const onClose = vi.fn();
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={onClose} actions={{ patchBotAction: mockPatch }} />);

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Changed" } });
  fireEvent.click(screen.getByRole("button", { name: /save/i }));

  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Server error"));
  expect(onClose).not.toHaveBeenCalled();
});

test("Cancel button closes the editor without saving", () => {
  const mockPatch = vi.fn();
  const onClose = vi.fn();
  render(<BotEditor bot={bot} engine={engine} mode="edit" onClose={onClose} actions={{ patchBotAction: mockPatch }} />);

  fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

  expect(onClose).toHaveBeenCalled();
  expect(mockPatch).not.toHaveBeenCalled();
});
