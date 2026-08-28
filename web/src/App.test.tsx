import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { App } from "./App.tsx";
import { useFleetStore } from "./store.ts";
import type { Bot } from "./api.ts";

const bot: Bot = {
  id: "b1",
  name: "My Bot",
  engine: "lmstudio",
  createdAt: "2026-08-01T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

const listeners = new Set<() => void>();
let narrow = false;

function setNarrow(value: boolean) {
  narrow = value;
  for (const listener of [...listeners]) listener();
}

beforeEach(() => {
  narrow = false;
  listeners.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return narrow; },
    media: query,
    addEventListener: (_: string, listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
  }));
  vi.stubGlobal("EventSource", class { close() {} });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [] }) as typeof fetch,
  );
  useFleetStore.setState({
    bots: [bot],
    threads: {},
    streaming: {},
    activeBot: null,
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function renderApp() {
  await act(async () => { render(<App />); });
}

test("no selected bot collapses the right-rail grid track", async () => {
  await renderApp();
  expect(document.querySelector(".app")).toHaveClass("app--no-rail");
  expect(document.querySelector(".right-rail")).not.toBeInTheDocument();
});

test("selecting a bot restores the right-rail track", async () => {
  await renderApp();
  await act(async () => { useFleetStore.setState({ activeBot: "b1" }); });

  expect(document.querySelector(".app")).not.toHaveClass("app--no-rail");
  expect(document.querySelector(".right-rail")).toBeInTheDocument();
});

test("the sidebar toggle exposes aria-expanded and the pane it controls", async () => {
  setNarrow(true);
  await renderApp();
  const toggle = screen.getByRole("button", { name: /toggle sidebar/i });

  expect(toggle).toHaveAttribute("aria-controls", "sidebar");
  expect(toggle).toHaveAttribute("aria-expanded", "false");

  await act(async () => { fireEvent.click(toggle); });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("opening the sidebar drawer moves focus into it and offers a close control", async () => {
  setNarrow(true);
  await renderApp();

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /toggle sidebar/i })); });

  const close = screen.getByRole("button", { name: /close sidebar/i });
  expect(document.activeElement).toBe(close);

  await act(async () => { fireEvent.click(close); });
  expect(document.querySelector(".app")).not.toHaveClass("app--sidebar-open");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /toggle sidebar/i }));
});

test("Escape closes an open drawer and restores focus to its toggle", async () => {
  setNarrow(true);
  await renderApp();
  const toggle = screen.getByRole("button", { name: /toggle sidebar/i });

  await act(async () => { fireEvent.click(toggle); });
  await act(async () => { fireEvent.keyDown(document, { key: "Escape" }); });

  expect(document.querySelector(".app")).not.toHaveClass("app--sidebar-open");
  expect(document.activeElement).toBe(toggle);
});

test("the drawer backdrop is a real button that closes the drawer", async () => {
  setNarrow(true);
  await renderApp();

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /toggle sidebar/i })); });
  const backdrop = screen.getByRole("button", { name: /close drawer/i });
  await act(async () => { fireEvent.click(backdrop); });

  expect(screen.queryByRole("button", { name: /close drawer/i })).not.toBeInTheDocument();
  expect(document.querySelector(".app")).not.toHaveClass("app--sidebar-open");
});

test("widening past the breakpoint closes a stranded drawer and its backdrop", async () => {
  setNarrow(true);
  await renderApp();

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /toggle sidebar/i })); });
  expect(document.querySelector(".app")).toHaveClass("app--sidebar-open");

  await act(async () => { setNarrow(false); });

  await waitFor(() => {
    expect(document.querySelector(".app")).not.toHaveClass("app--sidebar-open");
  });
  expect(screen.queryByRole("button", { name: /close drawer/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /close sidebar/i })).not.toBeInTheDocument();
});

test("the rail toggle drawer closes on widening as well", async () => {
  setNarrow(true);
  await renderApp();
  await act(async () => { useFleetStore.setState({ activeBot: "b1" }); });

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /toggle panel/i })); });
  expect(document.querySelector(".app")).toHaveClass("app--rail-open");

  await act(async () => { setNarrow(false); });

  await waitFor(() => {
    expect(document.querySelector(".app")).not.toHaveClass("app--rail-open");
  });
});
