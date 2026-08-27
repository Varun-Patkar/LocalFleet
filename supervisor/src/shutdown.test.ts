import { test, expect, vi } from "vitest";
import { runShutdown } from "./shutdown.ts";

test("shutdown yields ordered progress and calls cleanup", async () => {
  const stopContainers = vi.fn().mockResolvedValue(undefined);
  const flush = vi.fn().mockResolvedValue(undefined);
  const steps: string[] = [];
  for await (const p of runShutdown({ stopContainers, flush })) steps.push(`${p.step}:${p.status}`);
  expect(steps).toEqual([
    "turns:done",
    "containers:running",
    "containers:done",
    "store:running",
    "store:done",
    "all:done",
  ]);
  expect(stopContainers).toHaveBeenCalled();
  expect(flush).toHaveBeenCalled();
});
