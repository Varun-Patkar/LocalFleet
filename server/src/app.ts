import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RuntimeEvent } from "@localfleet/shared";
import { newEventId, modelSupportsVision } from "@localfleet/shared";
import {
  type ConfigPatch,
  type ConfigStore,
} from "./config-store.ts";
import type { Store } from "./store.ts";
import type { Registry } from "./harness/registry.ts";
import type { EventBus } from "./harness/bus.ts";
import type { ContainerManager } from "./container/manager.ts";
import { getControl, setControl, type ControlDriver } from "./container/control.ts";
import { computerIntegration } from "./container/computer-mcp.ts";
import { composeBotIdentity } from "./bot-identity.ts";
import { duplicateBotName, normalizeBotName } from "./bot-name.ts";
import type { BotCapabilityAuthority } from "./bot-capabilities.ts";

export interface InternalToolsConfig {
  capabilities: BotCapabilityAuthority;
  baseUrl: string;
  command: string;
  args: string[];
}

export const INTERNAL_TOOLS_PROXY_PATH = fileURLToPath(new URL("./internal-tools-mcp.mjs", import.meta.url));

/** Upper bound for a single pasted/uploaded image, before base64 expansion. */
export const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;

export interface AppDeps {
  store: Store;
  registry: Registry;
  bus: EventBus;
  config: ConfigStore;
  containers?: ContainerManager;
  internalTools?: InternalToolsConfig;
  webDist?: string;
  uiBearer?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function badRequest(message: string): Error & { statusCode: 400 } {
  const error = new Error(message) as Error & { statusCode: 400 };
  error.statusCode = 400;
  return error;
}

const MAX_ROUTINE_PROMPT_BYTES = 20_000;
const MAX_ROUTINE_REASON_BYTES = 2_000;
const MAX_INTERVAL_MINUTES = 525_600;

function bearerToken(authorization: string | undefined): string | undefined {
  return authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
}

function secretMatches(expected: string, supplied: string | undefined): boolean {
  const expectedHash = createHash("sha256").update(expected).digest();
  const suppliedHash = createHash("sha256").update(supplied ?? "").digest();
  return timingSafeEqual(expectedHash, suppliedHash);
}

function boundedString(value: unknown, label: string, maxBytes: number, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw badRequest(`${label} must be a string`);
  const normalized = value.trim();
  if (required && normalized.length === 0) throw badRequest(`${label} must not be empty`);
  if (Buffer.byteLength(normalized, "utf8") > maxBytes) {
    throw badRequest(`${label} must be at most ${maxBytes} UTF-8 bytes`);
  }
  return normalized || undefined;
}

function intervalMsFromMinutes(value: unknown, required: boolean): number | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > MAX_INTERVAL_MINUTES) {
    throw badRequest(`intervalMinutes must be between 1 and ${MAX_INTERVAL_MINUTES}`);
  }
  return Math.round(value * 60_000);
}

type BotPatch = Partial<Pick<Store["getBot"] extends (...args: any[]) => infer Result ? NonNullable<Result> : never,
  "name" | "model" | "pinned" | "unread" | "hidden">>;

function validateBotPatch(payload: unknown): BotPatch {
  if (!isRecord(payload)) {
    throw badRequest("bot update payload must be an object");
  }

  if (Object.hasOwn(payload, "name") && typeof payload.name !== "string") {
    throw badRequest("bot name must be a string");
  }

  return {
    ...(typeof payload.name === "string" ? { name: normalizeBotName(payload.name) } : {}),
    ...(typeof payload.model === "string" || payload.model === null ? { model: payload.model ?? undefined } : {}),
    ...(typeof payload.pinned === "boolean" ? { pinned: payload.pinned } : {}),
    ...(typeof payload.unread === "boolean" ? { unread: payload.unread } : {}),
    ...(typeof payload.hidden === "boolean" ? { hidden: payload.hidden } : {}),
  };
}

function validateConfigPatch(payload: unknown, registry: Registry): ConfigPatch {
  if (!isRecord(payload)) {
    throw badRequest("config update payload must be an object");
  }

  const patch: ConfigPatch = {};

  if (payload.engines !== undefined) {
    if (!isRecord(payload.engines)) {
      throw badRequest("engines must be an object");
    }

    const enginesPatch: NonNullable<ConfigPatch["engines"]> = {};

    if (payload.engines.lmstudio !== undefined) {
      if (!isRecord(payload.engines.lmstudio)) {
        throw badRequest("engines.lmstudio must be an object");
      }
      if (payload.engines.lmstudio.url !== undefined && typeof payload.engines.lmstudio.url !== "string") {
        throw badRequest("engines.lmstudio.url must be a string");
      }
      enginesPatch.lmstudio = {};
      if (payload.engines.lmstudio.url !== undefined) {
        enginesPatch.lmstudio.url = payload.engines.lmstudio.url;
      }
    }

    if (payload.engines.openaiCompat !== undefined) {
      if (!isRecord(payload.engines.openaiCompat)) {
        throw badRequest("engines.openaiCompat must be an object");
      }
      if (
        payload.engines.openaiCompat.url !== undefined
        && typeof payload.engines.openaiCompat.url !== "string"
      ) {
        throw badRequest("engines.openaiCompat.url must be a string");
      }
      if (
        payload.engines.openaiCompat.apiKey !== undefined
        && typeof payload.engines.openaiCompat.apiKey !== "string"
      ) {
        throw badRequest("engines.openaiCompat.apiKey must be a string");
      }
      enginesPatch.openaiCompat = {};
      if (payload.engines.openaiCompat.url !== undefined) {
        enginesPatch.openaiCompat.url = payload.engines.openaiCompat.url;
      }
      if (payload.engines.openaiCompat.apiKey !== undefined) {
        enginesPatch.openaiCompat.apiKey = payload.engines.openaiCompat.apiKey;
      }
    }

    patch.engines = enginesPatch;
  }

  if (payload.defaults !== undefined) {
    if (!isRecord(payload.defaults)) {
      throw badRequest("defaults must be an object");
    }
    const defaults: Record<string, string> = {};
    for (const [engine, model] of Object.entries(payload.defaults)) {
      if (typeof model !== "string") {
        throw badRequest(`defaults.${engine} must be a string`);
      }
      // Defaults left behind by a removed provider are dropped, not rejected,
      // so Settings can still save after an engine disappears.
      if (registry.hasEngine(engine)) {
        defaults[engine] = model;
      }
    }
    patch.defaults = defaults;
  }

  return patch;
}

function registeredDefaults(defaults: Record<string, string>, registry: Registry): Record<string, string> {
  return Object.fromEntries(Object.entries(defaults).filter(([engine]) => registry.hasEngine(engine)));
}

function publicConfigView(config: ConfigStore, registry: Registry) {
  const view = config.publicView();
  return { ...view, defaults: registeredDefaults(view.defaults, registry) };
}

function changedEngineKinds(current: ReturnType<ConfigStore["read"]>, patch: ConfigPatch): Set<string> {
  const changed = new Set<string>();
  if (patch.engines?.lmstudio?.url !== undefined && patch.engines.lmstudio.url !== current.engines.lmstudio.url) {
    changed.add("lmstudio");
  }
  if (
    patch.engines?.openaiCompat?.url !== undefined
    && patch.engines.openaiCompat.url !== current.engines.openaiCompat.url
  ) {
    changed.add("openai-remote");
  }
  if (
    patch.engines?.openaiCompat?.apiKey !== undefined
    && patch.engines.openaiCompat.apiKey !== current.engines.openaiCompat.apiKey
  ) {
    changed.add("openai-remote");
  }
  return changed;
}

/** Flatten a thread's completed user/assistant items into the transcript the
 * drivers replay. Read BEFORE the current user event is emitted so the live
 * message is not duplicated into its own history. */
export function buildTranscript(
  events: RuntimeEvent[],
): Array<{ role: "user" | "assistant"; text: string }> {
  const transcript: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const e of events) {
    if (e.type !== "item.completed") continue;
    if (e.itemType === "user_text") transcript.push({ role: "user", text: e.text });
    else if (e.itemType === "assistant_text") transcript.push({ role: "assistant", text: e.text });
  }
  return transcript;
}

// Runs a single turn for a bot; shared by the HTTP route and the routine scheduler.
export async function runTurn(
  deps: Pick<AppDeps, "store" | "registry" | "bus" | "containers" | "internalTools">,
  botId: string,
  text: string,
  attachmentIds: string[] = [],
): Promise<{ turnId: string }> {
  const { store, registry, bus, containers, internalTools } = deps;
  const bot = store.getBot(botId);
  if (!bot) throw new Error(`bot not found: ${botId}`);
  const instance = await registry.ensureInstance(bot.engine, botId);
  // Snapshot prior turns before the current user event lands in the log.
  const transcript = buildTranscript(store.readThread(botId));
  // Load attachments only for vision-capable models; a text model must never
  // be handed image bytes it will choke on.
  const vision = modelSupportsVision(bot.model);
  const loaded = vision
    ? attachmentIds
        .map((id) => ({ id, blob: store.getAttachment(id) }))
        .filter((a): a is { id: string; blob: { bytes: Buffer; mimeType: string } } => a.blob !== undefined)
    : [];
  const attachments = loaded.map((a) => ({ id: a.id, mimeType: a.blob.mimeType }));
  const images = loaded.map((a) => ({
    mimeType: a.blob.mimeType,
    dataBase64: a.blob.bytes.toString("base64"),
  }));
  // Hand the bot its container "hands" only while the computer is running
  // for this bot, the human hasn't taken the wheel, AND the selected adapter
  // can actually mount the local computer MCP integration.
  const info = containers?.get(botId);
  const withComputer = info
    && getControl(botId) === "bot"
    && instance.adapter.capabilities.localComputerMcp === true;
  const withAgentTools = internalTools !== undefined
    && instance.adapter.capabilities.agentsMcp === true;
  const capability = withAgentTools ? internalTools.capabilities.mint(botId) : undefined;
  const integrations = withComputer || withAgentTools
    ? {
        ...(withComputer ? { localComputer: computerIntegration(info) } : {}),
        ...(withAgentTools ? {
          agents: {
            command: internalTools.command,
            args: internalTools.args,
            env: {
              LOCALFLEET_INTERNAL_BASE_URL: internalTools.baseUrl,
              LOCALFLEET_INTERNAL_TOKEN: capability!,
            },
          },
        } : {}),
      }
    : undefined;
  const userEvent: RuntimeEvent = {
    eventId: newEventId(),
    provider: bot.engine,
    providerInstanceId: botId,
    threadId: botId,
    createdAt: new Date().toISOString(),
    type: "item.completed",
    itemType: "user_text",
    text,
    ...(attachments.length ? { attachments } : {}),
  };
  bus.emit(userEvent);
  try {
    const result = await instance.adapter.sendTurn({
      threadId: botId,
      text,
      ...(transcript.length ? { transcript } : {}),
      ...(images.length ? { images } : {}),
      system: composeBotIdentity({
        displayName: bot.name,
        memory: store.botMemory(botId),
        capabilities: {
          localComputer: integrations?.localComputer !== undefined,
          routines: integrations?.agents !== undefined,
        },
      }),
      model: bot.model,
      ...(integrations ? { integrations } : {}),
    });
    return { turnId: result.turnId };
  } catch (error) {
    if (capability) internalTools?.capabilities.revokeBot(botId);
    throw error;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { store, registry, bus, config, containers, internalTools } = deps;
  const app = Fastify();
  const uiBearer = deps.uiBearer ?? randomBytes(32).toString("base64url");
  const requireUiAuthority = async (req: { headers: Record<string, string | string[] | undefined> }, reply: any) => {
    if (!secretMatches(uiBearer, bearerToken(
      typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
    ))) {
      return reply.code(403).send({ error: "renderer authority required" });
    }
  };

  // Persist every runtime event to its thread transcript exactly once.
  // Also track which threads have a live turn so `/steer` can interrupt the
  // running turn and wait for it to settle before resending.
  const activeTurns = new Set<string>();
  const idleWaiters = new Map<string, Array<() => void>>();
  const wakeIdle = (threadId: string): void => {
    const waiters = idleWaiters.get(threadId);
    if (!waiters) return;
    idleWaiters.delete(threadId);
    for (const wake of waiters) wake();
  };
  const waitForIdle = (threadId: string, timeoutMs = 15_000): Promise<void> => {
    if (!activeTurns.has(threadId)) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(), timeoutMs);
      const list = idleWaiters.get(threadId) ?? [];
      list.push(() => {
        clearTimeout(timer);
        resolve();
      });
      idleWaiters.set(threadId, list);
    });
  };
  bus.subscribe((e) => {
    store.appendEvent(e.threadId, e);
    if (e.type === "turn.started") activeTurns.add(e.threadId);
    if (e.type === "turn.completed") {
      activeTurns.delete(e.threadId);
      wakeIdle(e.threadId);
    }
    if (e.type === "turn.completed" || e.type === "runtime.error") {
      internalTools?.capabilities.revokeBot(e.threadId);
    }
  });
  const publishOutboxEvent = (event: RuntimeEvent): void => {
    bus.emit(event);
    store.markOutboxDelivered(event.eventId);
  };
  for (const event of store.pendingOutboxEvents()) {
    try {
      publishOutboxEvent(event);
    } catch {
      // Keep the row pending. A later startup or same-decision replay repairs it.
    }
  }
  app.addHook("onClose", async () => internalTools?.capabilities.revokeAll());

  // Serve the built supervisor web bundle at / when it has been produced.
  const webDist = resolve(deps.webDist ?? resolve(process.cwd(), "supervisor/web-dist"));
  if (existsSync(webDist)) {
    app.register(fastifyStatic, { root: webDist });
  }

  app.get("/health", async () => ({ ok: true }));

  if (internalTools) {
    app.addHook("preHandler", async (req, reply) => {
      if (!req.url.startsWith("/internal/")) return;
      if (!internalTools.capabilities.authorize(bearerToken(req.headers.authorization))) {
        return reply.code(404).send({ error: "not found" });
      }
    });

    const authorizedBotId = (authorization: string | undefined): string =>
      internalTools.capabilities.authorize(bearerToken(authorization))!.botId;

    app.get("/internal/memory", async (req, reply) => {
      const botId = authorizedBotId(req.headers.authorization);
      if (!store.getBot(botId)) return reply.code(404).send({ error: "not found" });
      return { memory: store.botMemory(botId) };
    });

    app.put<{ Body: unknown }>(
      "/internal/memory",
      async (req, reply) => {
        const botId = authorizedBotId(req.headers.authorization);
        if (!store.getBot(botId)) return reply.code(404).send({ error: "not found" });
        if (!isRecord(req.body) || typeof req.body.text !== "string") {
          return reply.code(400).send({ error: "text must be a string" });
        }
        try {
          return { memory: store.setBotMemory(botId, req.body.text) };
        } catch (error) {
          return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    );

    app.get("/internal/routines", async (req, reply) => {
      const botId = authorizedBotId(req.headers.authorization);
      if (!store.getBot(botId)) return reply.code(404).send({ error: "not found" });
      return store.listRoutines(botId);
    });

    app.post<{ Body: unknown }>(
      "/internal/routine-proposals",
      async (req, reply) => {
        const botId = authorizedBotId(req.headers.authorization);
        const bot = store.getBot(botId);
        if (!bot) return reply.code(404).send({ error: "not found" });
        try {
          if (!isRecord(req.body)) throw badRequest("proposal payload must be an object");
          const operation = req.body.operation;
          if (operation !== "create" && operation !== "update" && operation !== "delete") {
            throw badRequest("operation must be create, update, or delete");
          }
          const targetRoutineId = operation === "create"
            ? undefined
            : boundedString(req.body.targetRoutineId, "targetRoutineId", 200, true);
          const target = targetRoutineId
            ? store.listRoutines(botId).find((routine) => routine.id === targetRoutineId)
            : undefined;
          if (operation !== "create" && !target) return reply.code(404).send({ error: "not found" });

          const suppliedPrompt = boundedString(
            req.body.prompt,
            "prompt",
            MAX_ROUTINE_PROMPT_BYTES,
            operation === "create",
          );
          const suppliedIntervalMs = intervalMsFromMinutes(
            req.body.intervalMinutes,
            operation === "create",
          );
          if (operation === "update" && suppliedPrompt === undefined && suppliedIntervalMs === undefined) {
            throw badRequest("an update must supply prompt or intervalMinutes");
          }
          const committed = store.createRoutineProposal({
            botId,
            operation,
            targetRoutineId,
            prompt: suppliedPrompt ?? target?.prompt,
            intervalMs: suppliedIntervalMs ?? target?.intervalMs,
            reason: boundedString(req.body.reason, "reason", MAX_ROUTINE_REASON_BYTES, false),
          });
          publishOutboxEvent(committed.event);
          return { proposal: committed.proposal };
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode === 400) {
            return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
          }
          throw error;
        }
      },
    );
  }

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

  app.get("/engines", async () => registry.describeEngines());

  app.get<{ Params: { engine: string } }>("/engines/:engine/models", async (req, reply) => {
    try {
      return await registry.refreshModels(req.params.engine);
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404) {
        return reply.code(404).send({ error: "engine not found" });
      }
      throw error;
    }
  });

  app.get("/config", async () => publicConfigView(config, registry));

  app.put<{ Body: unknown }>("/config", async (req, reply) => {
    try {
      const current = config.read();
      const patch = validateConfigPatch(req.body, registry);
      const changed = changedEngineKinds(current, patch);
      if (patch.defaults) {
        // Merge onto the stored map, then let the store authoritatively replace it
        // so defaults for unregistered engines are purged from disk.
        patch.defaults = registeredDefaults({ ...current.defaults, ...patch.defaults }, registry);
      }
      config.update(patch);
      await registry.reloadEngines(changed);
      return publicConfigView(config, registry);
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 400 || statusCode === 404) {
        return reply.code(statusCode).send({ error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    }
  });

  app.get("/bots", async () => store.listBots());

  app.post<{ Body: { name: string; engine: string; model?: string } }>(
    "/bots",
    async (req, reply) => {
      if (isRecord(req.body) && Object.hasOwn(req.body, "system")) {
        return reply.code(400).send({ error: "system is app-owned and cannot be supplied" });
      }
      const { name, engine, model } = req.body;
      let normalizedName: string;
      try {
        normalizedName = normalizeBotName(name);
      } catch (error) {
        return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
      }
      if (!registry.hasEngine(engine)) {
        return reply.code(400).send({ error: "unknown engine" });
      }
      // An omitted model falls back to the engine default from Settings.
      const resolvedModel = model || config.read().defaults[engine] || undefined;
      return store.createBot({ name: normalizedName, engine, model: resolvedModel });
    },
  );

  app.patch<{ Params: { botId: string }; Body: unknown }>("/bots/:botId", async (req, reply) => {
    const current = store.getBot(req.params.botId);
    if (!current) return reply.code(404).send({ error: "bot not found" });
    if (isRecord(req.body) && Object.hasOwn(req.body, "system")) {
      return reply.code(400).send({ error: "system is app-owned and cannot be supplied" });
    }
    try {
      const patch = validateBotPatch(req.body);
      return store.updateBot(req.params.botId, patch);
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 400) {
        return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    }
  });

  app.delete<{ Params: { botId: string } }>("/bots/:botId", async (req, reply) => {
    if (!store.deleteBot(req.params.botId)) {
      return reply.code(404).send({ error: "bot not found" });
    }
    return { ok: true };
  });

  app.post<{
    Params: { botId: string; proposalId: string };
    Body: unknown;
  }>("/bots/:botId/routine-proposals/:proposalId/decision", { preHandler: requireUiAuthority }, async (req, reply) => {
    const { botId, proposalId } = req.params;
    const bot = store.getBot(botId);
    if (!bot) return reply.code(404).send({ error: "bot not found" });
    if (!isRecord(req.body) || (req.body.decision !== "approve" && req.body.decision !== "reject")) {
      return reply.code(400).send({ error: "decision must be approve or reject" });
    }
    const existing = store.getRoutineProposal(proposalId);
    if (!existing || existing.botId !== botId) {
      return reply.code(404).send({ error: "routine proposal not found" });
    }
    try {
      const result = store.decideRoutineProposal(
        botId,
        proposalId,
        req.body.decision === "approve" ? "approved" : "rejected",
      );
      publishOutboxEvent(result.event);
      return result;
    } catch (error) {
      if (error instanceof Error && error.message.includes("conflicts")) {
        return reply.code(409).send({ error: error.message });
      }
      if (error instanceof Error && error.message.includes("not found")) {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post<{ Params: { botId: string } }>("/bots/:botId/duplicate", async (req, reply) => {
    const source = store.getBot(req.params.botId);
    if (!source) return reply.code(404).send({ error: "bot not found" });
    if (!registry.hasEngine(source.engine)) {
      return reply.code(400).send({ error: "unknown engine" });
    }
    return store.createBot({
      name: duplicateBotName(source.name),
      engine: source.engine,
      model: source.model,
    });
  });

  app.post<{ Params: { botId: string }; Body: { text: string; attachmentIds?: string[] } }>(
    "/threads/:botId/turns",
    async (req, reply) => {
      const botId = req.params.botId;
      if (!store.getBot(botId)) return reply.code(404).send({ error: "bot not found" });
      return runTurn({ store, registry, bus, containers, internalTools }, botId, req.body.text, req.body.attachmentIds);
    },
  );

  // Store a pasted/uploaded image as a blob and return its id. The composer
  // uploads first, then references the id when it sends the turn.
  app.post<{ Params: { botId: string }; Body: { mimeType?: string; dataBase64?: string } }>(
    "/threads/:botId/attachments",
    async (req, reply) => {
      const botId = req.params.botId;
      if (!store.getBot(botId)) return reply.code(404).send({ error: "bot not found" });
      const mimeType = req.body.mimeType;
      const dataBase64 = req.body.dataBase64;
      if (!mimeType || !mimeType.startsWith("image/") || typeof dataBase64 !== "string" || dataBase64.length === 0) {
        return reply.code(400).send({ error: "expected an image mimeType and base64 data" });
      }
      const bytes = Buffer.from(dataBase64, "base64");
      if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
        return reply.code(400).send({ error: "image is empty or exceeds the size limit" });
      }
      return store.putAttachment({ bytes, mimeType });
    },
  );

  app.get<{ Params: { id: string } }>("/attachments/:id", async (req, reply) => {
    const blob = store.getAttachment(req.params.id);
    if (!blob) return reply.code(404).send({ error: "attachment not found" });
    return reply.header("Content-Type", blob.mimeType).send(blob.bytes);
  });

  // Steer: interrupt the live turn (if any), wait for it to settle, then send
  // the new message as a fresh turn. Prior turns are replayed as transcript, so
  // context — including the interrupted answer — is preserved.
  app.post<{ Params: { botId: string }; Body: { text: string; attachmentIds?: string[] } }>(
    "/threads/:botId/steer",
    async (req, reply) => {
      const botId = req.params.botId;
      if (!store.getBot(botId)) return reply.code(404).send({ error: "bot not found" });
      const instance = registry.getInstance(botId);
      if (instance && activeTurns.has(botId)) {
        await instance.adapter.interruptTurn(botId);
        await waitForIdle(botId);
      }
      return runTurn({ store, registry, bus, containers, internalTools }, botId, req.body.text, req.body.attachmentIds);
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
    { preHandler: requireUiAuthority },
    async (req) =>
      store.createRoutine({
        botId: req.params.botId,
        prompt: req.body.prompt,
        intervalMs: req.body.intervalMs,
      }),
  );

  app.delete<{ Params: { id: string } }>("/routines/:id", { preHandler: requireUiAuthority }, async (req) => {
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
