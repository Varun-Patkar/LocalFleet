import { test, expect, vi } from "vitest";
import { Scheduler } from "./scheduler.ts";

test("tick fires a routine whose interval elapsed and reschedules", () => {
  const routines = [{ id: "r1", botId: "b1", prompt: "check", intervalMs: 1000, lastRunAt: 0 }];
  const store = { dueRoutines: (now: number) => routines.filter((r) => now - r.lastRunAt >= r.intervalMs), markRun: vi.fn((id, now) => { routines[0].lastRunAt = now; }) };
  const runTurn = vi.fn();
  const s = new Scheduler(store as any, runTurn);
  s.tick(1500);
  expect(runTurn).toHaveBeenCalledWith("b1", "check");
  s.tick(1600);
  expect(runTurn).toHaveBeenCalledTimes(1); // not due again yet
});
