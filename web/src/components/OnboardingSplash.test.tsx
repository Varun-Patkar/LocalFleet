import { test, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { OnboardingSplash } from "./OnboardingSplash.tsx";
import type { EngineDescription } from "@localfleet/shared";

const unavailableEngine: EngineDescription = {
  engine: "lmstudio",
  displayName: "LM Studio",
  access: "custom",
  state: "unavailable",
  install: { docsUrl: "https://lmstudio.ai" },
  models: { default: "llama3", options: [] },
};

const availableEngine: EngineDescription = {
  engine: "ghcp",
  displayName: "GitHub Copilot",
  access: "subscription",
  state: "available",
  install: {
    command: {
      win32: "winget install GitHub.GitHubCLI",
      darwin: "brew install gh",
      linux: "apt install gh",
    },
    signInCommand: "copilot login",
    docsUrl: "https://cli.github.com",
  },
  models: { default: "gpt-4o", options: [] },
};

afterEach(() => vi.restoreAllMocks());

test("renders all engine display names", () => {
  render(
    <OnboardingSplash
      engines={[unavailableEngine, availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.getByText("LM Studio")).toBeInTheDocument();
  expect(screen.getByText("GitHub Copilot")).toBeInTheDocument();
});

test("dismiss button is disabled when no provider is available", () => {
  render(
    <OnboardingSplash
      engines={[unavailableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: /done|dismiss|got it/i })).toBeDisabled();
});

test("dismiss button is enabled and calls onDismiss when a provider is available", () => {
  const onDismiss = vi.fn();
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={onDismiss}
      onDismiss={onDismiss}
    />,
  );
  const btn = screen.getByRole("button", { name: /done|dismiss|got it/i });
  expect(btn).not.toBeDisabled();
  fireEvent.click(btn);
  expect(onDismiss).toHaveBeenCalled();
});

test("configure button calls onConfigure with the engine identifier", () => {
  const onConfigure = vi.fn();
  render(
    <OnboardingSplash
      engines={[unavailableEngine]}
      onConfigure={onConfigure}
      onDismiss={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /configure lm studio/i }));
  expect(onConfigure).toHaveBeenCalledWith("lmstudio");
});

test("renders the splash as an accessible dialog", () => {
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("renders setupError message when provided", () => {
  render(
    <OnboardingSplash
      engines={[]}
      setupError="connection refused"
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(screen.getByText(/connection refused/i)).toBeInTheDocument();
});

test("retry button calls onRetry when setupError is present", () => {
  const onRetry = vi.fn();
  render(
    <OnboardingSplash
      engines={[]}
      setupError="network error"
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
      onRetry={onRetry}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /retry/i }));
  expect(onRetry).toHaveBeenCalled();
});

test("GHCP row shows copy-install, copy-sign-in, docs, and configure actions", () => {
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: /copy github copilot install command/i })).toHaveClass("action-btn");
  expect(screen.getByRole("button", { name: /copy github copilot sign-in command/i })).toHaveClass("action-btn");
  const link = screen.getByRole("link", { name: /github copilot docs/i });
  expect(link).toHaveClass("action-link");
  expect(link).toHaveAttribute("href", "https://cli.github.com");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByRole("button", { name: /configure github copilot/i })).toBeInTheDocument();
});

test("LM Studio row shows docs and configure but no copy-install (no command)", () => {
  render(
    <OnboardingSplash
      engines={[unavailableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: /copy lm studio install/i })).not.toBeInTheDocument();
  const link = screen.getByRole("link", { name: /lm studio docs/i });
  expect(link).toHaveAttribute("href", "https://lmstudio.ai");
  expect(screen.getByRole("button", { name: /configure lm studio/i })).toBeInTheDocument();
});

test("sign-in copy button sends exact 'copilot login' to clipboard", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn((text: string) => { written.push(text); return Promise.resolve(); }) },
  });
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy github copilot sign-in command/i }));
  });

  expect(written).toEqual(["copilot login"]);
});

test("onboarding clipboard failure sets failure class inline", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error("not allowed")) },
  });
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy github copilot install command/i }));
  });

  const failBtn = screen.getByRole("button", { name: /copy github copilot install command failed/i });
  expect(failBtn).toHaveClass("action-btn--failure");
});

test("onboarding clipboard success sets success class inline", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  render(
    <OnboardingSplash
      engines={[availableEngine]}
      onConfigure={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy github copilot install command/i }));
  });

  const successBtn = screen.getByRole("button", { name: /copied github copilot install command/i });
  expect(successBtn).toHaveClass("action-btn--success");
});
