import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { NewBotDialog } from "./NewBotDialog.tsx";
import { useFleetStore } from "../store.ts";
import type { Bot } from "../api.ts";
import type { EngineDescription } from "@localfleet/shared";

const engine: EngineDescription = {
  engine: "lmstudio",
  displayName: "LM Studio",
  access: "custom",
  state: "available",
  models: { default: "m1", options: [{ id: "m1", label: "Model One" }, { id: "m2", label: "Model Two" }] },
};

const created: Bot = {
  id: "b9",
  name: "Fresh",
  engine: "lmstudio",
  createdAt: "2026-08-28T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

beforeEach(() => {
  useFleetStore.setState({ engines: [engine], bots: [] });
});

afterEach(() => {
  cleanup();
  useFleetStore.setState({ engines: [], bots: [] });
  vi.restoreAllMocks();
});

test("offers engine and model selects sourced from the store", () => {
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.getByLabelText("Engine")).toHaveValue("lmstudio");
  expect(screen.getByRole("option", { name: "LM Studio" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Model Two" })).toBeInTheDocument();
});

test("focuses the name field on open", () => {
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);
  expect(document.activeElement).toBe(screen.getByLabelText("Name"));
});

test("creates a bot with the chosen engine and model", async () => {
  const createBotAction = vi.fn().mockResolvedValue(created);
  const onCreated = vi.fn();
  const onClose = vi.fn();
  render(<NewBotDialog onClose={onClose} onCreated={onCreated} actions={{ createBotAction }} />);

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Fresh" } });
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "m2" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /create bot/i })); });

  expect(createBotAction).toHaveBeenCalledWith({ name: "Fresh", engine: "lmstudio", model: "m2" });
  expect(onCreated).toHaveBeenCalledWith(created);
  expect(onClose).toHaveBeenCalled();
});

test("shows an inline error when the name is empty", async () => {
  const createBotAction = vi.fn();
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} actions={{ createBotAction }} />);

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /create bot/i })); });

  expect(screen.getByRole("alert")).toHaveTextContent(/name is required/i);
  expect(createBotAction).not.toHaveBeenCalled();
});

test("shows an inline error and stays open when creation fails", async () => {
  const createBotAction = vi.fn().mockRejectedValue(new Error("500 Internal Server Error"));
  const onClose = vi.fn();
  render(<NewBotDialog onClose={onClose} onCreated={vi.fn()} actions={{ createBotAction }} />);

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Fresh" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /create bot/i })); });

  expect(screen.getByRole("alert")).toHaveTextContent("500 Internal Server Error");
  expect(onClose).not.toHaveBeenCalled();
});

test("Escape closes the dialog", () => {
  const onClose = vi.fn();
  render(<NewBotDialog onClose={onClose} onCreated={vi.fn()} />);

  fireEvent.keyDown(document, { key: "Escape" });

  expect(onClose).toHaveBeenCalled();
});

test("falls back to built-in engines when discovery has not returned", () => {
  useFleetStore.setState({ engines: [] });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.getByLabelText("Engine")).toHaveValue("lmstudio");
  expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
});

test("fallback choices never include fake when engine discovery is empty", () => {
  useFleetStore.setState({ engines: [] });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.queryByRole("option", { name: /fake/i })).not.toBeInTheDocument();
});
