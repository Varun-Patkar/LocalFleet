import { afterEach, beforeEach, test, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { App } from "./App.tsx";
import { useFleetStore } from "./store.ts";
import type { Bot, PublicConfig } from "./api.ts";

const bot: Bot = {
  id: "b1",
  name: "My Bot",
  engine: "lmstudio",
  createdAt: "2026-08-01T00:00:00.000Z",
  pinned: false,
  unread: false,
  hidden: false,
};

const config: PublicConfig = {
  lmstudio: { url: "http://127.0.0.1:1234/v1" },
  openaiCompat: { url: "https://api.example.com/v1", apiKeyConfigured: false },
  defaults: {},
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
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

test("the Windows Electron URL signal applies native-control clearance to the rail", async () => {
  window.history.replaceState({}, "", "/?titleBarOverlay=1");
  useFleetStore.setState({ activeBot: "b1" });

  await renderApp();

  expect(screen.getByRole("tablist", { name: /panel tabs/i }))
    .toHaveClass("rail-tabs--titlebar-overlay");
});

test("a successful settings save closes the dialog and announces an app-level toast", async () => {
  useFleetStore.setState({ config, settingsOpen: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url === "/bots" ? [bot] : url === "/engines" ? [] : config;
      return { ok: true, json: async () => body } as Response;
    }) as typeof fetch,
  );

  await renderApp();
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });

  expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Settings saved");

  act(() => vi.advanceTimersByTime(3000));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("a refresh failure after persistence replaces the closed modal with an app-level warning", async () => {
  useFleetStore.setState({ config, settingsOpen: true });
  let engineRequest = 0;
  let rejectRefresh!: (reason: Error) => void;
  const refresh = new Promise<Response>((_resolve, reject) => { rejectRefresh = reject; });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/bots") return Promise.resolve({ ok: true, json: async () => [bot] } as Response);
      if (url === "/config" && init?.method === "PUT") {
        return Promise.resolve({ ok: true, json: async () => config } as Response);
      }
      if (url === "/engines" && engineRequest++ > 0) return refresh;
      if (url === "/engines") return Promise.resolve({ ok: true, json: async () => [] } as Response);
      return Promise.resolve({ ok: true, json: async () => config } as Response);
    }) as typeof fetch,
  );

  await renderApp();
  fireEvent.click(screen.getByRole("button", { name: /save settings/i }));

  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Settings saved");
  });

  rejectRefresh(new Error("provider probe failed"));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Settings saved, but provider refresh failed: provider probe failed",
    );
  });
});

test("repeated identical save toasts remount and keep the second toast for its full duration", async () => {
  useFleetStore.setState({ config, settingsOpen: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url === "/bots" ? [bot] : url === "/engines" ? [] : config;
      return { ok: true, json: async () => body } as Response;
    }) as typeof fetch,
  );
  await renderApp();
  vi.useFakeTimers();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });
  const firstToast = screen.getByRole("status");
  expect(firstToast).toHaveTextContent("Settings saved");

  act(() => vi.advanceTimersByTime(2000));
  act(() => useFleetStore.setState({ settingsOpen: true }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });
  const secondToast = screen.getByRole("status");
  expect(secondToast).toHaveTextContent("Settings saved");
  expect(secondToast).not.toBe(firstToast);

  act(() => vi.advanceTimersByTime(2999));
  expect(screen.getByRole("status")).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("applying an approved proposal resolution refreshes the routines panel contents", async () => {
  useFleetStore.setState({ activeBot: "b1", threads: { b1: [] } });
  const oldRoutine = { id: "old", botId: "b1", prompt: "Before approval", intervalMs: 60_000, lastRunAt: 0 };
  const approvedRoutine = { id: "new", botId: "b1", prompt: "Approved routine", intervalMs: 120_000, lastRunAt: 0 };
  let routineRequest = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url === "/bots"
      ? [bot]
      : url === "/engines"
        ? []
        : url === "/config"
          ? config
          : url === "/threads/b1"
            ? []
            : url === "/bots/b1/routines"
              ? (routineRequest++ === 0 ? [oldRoutine] : [approvedRoutine])
              : [];
    return { ok: true, json: async () => body } as Response;
  }) as typeof fetch);

  await renderApp();
  fireEvent.click(screen.getByRole("tab", { name: "Routines" }));
  expect(await screen.findByText(/Before approval/)).toBeInTheDocument();

  act(() => useFleetStore.getState().applyEvent({
    eventId: "resolution-1",
    provider: "fake",
    threadId: "b1",
    createdAt: "2026-08-30T12:00:00.000Z",
    type: "routine.proposal.resolved",
    proposal: {
      id: "proposal-1",
      botId: "b1",
      operation: "create",
      prompt: "Approved routine",
      intervalMs: 120_000,
      status: "approved",
      createdAt: "2026-08-30T11:59:00.000Z",
      decidedAt: "2026-08-30T12:00:00.000Z",
    },
  }));

  expect(await screen.findByText(/Approved routine/)).toBeInTheDocument();
  expect(screen.queryByText(/Before approval/)).not.toBeInTheDocument();
});
