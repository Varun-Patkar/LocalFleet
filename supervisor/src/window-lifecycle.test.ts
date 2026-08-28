import { expect, test, vi } from "vitest";
import { createWindowLifecycle } from "./window-lifecycle.ts";

function createWindowPort(overrides?: { isMinimized?: boolean }) {
  return {
    show: vi.fn(),
    focus: vi.fn(),
    restore: vi.fn(),
    hide: vi.fn(),
    isMinimized: vi.fn(() => overrides?.isMinimized ?? false),
  };
}

test("close hides the window instead of quitting", () => {
  const window = createWindowPort();
  const lifecycle = createWindowLifecycle(window);
  lifecycle.markReady();
  const event = { preventDefault: vi.fn() };

  lifecycle.handleClose(event);

  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(window.hide).toHaveBeenCalledOnce();
  expect(lifecycle.state).toBe("hidden");
});

test("close stops hiding once quit has begun", () => {
  const window = createWindowPort();
  const lifecycle = createWindowLifecycle(window);
  lifecycle.markReady();
  const event = { preventDefault: vi.fn() };

  lifecycle.handleClose(event);
  lifecycle.beginQuit();
  lifecycle.handleClose(event);

  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  expect(window.hide).toHaveBeenCalledTimes(1);
  expect(lifecycle.state).toBe("quitting");
});

test("show restores minimized windows before showing and focusing", () => {
  const window = createWindowPort({ isMinimized: true });
  const lifecycle = createWindowLifecycle(window);

  lifecycle.show();

  expect(window.restore).toHaveBeenCalledOnce();
  expect(window.show).toHaveBeenCalledOnce();
  expect(window.focus).toHaveBeenCalledOnce();
  expect(lifecycle.state).toBe("ready");
});