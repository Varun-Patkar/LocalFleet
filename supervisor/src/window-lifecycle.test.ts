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
  lifecycle.markReady();

  lifecycle.show();

  expect(window.restore).toHaveBeenCalledOnce();
  expect(window.show).toHaveBeenCalledOnce();
  expect(window.focus).toHaveBeenCalledOnce();
  expect(lifecycle.state).toBe("ready");
});

test("show is a no-op while the lifecycle is still starting", () => {
  const window = createWindowPort({ isMinimized: true });
  const lifecycle = createWindowLifecycle(window);

  lifecycle.show();

  expect(window.restore).not.toHaveBeenCalled();
  expect(window.show).not.toHaveBeenCalled();
  expect(window.focus).not.toHaveBeenCalled();
  expect(lifecycle.state).toBe("starting");
});

test("show works after markReady even if the lifecycle started hidden", () => {
  const window = createWindowPort({ isMinimized: true });
  const lifecycle = createWindowLifecycle(window);
  const event = { preventDefault: vi.fn() };

  lifecycle.markReady();
  lifecycle.handleClose(event);
  lifecycle.show();

  expect(window.restore).toHaveBeenCalledOnce();
  expect(window.show).toHaveBeenCalledOnce();
  expect(window.focus).toHaveBeenCalledOnce();
  expect(lifecycle.state).toBe("ready");
});

test("show is a no-op after quit has begun", () => {
  const window = createWindowPort({ isMinimized: true });
  const lifecycle = createWindowLifecycle(window);

  lifecycle.markReady();
  lifecycle.beginQuit();
  lifecycle.show();

  expect(window.restore).not.toHaveBeenCalled();
  expect(window.show).not.toHaveBeenCalled();
  expect(window.focus).not.toHaveBeenCalled();
  expect(lifecycle.state).toBe("quitting");
});
