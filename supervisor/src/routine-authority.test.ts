import { expect, test, vi } from "vitest";
import {
  createRoutineBridge,
  createRoutineHttpRequest,
  registerRoutineIpc,
  ROUTINE_CHANNELS,
  type RoutineRequest,
} from "./routine-authority.ts";

function registeredAuthority(request: RoutineRequest = vi.fn(async () => ({ ok: true }))) {
  const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();
  const handle = vi.fn((channel: string, listener: (event: unknown, payload: unknown) => Promise<unknown>) => {
    handlers.set(channel, listener);
  });
  registerRoutineIpc({ handle }, request, "http://127.0.0.1:8799");
  return { handlers, handle, request };
}

test("IPC returns only the allowlisted result shape to the renderer", async () => {
  const proposal = {
    id: "proposal-1",
    botId: "bot-1",
    operation: "create",
    prompt: "Review alerts",
    intervalMs: 60_000,
    status: "approved",
    createdAt: "2026-08-30T10:00:00.000Z",
    decidedAt: "2026-08-30T10:01:00.000Z",
  };
  const request = vi.fn(async ({ path }: { path: string }) => path.includes("decision") ? {
    proposal,
    event: {
      eventId: "event-1",
      provider: "fake",
      threadId: "bot-1",
      createdAt: "2026-08-30T10:01:00.000Z",
      type: "routine.proposal.resolved",
      proposal,
      raw: { source: "unexpected", payload: "must not cross the bridge" },
    },
    replayed: false,
    unexpected: "must not cross the bridge",
  } : path.includes("/bots/") ? {
    id: "routine-1",
    botId: "bot-1",
    prompt: "Review alerts",
    intervalMs: 60_000,
    lastRunAt: 0,
    unexpected: "must not cross the bridge",
  } : { ok: true, unexpected: "must not cross the bridge" });
  const { handlers } = registeredAuthority(request);
  const event = { senderFrame: { url: "http://127.0.0.1:8799/" } };

  await expect(handlers.get(ROUTINE_CHANNELS.delete)!(
    event,
    { routineId: "routine-1" },
  )).resolves.toEqual({ ok: true });
  await expect(handlers.get(ROUTINE_CHANNELS.create)!(
    event,
    { botId: "bot-1", prompt: "Review alerts", intervalMs: 60_000 },
  )).resolves.toEqual({ id: "routine-1", botId: "bot-1", prompt: "Review alerts", intervalMs: 60_000, lastRunAt: 0 });
  await expect(handlers.get(ROUTINE_CHANNELS.decide)!(
    event,
    { botId: "bot-1", proposalId: "proposal-1", decision: "approve" },
  )).resolves.toEqual({
    proposal,
    event: {
      eventId: "event-1",
      provider: "fake",
      threadId: "bot-1",
      createdAt: "2026-08-30T10:01:00.000Z",
      type: "routine.proposal.resolved",
      proposal,
    },
    replayed: false,
  });
});

test("preload bridge exposes only the three narrow routine mutations and no generic fetch", async () => {
  const invoke = vi.fn(async () => ({ ok: true }));
  const bridge = createRoutineBridge(invoke);

  expect(Object.keys(bridge).sort()).toEqual([
    "createRoutine",
    "decideRoutineProposal",
    "deleteRoutine",
  ]);
  expect(bridge).not.toHaveProperty("fetch");

  await bridge.createRoutine("bot-1", { prompt: "Review alerts", intervalMs: 60_000 });
  await bridge.deleteRoutine("routine-1");
  await bridge.decideRoutineProposal("bot-1", "proposal-1", "approve");

  expect(invoke.mock.calls).toEqual([
    [ROUTINE_CHANNELS.create, { botId: "bot-1", prompt: "Review alerts", intervalMs: 60_000 }],
    [ROUTINE_CHANNELS.delete, { routineId: "routine-1" }],
    [ROUTINE_CHANNELS.decide, { botId: "bot-1", proposalId: "proposal-1", decision: "approve" }],
  ]);
});

test.each([
  [ROUTINE_CHANNELS.create, { botId: "", prompt: "x", intervalMs: 60_000 }, "botId"],
  [ROUTINE_CHANNELS.create, { botId: "b", prompt: " ", intervalMs: 60_000 }, "prompt"],
  [ROUTINE_CHANNELS.create, { botId: "b", prompt: "x".repeat(20_001), intervalMs: 60_000 }, "prompt"],
  [ROUTINE_CHANNELS.create, { botId: "b", prompt: "x", intervalMs: 59_999 }, "intervalMs"],
  [ROUTINE_CHANNELS.create, { botId: "b", prompt: "x", intervalMs: Number.NaN }, "intervalMs"],
  [ROUTINE_CHANNELS.delete, { routineId: "" }, "routineId"],
  [ROUTINE_CHANNELS.decide, { botId: "b", proposalId: "", decision: "approve" }, "proposalId"],
  [ROUTINE_CHANNELS.decide, { botId: "b", proposalId: "p", decision: "later" }, "decision"],
] as const)("IPC channel %s rejects an invalid bounded payload", async (channel, payload, message) => {
  const { handlers, request } = registeredAuthority();
  await expect(handlers.get(channel)!({ senderFrame: { url: "http://127.0.0.1:8799/" } }, payload))
    .rejects.toThrow(message);
  expect(request).not.toHaveBeenCalled();
});

test("IPC rejects calls from a renderer outside the LocalFleet origin", async () => {
  const { handlers, request } = registeredAuthority();
  await expect(handlers.get(ROUTINE_CHANNELS.delete)!(
    { senderFrame: { url: "https://attacker.example/" } },
    { routineId: "routine-1" },
  )).rejects.toThrow("trusted LocalFleet renderer");
  expect(request).not.toHaveBeenCalled();
});

test("main-process requests put the UI bearer only in Authorization and return parsed JSON", async () => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }));
  const request = createRoutineHttpRequest("http://127.0.0.1:8799", "high-entropy-ui-secret", fetchImpl);

  await expect(request({ path: "/routines/routine-1", method: "DELETE" })).resolves.toEqual({ ok: true });
  expect(fetchImpl).toHaveBeenCalledWith("http://127.0.0.1:8799/routines/routine-1", {
    method: "DELETE",
    headers: { Authorization: "Bearer high-entropy-ui-secret" },
  });
  expect(JSON.stringify(fetchImpl.mock.calls)).not.toContain("?high-entropy-ui-secret");
});

test("main-process HTTP errors do not echo the bearer to the renderer", async () => {
  const fetchImpl = vi.fn(async () => new Response(
    JSON.stringify({ error: "bad high-entropy-ui-secret request" }),
    { status: 400, headers: { "Content-Type": "application/json" } },
  ));
  const request = createRoutineHttpRequest("http://127.0.0.1:8799", "high-entropy-ui-secret", fetchImpl);

  await expect(request({ path: "/routines/x", method: "DELETE" })).rejects.toThrow(
    "LocalFleet routine request failed (400)",
  );
});