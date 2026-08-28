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

test("shows setup guidance and blocks creation when no engine is available", () => {
  useFleetStore.setState({ engines: [] });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.getByRole("status")).toHaveTextContent(/no providers are available/i);
  expect(screen.queryByLabelText("Engine")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /create bot/i })).toBeDisabled();
});

test("omits engines that are not available", () => {
  useFleetStore.setState({
    engines: [
      engine,
      {
        engine: "openai-remote",
        displayName: "OpenAI Compatible",
        access: "custom",
        state: "unavailable",
        reason: "Remote endpoint is not configured",
        models: { default: "gpt-4o", options: [{ id: "gpt-4o", label: "GPT-4o" }] },
      },
    ],
  });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.queryByRole("option", { name: "OpenAI Compatible" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "GPT-4o" })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "LM Studio" })).toBeInTheDocument();
});

test("lists the models discovered for an available GitHub Copilot engine", () => {
  useFleetStore.setState({
    engines: [
      {
        engine: "ghcp",
        displayName: "GitHub Copilot",
        access: "subscription",
        state: "available",
        models: {
          default: "claude-sonnet-5",
          options: [
            { id: "gpt-5", label: "GPT-5" },
            { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
          ],
        },
      },
    ],
  });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  expect(screen.getByLabelText("Engine")).toHaveValue("ghcp");
  expect(screen.getByRole("option", { name: "GPT-5" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Claude Sonnet 5" })).toBeInTheDocument();
});

test("reselects the first available engine and clears the model when the selection disappears", () => {
  const ghcp: EngineDescription = {
    engine: "ghcp",
    displayName: "GitHub Copilot",
    access: "subscription",
    state: "available",
    models: { default: "gpt-5", options: [{ id: "gpt-5", label: "GPT-5" }] },
  };
  useFleetStore.setState({ engines: [engine, ghcp] });
  render(<NewBotDialog onClose={vi.fn()} onCreated={vi.fn()} />);

  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "m2" } });
  expect(screen.getByLabelText("Model")).toHaveValue("m2");

  act(() => {
    useFleetStore.setState({ engines: [{ ...engine, state: "unavailable" }, ghcp] });
  });

  expect(screen.getByLabelText("Engine")).toHaveValue("ghcp");
  expect(screen.getByLabelText("Model")).toHaveValue("");
});
