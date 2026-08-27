import { test, expect } from "vitest";
import { resolveDataDir, paths } from "./config.ts";

test("data dir honors override", () => {
  expect(resolveDataDir({ LOCALFLEET_DATA_DIR: "/tmp/lf" })).toBe("/tmp/lf");
});
test("paths derive from data dir", () => {
  const p = paths("/tmp/lf");
  expect(p.sqlite.endsWith("store.sqlite")).toBe(true);
  expect(p.threadsDir.endsWith("threads")).toBe(true);
  expect(p.workspaceDir.endsWith("fleet-workspace")).toBe(true);
});
