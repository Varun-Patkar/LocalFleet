import { test, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act, cleanup, within } from "@testing-library/react";
import { Settings, resolvePlatform } from "./Settings.tsx";
import { useFleetStore } from "../store.ts";
import type { EngineDescription } from "@localfleet/shared";
import type { PublicConfig, ConfigPatch } from "../api.ts";

const lmstudioEngine: EngineDescription = {
  engine: "lmstudio",
  displayName: "LM Studio",
  access: "custom",
  state: "available",
  authenticated: true,
  models: {
    default: "llama3",
    options: [
      { id: "llama3", label: "Llama 3" },
      { id: "mistral", label: "Mistral" },
    ],
  },
};

const ghcpEngine: EngineDescription = {
  engine: "ghcp",
  displayName: "GitHub Copilot",
  access: "subscription",
  state: "available",
  authenticated: true,
  version: "1.2.3",
  install: {
    command: {
      win32: "winget install GitHub.GitHubCLI",
      darwin: "brew install gh",
      linux: "apt install gh",
    },
    signInCommand: "copilot login",
    docsUrl: "https://cli.github.com",
  },
  models: { default: "gpt-4o", options: [{ id: "gpt-4o", label: "GPT-4o" }] },
};

const openaiCompatEngine: EngineDescription = {
  engine: "openai-remote",
  displayName: "OpenAI Compatible",
  access: "custom",
  state: "available",
  authenticated: true,
  models: { default: "gpt-4o", options: [{ id: "gpt-4o", label: "GPT-4o" }] },
};

const sampleConfig: PublicConfig = {
  lmstudio: { url: "http://127.0.0.1:1234/v1" },
  openaiCompat: { url: "https://api.example.com/v1", apiKeyConfigured: true },
  defaults: { lmstudio: "llama3" },
};

function makeApi(
  overrides: Partial<{
    putConfig: (patch: ConfigPatch) => Promise<PublicConfig>;
  }> = {},
) {
  return {
    putConfig: vi.fn().mockResolvedValue(sampleConfig),
    ...overrides,
  };
}

beforeEach(() => {
  useFleetStore.setState({
    engines: [lmstudioEngine, openaiCompatEngine, ghcpEngine],
    config: sampleConfig,
  });
});

afterEach(() => {
  cleanup(); // unmount before resetting store to avoid Zustand-subscriber act warnings
  useFleetStore.setState({
    engines: [],
    config: null,
    settingsOpen: false,
    settingsSection: null,
    onboardingVisible: false,
    setupError: null,
  });
  vi.restoreAllMocks();
});

test("populates URL and defaults when config arrives after loading state", async () => {
  useFleetStore.setState({ engines: [], config: null });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  expect(screen.getByText(/loading/i)).toBeInTheDocument();

  act(() => {
    useFleetStore.setState({
      engines: [lmstudioEngine, openaiCompatEngine, ghcpEngine],
      config: sampleConfig,
    });
  });

  await waitFor(() => {
    expect(screen.getByRole("textbox", { name: /lm studio url/i })).toHaveValue(
      "http://127.0.0.1:1234/v1",
    );
  });
  expect(screen.getByRole("combobox", { name: /lm studio default model/i })).toHaveValue("llama3");
});

test("renders LM Studio URL input pre-populated from config", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByRole("textbox", { name: /lm studio url/i })).toHaveValue(
      "http://127.0.0.1:1234/v1",
    );
  });
});

test("renders LM Studio default model select with options from engine catalog", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: /lm studio default model/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Llama 3" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Mistral" })).toBeInTheDocument();
  });
});

test("shows configured badge when openai compat API key is set", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByText(/configured/i)).toBeInTheDocument();
  });
});

test("API key input starts empty regardless of apiKeyConfigured state", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByLabelText(/api key/i)).toHaveValue("");
  });
});

test("save sends API key in patch and clears input after success", async () => {
  const api = makeApi();
  // loadSetup is awaited in handleSave; stub fetch so it resolves cleanly.
  vi.stubGlobal(
    "fetch",
    vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [lmstudioEngine, openaiCompatEngine, ghcpEngine] })
      .mockResolvedValueOnce({ ok: true, json: async () => sampleConfig }) as typeof fetch,
  );
  render(<Settings onClose={vi.fn()} api={api} />);
  await waitFor(() => screen.getByLabelText(/api key/i));

  fireEvent.change(screen.getByLabelText(/api key/i), { target: { value: "new-secret" } });
  expect(screen.getByLabelText(/api key/i)).toHaveValue("new-secret");

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });

  expect(api.putConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      engines: expect.objectContaining({
        openaiCompat: expect.objectContaining({ apiKey: "new-secret" }),
      }),
    }),
  );
  expect(screen.getByLabelText(/api key/i)).toHaveValue("");
});

test("a persisted save closes and reports success before a failed provider refresh", async () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const onRefreshWarning = vi.fn();
  const api = makeApi();
  // loadSetup will fail; PUT already succeeded via the injected api mock.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network failure")) as typeof fetch);
  render(
    <Settings
      onClose={onClose}
      onSaved={onSaved}
      onRefreshWarning={onRefreshWarning}
      api={api}
    />,
  );
  await waitFor(() => screen.getByLabelText(/api key/i));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });

  expect(onClose).toHaveBeenCalledOnce();
  expect(onSaved).toHaveBeenCalledOnce();
  expect(onRefreshWarning).toHaveBeenCalledWith("network failure");
});

test("disables Save while persistence is pending and sends only one PUT", async () => {
  let resolveSave!: (config: PublicConfig) => void;
  const pendingSave = new Promise<PublicConfig>((resolve) => { resolveSave = resolve; });
  const api = makeApi({ putConfig: vi.fn().mockReturnValue(pendingSave) });
  vi.stubGlobal(
    "fetch",
    vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [lmstudioEngine, openaiCompatEngine, ghcpEngine] })
      .mockResolvedValueOnce({ ok: true, json: async () => sampleConfig }) as typeof fetch,
  );
  render(<Settings onClose={vi.fn()} api={api} />);
  const save = await screen.findByRole("button", { name: /save settings/i });

  fireEvent.click(save);
  fireEvent.click(save);

  expect(save).toBeDisabled();
  expect(api.putConfig).toHaveBeenCalledTimes(1);

  await act(async () => { resolveSave(sampleConfig); });
});

test("a failed config save keeps Settings open with its inline error", async () => {
  const onClose = vi.fn();
  const api = makeApi({ putConfig: vi.fn().mockRejectedValue(new Error("save failed")) });
  render(<Settings onClose={onClose} api={api} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });

  expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("save failed");
  expect(onClose).not.toHaveBeenCalled();
});

test("GHCP install command copy button has action-btn class and icon", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    const btn = screen.getByRole("button", { name: /copy install command/i });
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveClass("action-btn");
  });
});

test("GHCP action cluster renders copy-install, copy-sign-in, and docs link", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /copy install command/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /copy sign-in command/i })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /docs/i });
    expect(link).toHaveClass("action-link");
  });
});

test("GHCP docs link is styled action-link with correct external attributes", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    const link = screen.getByRole("link", { name: /docs/i });
    expect(link).toHaveAttribute("href", "https://cli.github.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveClass("action-link");
  });
});

test("onOpenOnboarding callback is wired to provider setup button", async () => {
  const onOpenOnboarding = vi.fn();
  render(<Settings onClose={vi.fn()} api={makeApi()} onOpenOnboarding={onOpenOnboarding} />);
  await waitFor(() => screen.getByRole("button", { name: /provider setup/i }));
  fireEvent.click(screen.getByRole("button", { name: /provider setup/i }));
  expect(onOpenOnboarding).toHaveBeenCalled();
});

test("clipboard failure shows failure state on action-btn", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error("not allowed")) },
  });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => screen.getByRole("button", { name: /copy install command/i }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy install command/i }));
  });

  const failBtn = screen.getByRole("button", { name: /copy install command failed/i });
  expect(failBtn).toBeInTheDocument();
  expect(failBtn).toHaveClass("action-btn--failure");
});

test("copy sign-in button sends exact 'copilot login' to clipboard", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn((text: string) => { written.push(text); return Promise.resolve(); }) },
  });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => screen.getByRole("button", { name: /copy sign-in command/i }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy sign-in command/i }));
  });

  expect(written).toEqual(["copilot login"]);
});

test("renders default model selects for OpenAI Compatible and GitHub Copilot", async () => {
  useFleetStore.setState({
    engines: [
      lmstudioEngine,
      {
        ...openaiCompatEngine,
        models: {
          default: "gpt-4o",
          options: [
            { id: "gpt-4o", label: "GPT-4o" },
            { id: "o4-mini", label: "o4 mini" },
          ],
        },
      },
      {
        ...ghcpEngine,
        models: {
          default: "claude-sonnet-5",
          options: [
            { id: "gpt-5", label: "GPT-5" },
            { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
          ],
        },
      },
    ],
    config: sampleConfig,
  });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);

  await waitFor(() => {
    expect(
      screen.getByRole("combobox", { name: /openai compatible default model/i }),
    ).toBeInTheDocument();
  });
  const openaiSelect = screen.getByRole("combobox", { name: /openai compatible default model/i });
  expect(within(openaiSelect).getByRole("option", { name: "o4 mini" })).toBeInTheDocument();

  const ghcpSelect = screen.getByRole("combobox", { name: /github copilot default model/i });
  expect(within(ghcpSelect).getByRole("option", { name: "GPT-5" })).toBeInTheDocument();
  expect(within(ghcpSelect).getByRole("option", { name: "Claude Sonnet 5" })).toBeInTheDocument();
});

test("hides the OpenAI Compatible default select until models are discovered", async () => {
  useFleetStore.setState({
    engines: [
      lmstudioEngine,
      { ...openaiCompatEngine, state: "unavailable", models: { default: "", options: [] } },
      ghcpEngine,
    ],
    config: sampleConfig,
  });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);

  await waitFor(() => screen.getByLabelText(/api key/i));
  expect(
    screen.queryByRole("combobox", { name: /openai compatible default model/i }),
  ).not.toBeInTheDocument();
  expect(screen.getByTestId("openai-remote-state")).toHaveTextContent("unavailable");
});

test("saving persists the chosen provider defaults", async () => {
  const api = makeApi();
  vi.stubGlobal(
    "fetch",
    vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [lmstudioEngine, openaiCompatEngine, ghcpEngine] })
      .mockResolvedValueOnce({ ok: true, json: async () => sampleConfig }) as typeof fetch,
  );
  render(<Settings onClose={vi.fn()} api={api} />);
  await waitFor(() => screen.getByRole("combobox", { name: /github copilot default model/i }));

  fireEvent.change(screen.getByRole("combobox", { name: /github copilot default model/i }), {
    target: { value: "gpt-4o" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: /openai compatible default model/i }), {
    target: { value: "gpt-4o" },
  });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /save settings/i }));
  });

  expect(api.putConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      defaults: { lmstudio: "llama3", ghcp: "gpt-4o", "openai-remote": "gpt-4o" },
    }),
  );
});

test("resolvePlatform returns win32 for Windows userAgentData", () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    userAgentData: { platform: "Windows" },
    platform: "MacIntel", // should be ignored when userAgentData is present
  });
  expect(resolvePlatform()).toBe("win32");
});

test("resolvePlatform falls back to navigator.platform when userAgentData absent", () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    userAgentData: undefined,
    platform: "MacIntel",
  });
  expect(resolvePlatform()).toBe("darwin");
});
