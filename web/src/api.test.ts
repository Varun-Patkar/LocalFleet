import { afterEach, expect, test, vi } from "vitest";
import { createRoutine, decideRoutineProposal, deleteRoutine } from "./api.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.localfleetDesktop;
});

test("consequential routine actions use only the narrow desktop bridge", async () => {
  const bridge = {
    createRoutine: vi.fn().mockResolvedValue({ id: "r1", botId: "b1", prompt: "x", intervalMs: 1, lastRunAt: 0 }),
    deleteRoutine: vi.fn().mockResolvedValue({ ok: true }),
    decideRoutineProposal: vi.fn().mockResolvedValue({
      proposal: { id: "p1", botId: "b1", operation: "create", status: "approved", createdAt: "now", decidedAt: "now" },
      event: { eventId: "e1", provider: "fake", threadId: "b1", createdAt: "now", type: "routine.proposal.resolved", proposal: { id: "p1", botId: "b1", operation: "create", status: "approved", createdAt: "now", decidedAt: "now" } },
      replayed: false,
    }),
  };
  window.localfleetDesktop = bridge;
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  await createRoutine("b1", { prompt: "x", intervalMs: 1 });
  await deleteRoutine("r1");
  await decideRoutineProposal("b1", "p1", "approve");

  expect(bridge.createRoutine).toHaveBeenCalledWith("b1", { prompt: "x", intervalMs: 1 });
  expect(bridge.deleteRoutine).toHaveBeenCalledWith("r1");
  expect(bridge.decideRoutineProposal).toHaveBeenCalledWith("b1", "p1", "approve");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("plain-browser mode clearly disables consequential routine actions", async () => {
  await expect(createRoutine("b1", { prompt: "x", intervalMs: 1 })).rejects.toThrow(
    "Available in the LocalFleet desktop app",
  );
  await expect(deleteRoutine("r1")).rejects.toThrow("Available in the LocalFleet desktop app");
  await expect(decideRoutineProposal("b1", "p1", "approve")).rejects.toThrow(
    "Available in the LocalFleet desktop app",
  );
});
