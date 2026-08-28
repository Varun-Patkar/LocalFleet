import { expect, test } from "vitest";
import {
  APP_URL,
  classifyNavigationTarget,
  classifyOpenLinkTarget,
} from "./url-policy.ts";

test("navigation denies non-http schemes instead of handing them to the shell", () => {
  expect(classifyNavigationTarget("file:///etc/passwd")).toBe("deny");
  expect(classifyNavigationTarget("data:text/html,hello")).toBe("deny");
  expect(classifyNavigationTarget("javascript:alert(1)")).toBe("deny");
  expect(classifyNavigationTarget("mailto:test@example.com")).toBe("deny");
});

test("navigation allows internal app urls and opens only external http(s) in the shell", () => {
  expect(classifyNavigationTarget(APP_URL)).toBe("internal");
  expect(classifyNavigationTarget(`${APP_URL}/threads/1`)).toBe("internal");
  expect(classifyNavigationTarget("https://example.com/docs")).toBe("external-http");
  expect(classifyNavigationTarget("http://example.com/docs")).toBe("external-http");
});

test("native open link mirrors the same scheme policy", () => {
  expect(classifyOpenLinkTarget(`${APP_URL}/settings`)).toBe("internal");
  expect(classifyOpenLinkTarget("https://example.com/docs")).toBe("external-http");
  expect(classifyOpenLinkTarget("file:///tmp/example.txt")).toBe("deny");
  expect(classifyOpenLinkTarget("javascript:alert(1)")).toBe("deny");
});