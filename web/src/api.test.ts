import { afterEach, expect, test, vi } from "vitest";
import { createRoutine, decideRoutineProposal, deleteRoutine, resetSessionForTests } from "./api.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  resetSessionForTests();
});

test("human routine mutations share a cached renderer session and send CSRF credentials", async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/session") return new Response(JSON.stringify({ csrfToken: "ui-secret" }), { status: 200 });
    if (url.includes("routine-proposals")) {
      return new Response(JSON.stringify({
        proposal: { id: "p1", botId: "b1", operation: "create", status: "approved", createdAt: "now", decidedAt: "now" },
        event: { eventId: "e1", provider: "fake", threadId: "b1", createdAt: "now", type: "routine.proposal.resolved", proposal: { id: "p1", botId: "b1", operation: "create", status: "approved", createdAt: "now", decidedAt: "now" } },
        replayed: false,
      }), { status: 200 });
    }
    if (init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }), { status: 200 });
    return new Response(JSON.stringify({ id: "r1", botId: "b1", prompt: "x", intervalMs: 1, lastRunAt: 0 }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);

  await createRoutine("b1", { prompt: "x", intervalMs: 1 });
  await deleteRoutine("r1");
  await decideRoutineProposal("b1", "p1", "approve");

  expect(fetchMock.mock.calls.filter(([url]) => url === "/session")).toHaveLength(1);
  for (const [, init] of fetchMock.mock.calls.slice(1)) {
    expect(init).toEqual(expect.objectContaining({ credentials: "same-origin" }));
    expect(new Headers(init?.headers).get("x-localfleet-csrf")).toBe("ui-secret");
  }
});
