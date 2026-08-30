import { test, expect } from "vitest";
import { modelSupportsVision } from "./vision.ts";

test.each([
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-5",
  "claude-3.5-sonnet",
  "claude-4-opus",
  "gemini-2.0-flash",
  "gemma-3-12b",
  "qwen2.5-vl-7b-instruct",
  "llava-v1.6-mistral-7b",
  "pixtral-12b",
  "llama-3.2-11b-vision",
  "minicpm-v-2.6",
  "moondream2",
])("recognizes %s as vision-capable", (model) => {
  expect(modelSupportsVision(model)).toBe(true);
});

test.each([
  "gpt-3.5-turbo",
  "llama-3.1-8b-instruct",
  "mistral-7b-instruct",
  "qwen2.5-7b-instruct",
  "deepseek-coder-v2",
  "text-embedding-3-small",
])("treats %s as text-only", (model) => {
  expect(modelSupportsVision(model)).toBe(false);
});

test("handles missing model ids", () => {
  expect(modelSupportsVision(undefined)).toBe(false);
  expect(modelSupportsVision(null)).toBe(false);
  expect(modelSupportsVision("")).toBe(false);
});
