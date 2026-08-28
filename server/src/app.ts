import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RuntimeEvent } from "@localfleet/shared";
import { newEventId } from "@localfleet/shared";
import type { Store } from "./store.ts";
import type { Registry } from "./harness/registry.ts";
import type { EventBus } from "./harness/bus.ts";
import type { ContainerManager } from "./container/manager.ts";
import { getControl, setControl, type ControlDriver } from "./container/control.ts";
import { computerIntegration } from "./container/computer-mcp.ts";

export interface AppDeps {
  store: Store;
  registry: Registry;
  bus: EventBus;
  containers?: ContainerManager;
  webDist?: string;
}

// Runs a single turn for a bot; shared by the HTTP route and the routine scheduler.
export async function runTurn(
  deps: Pick<AppDeps, "store" | "registry" | "bus" | "containers">,
  botId: string,
  text: string,
): Promise<{ turnId: string }> {
  const { store, registry, bus, containers } = deps;
  const bot = store.getBot(botId);
  if (!bot) throw new Error(`bot not found: ${botId}`);
  const instance = await registry.ensureInstance(bot.engine, botId);
  // Hand the bot its container "hands" only while the computer is running
  // for this bot AND the human hasn't taken the wheel.
  const info = containers?.get(botId);
  const withComputer = info && getControl(botId) === "bot";
  const userEvent: RuntimeEvent = {
    eventId: newEventId(),
    provider: bot.engine,
    providerInstanceId: botId,
    threadId: botId,
    createdAt: new Date().toISOString(),
    type: "item.completed",
    itemType: "user_text",
    text,
  };
  bus.emit(userEvent);
  const result = await instance.adapter.sendTurn({
    threadId: botId,
    text,
    system: bot.system,
    model: bot.model,
    ...(withComputer ? { integrations: { localComputer: computerIntegration(info) } } : {}),
  });
  return { turnId: result.turnId };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { store, registry, bus, containers } = deps;
  const app = Fastify();

  // Persist every runtime event to its thread transcript exactly once.
  bus.subscribe((e) => store.appendEvent(e.threadId, e));

  // Serve the built supervisor web bundle at / when it has been produced.
  const webDist = resolve(deps.webDist ?? resolve(process.cwd(), "supervisor/web-dist"));
  if (existsSync(webDist)) {
    app.register(fastifyStatic, { root: webDist });
  }

  app.get("/health", async () => ({ ok: true }));

  // Admin routes the supervisor calls during graceful shutdown, before it kills
  // the harness process.
  app.post("/admin/stop-turns", async () => {
    await registry.disposeAll();
    return { ok: true };
  });

  app.post("/admin/stop-containers", async () => {
    await containers?.stopAll();
    return { ok: true };
  });

  // The store writes synchronously (sqlite + ndjson append) so there is nothing
  // to flush; kept as a safe no-op so the supervisor cleanup step is uniform.
  app.post("/admin/flush", async () => ({ ok: true }));

  app.get("/bots", async () => store.listBots());

  app.post<{ Body: { name: string; engine: string; model?: string; system?: string } }>(
    "/bots",
    async (req) => {
      const { name, engine, model, system } = req.body;
      return store.createBot({ name, engine, model, system });
    },
  );

  app.post<{ Params: { botId: string }; Body: { text: string } }>(
    "/threads/:botId/turns",
    async (req, reply) => {
      const botId = req.params.botId;
      if (!store.getBot(botId)) return reply.code(404).send({ error: "bot not found" });
      return runTurn({ store, registry, bus, containers }, botId, req.body.text);
    },
  );

  app.post<{ Params: { botId: string } }>("/bots/:botId/computer", async (req, reply) => {
    if (!containers) return reply.code(500).send({ error: "containers unavailable" });
    if (!store.getBot(req.params.botId)) return reply.code(404).send({ error: "bot not found" });
    const info = await containers.ensureFor(req.params.botId);
    return { viewerUrl: `http://127.0.0.1:${info.viewerPort}` };
  });

  app.post<{ Params: { botId: string }; Body: { driver: ControlDriver } }>(
    "/bots/:botId/computer/control",
    async (req, reply) => {
      if (!store.getBot(req.params.botId)) return reply.code(404).send({ error: "bot not found" });
      const driver = req.body.driver;
      setControl(req.params.botId, driver);
      return { driver };
    },
  );

  app.get<{ Params: { botId: string } }>("/bots/:botId/routines", async (req) =>
    store.listRoutines(req.params.botId),
  );

  app.post<{ Params: { botId: string }; Body: { prompt: string; intervalMs: number } }>(
    "/bots/:botId/routines",
    async (req) =>
      store.createRoutine({
        botId: req.params.botId,
        prompt: req.body.prompt,
        intervalMs: req.body.intervalMs,
      }),
  );

  app.delete<{ Params: { id: string } }>("/routines/:id", async (req) => {
    store.deleteRoutine(req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { botId: string } }>("/threads/:botId", async (req) =>
    store.readThread(req.params.botId),
  );

  app.post<{
    Params: { botId: string; requestId: string };
    Body: { behavior: "allow" | "deny" | "answer"; message?: string };
  }>("/threads/:botId/requests/:requestId", async (req) => {
    const { botId, requestId } = req.params;
    const { behavior, message } = req.body;
    const outcome = await registry
      .getInstance(botId)
      ?.adapter.respondToRequest(botId, requestId, { behavior, message });
    return { outcome };
  });

  app.get("/events", (req, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    const unsubscribe = bus.subscribe((e: RuntimeEvent) => {
      reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    });
    req.raw.on("close", () => {
      unsubscribe();
    });
  });

  return app;
}
