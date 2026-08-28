import { expect, test } from "vitest";
import { mainWindowChromeOptions } from "./window-options.ts";

test("windows hides the frame and reserves a 60px overlay for the app header", () => {
  expect(mainWindowChromeOptions("win32")).toEqual({
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#101418", symbolColor: "#f5f7fa", height: 60 },
  });
});

test("macos hides the frame without a window-controls overlay", () => {
  expect(mainWindowChromeOptions("darwin")).toEqual({ titleBarStyle: "hidden" });
});

test("linux keeps the native title bar so window controls stay usable", () => {
  expect(mainWindowChromeOptions("linux")).toEqual({ titleBarStyle: "default" });
});
