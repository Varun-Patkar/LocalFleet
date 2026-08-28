import { test, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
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
    signInCommand: "gh auth login",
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

beforeEach(async () => {
  await act(async () => {
    useFleetStore.setState({
      engines: [lmstudioEngine, openaiCompatEngine, ghcpEngine],
      config: sampleConfig,
    });
  });
});

afterEach(() => {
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
  // Stub fetch for the background loadSetup call after save.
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

test("GHCP install command copy button is present", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /copy install command/i })).toBeInTheDocument();
  });
});

test("GHCP docs link is a normal external anchor with correct href", async () => {
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => {
    const link = screen.getByRole("link", { name: /docs/i });
    expect(link).toHaveAttribute("href", "https://cli.github.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});

test("onOpenOnboarding callback is wired to provider setup button", async () => {
  const onOpenOnboarding = vi.fn();
  render(<Settings onClose={vi.fn()} api={makeApi()} onOpenOnboarding={onOpenOnboarding} />);
  await waitFor(() => screen.getByRole("button", { name: /provider setup/i }));
  fireEvent.click(screen.getByRole("button", { name: /provider setup/i }));
  expect(onOpenOnboarding).toHaveBeenCalled();
});

test("clipboard failure shows Copy failed inline on the button", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error("not allowed")) },
  });
  render(<Settings onClose={vi.fn()} api={makeApi()} />);
  await waitFor(() => screen.getByRole("button", { name: /copy install command/i }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy install command/i }));
  });

  expect(screen.getByRole("button", { name: /copy failed/i })).toBeInTheDocument();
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
