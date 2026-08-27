import { test, expect, vi } from "vitest";
import { runShutdown } from "./shutdown.ts";

test("shutdown yields ordered progress and calls cleanup", async () => {
  const order: string[] = [];
  const stopTurns = vi.fn(async () => { order.push("turns"); });
  const stopContainers = vi.fn(async () => { order.push("containers"); });
  const flush = vi.fn(async () => { order.push("flush"); });
  const steps: string[] = [];
  for await (const p of runShutdown({ stopTurns, stopContainers, flush })) steps.push(`${p.step}:${p.status}`);
  expect(steps).toEqual([
    "turns:running",
    "turns:done",
    "containers:running",
    "containers:done",
    "store:running",
    "store:done",
    "all:done",
  ]);
  expect(stopTurns).toHaveBeenCalled();
  expect(stopContainers).toHaveBeenCalled();
  expect(flush).toHaveBeenCalled();
  // Turns must actually be stopped (awaited) before containers are torn down.
  expect(order).toEqual(["turns", "containers", "flush"]);
});
