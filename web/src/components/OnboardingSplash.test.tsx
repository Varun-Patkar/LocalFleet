import { test, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OnboardingSplash } from "./OnboardingSplash.tsx";
import type { EngineDescription } from "@localfleet/shared";

const unavailableEngine: EngineDescription = {
  engine: "lmstudio",
  displayName: "LM Studio",
  access: "custom",
  state: "unavailable",
  models: { default: "llama3", options: [] },
};

const availableEngine: EngineDescription = {
  engine: "ghcp",
  displayName: "GitHub Copilot",
  access: "subscription",
  state: "available",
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
      onConfigure={vi.fn()}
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
  fireEvent.click(screen.getByRole("button", { name: /configure/i }));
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
