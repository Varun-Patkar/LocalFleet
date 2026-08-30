import { afterEach, expect, test, vi } from "vitest";
import type {
  RuntimeEvent,
  RuntimeEventListener,
  ProviderAdapter,
  ProviderInstance,
  ProviderDriver,
  DriverCreateInput,
  ModelCatalog,
} from "@localfleet/shared";
import { newId, newEventId } from "@localfleet/shared";
import { buildApp, runTurn } from "./app.ts";
import { openConfigStore } from "./config-store.ts";
import { openStore } from "./store.ts";
import { Registry } from "./harness/registry.ts";
import { EventBus } from "./harness/bus.ts";
import { fakeDriver } from "./drivers/fake.ts";
import { ghcpDriver } from "./drivers/ghcp.ts";
import { lmstudioDriver } from "./drivers/lmstudio.ts";
import { ContainerManager } from "./container/manager.ts";
import { setControl } from "./container/control.ts";
import { BotCapabilityAuthority } from "./bot-capabilities.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

/** A driver whose turns stay OPEN until `interruptTurn` settles them, so tests
 * can exercise steer (interrupt-then-resend) against a live turn. */
function steerableDriver(): { driver: ProviderDriver<Record<string, never>>; interrupts: () => number } {
  const models: ModelCatalog = { default: "s1", options: [{ id: "s1", label: "S" }] };
  let interrupts = 0;
  const build = (): ProviderAdapter => {
    const listeners = new Set<RuntimeEventListener>();
    const active = new Map<string, string>();
    const emit = (e: RuntimeEvent): void => {
      for (const l of [...listeners]) l(e);
    };
    const base = (threadId: string, turnId: string) => ({
      eventId: newEventId(),
      provider: "steerable",
      threadId,
      turnId,
      createdAt: new Date().toISOString(),
    });
    return {
      provider: "steerable",
      capabilities: { sessionModelSwitch: "unsupported" },
      async sendTurn(input) {
        const turnId = newId();
        active.set(input.threadId, turnId);
        emit({ ...base(input.threadId, turnId), type: "turn.started" });
        return { turnId }; // stays open until interrupted
      },
      async interruptTurn(threadId) {
        interrupts += 1;
        const turnId = active.get(threadId);
        if (turnId) {
          active.delete(threadId);
          emit({ ...base(threadId, turnId), type: "turn.completed", ok: false, stopReason: "interrupted" });
        }
      },
      async respondToRequest() {
        return "unavailable" as const;
      },
      hasSession: (t) => active.has(t),
      async stopAll() {
        active.clear();
      },
      onEvent(l) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
  };
  const driver: ProviderDriver<Record<string, never>> = {
    driverKind: "steerable",
    metadata: { displayName: "Steerable", supportsMultipleInstances: true, access: "custom" },
    decodeConfig: () => ({}),
    defaultConfig: () => ({}),
    models,
    async create(input: DriverCreateInput<Record<string, never>>): Promise<ProviderInstance> {
      const adapter = build();
      return {
        instanceId: input.instanceId,
        driverKind: "steerable",
        displayName: input.displayName,
        enabled: input.enabled,
        models,
        adapter,
        async snapshot() {
          return { state: "available", authenticated: true };
        },
        async dispose() {
          await adapter.stopAll();
        },
      };
    },
  };
  return { driver, interrupts: () => interrupts };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function freshApp() {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  registry.register(fakeDriver);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const app = buildApp({ store, registry, bus, config });
  cleanups.push(async () => {
    await app.close();
    store.close();
  });
  return { dir, bus, registry, store, config, app };
}

function freshAppWithoutFake() {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const app = buildApp({ store, registry, bus, config });
  cleanups.push(async () => {
    await app.close();
    store.close();
  });
  return { dir, bus, registry, store, config, app };
}

function freshInternalApp() {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  registry.register(fakeDriver);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const capabilities = new BotCapabilityAuthority();
  const internalTools = {
    capabilities,
    baseUrl: "http://127.0.0.1:8799",
    command: process.execPath,
    args: ["D:/absolute/internal-tools-mcp.mjs"],
  };
  const uiBearer = "test-desktop-ui-bearer-that-is-long-and-secret";
  const app = buildApp({ store, registry, bus, config, internalTools, uiBearer });
  cleanups.push(async () => {
    await app.close();
    store.close();
  });
  return { dir, bus, registry, store, config, app, internalTools, capabilities, uiBearer };
}

function internalHeaders(token: string) {
  return { authorization: `Bearer ${token}` };
}

function uiHeaders(uiBearer: string) {
  return { authorization: `Bearer ${uiBearer}` };
}

test("create bot then run a turn emits and persists the user message first", async () => {
  const { bus, store, app } = freshApp();
  const live: RuntimeEvent[] = [];
  bus.subscribe((event) => live.push(event));
  const bot = await app.inject({ method: "POST", url: "/bots", payload: { name: "B", engine: "fake" } });
  const id = bot.json().id;
  await app.inject({ method: "POST", url: `/threads/${id}/turns`, payload: { text: "hi" } });
  await new Promise((r) => setTimeout(r, 50));
  expect(live[0]).toMatchObject({
    type: "item.completed",
    itemType: "user_text",
    text: "hi",
    threadId: id,
  });
  expect(live.some((event) => event.type === "turn.completed" && event.threadId === id)).toBe(true);
  expect(store.readThread(id)[0]).toMatchObject({ itemType: "user_text", text: "hi" });
});

test("computer and control routes 404 for an unknown bot (M3)", async () => {
  const { dir, bus, registry, store, config } = freshApp();
  const containers = new ContainerManager(async () => ({ stdout: "" }), dir);
  const app = buildApp({ store, registry, bus, containers, config });
  const c = await app.inject({ method: "POST", url: "/bots/nope/computer" });
  expect(c.statusCode).toBe(404);
  const ctl = await app.inject({ method: "POST", url: "/bots/nope/computer/control", payload: { driver: "user" } });
  expect(ctl.statusCode).toBe(404);
});

test("engines endpoints describe engines and refresh an engine model catalog", async () => {
  const { registry, app } = freshApp();
  const refreshModels = vi.spyOn(registry, "refreshModels");

  const engines = await app.inject({ method: "GET", url: "/engines" });
  expect(engines.statusCode).toBe(200);
  expect(engines.json()).toEqual([
    expect.objectContaining({
      engine: "fake",
      displayName: "Fake",
      access: "custom",
      state: "available",
      authenticated: true,
      models: { default: "fake-1", options: [{ id: "fake-1", label: "Fake" }] },
    }),
  ]);

  const models = await app.inject({ method: "GET", url: "/engines/fake/models" });
  expect(models.statusCode).toBe(200);
  expect(models.json()).toEqual({ default: "fake-1", options: [{ id: "fake-1", label: "Fake" }] });
  expect(refreshModels).toHaveBeenCalledWith("fake");

  const unknown = await app.inject({ method: "GET", url: "/engines/nonexistent/models" });
  expect(unknown.statusCode).toBe(404);
  expect(unknown.json()).toEqual({ error: "engine not found" });
});

test("config endpoints redact secrets, persist updates, and reload only changed engines", async () => {
  const { dir, registry, config, app } = freshApp();
  const reloadEngines = vi.spyOn(registry, "reloadEngines").mockImplementation(async (engines) => {
    expect([...engines]).toEqual(["openai-remote"]);
    expect(readFileSync(join(dir, "config.json"), "utf8")).toContain("secret");
  });

  const initial = await app.inject({ method: "GET", url: "/config" });
  expect(initial.statusCode).toBe(200);
  expect(initial.json()).toEqual({
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "", apiKeyConfigured: false },
    defaults: {},
  });

  const response = await app.inject({
    method: "PUT",
    url: "/config",
    payload: {
      engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
    },
  });

  expect(response.statusCode).toBe(200);
  expect(response.body).not.toContain("secret");
  expect(response.json()).toEqual({
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "https://models.example/v1", apiKeyConfigured: true },
    defaults: {},
  });
  expect(config.read().engines.openaiCompat).toEqual({ url: "https://models.example/v1", apiKey: "secret" });
  expect(reloadEngines).toHaveBeenCalledOnce();
});

test("bot creation accepts registered fake engines and rejects unknown engines without persisting", async () => {
  const { app: fakeApp } = freshApp();
  const known = await fakeApp.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Planner", engine: "fake" },
  });
  expect(known.statusCode).toBe(200);
  expect(known.json()).toMatchObject({ name: "Planner", engine: "fake" });

  const { app: unknownApp, store } = freshAppWithoutFake();
  const rejected = await unknownApp.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Ghost", engine: "unregistered" },
  });
  expect(rejected.statusCode).toBe(400);
  expect(rejected.json()).toEqual({ error: "unknown engine" });
  expect(store.listBots()).toEqual([]);
});

test("bot creation applies the configured engine default only when no model is supplied", async () => {
  const { app, config } = freshApp();
  config.update({ defaults: { fake: "fake-1" } });

  const implicit = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Implicit", engine: "fake" },
  });
  expect(implicit.statusCode).toBe(200);
  expect(implicit.json()).toMatchObject({ model: "fake-1" });

  const blank = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Blank", engine: "fake", model: "" },
  });
  expect(blank.json()).toMatchObject({ model: "fake-1" });

  const explicit = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Explicit", engine: "fake", model: "chosen-model" },
  });
  expect(explicit.json()).toMatchObject({ model: "chosen-model" });
});

test("bot creation leaves the model unset when the engine has no configured default", async () => {
  const { app } = freshApp();
  const created = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Unset", engine: "fake" },
  });
  expect(created.json().model).toBeUndefined();
});

test("bot names are trimmed and accept ordinary international, emoji, and combining text", async () => {
  const { app } = freshApp();

  const international = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "  分析🙂 Cafe\u0301  ", engine: "fake" },
  });
  expect(international.statusCode).toBe(200);
  expect(international.json().name).toBe("分析🙂 Cafe\u0301");

  const exactBoundary = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "🙂".repeat(25), engine: "fake" },
  });
  expect(exactBoundary.statusCode).toBe(200);
  expect(Buffer.byteLength(exactBoundary.json().name, "utf8")).toBe(100);
});

test.each([
  { label: "blank", name: " \t\r\n ", error: "must not be empty" },
  { label: "over 100 UTF-8 bytes", name: "🙂".repeat(26), error: "at most 100 UTF-8 bytes" },
  { label: "lone surrogate", name: "bad\ud800name", error: "invalid Unicode" },
  { label: "newline", name: "bad\nname", error: "forbidden control" },
  { label: "NUL", name: "bad\0name", error: "forbidden control" },
  { label: "C1 control", name: "bad\u0085name", error: "forbidden control" },
  { label: "line separator", name: "bad\u2028name", error: "forbidden separator" },
  { label: "paragraph separator", name: "bad\u2029name", error: "forbidden separator" },
  { label: "bidi override", name: "bad\u202Ename", error: "forbidden bidi control" },
  { label: "bidi isolate", name: "bad\u2066name", error: "forbidden bidi control" },
])("bot creation rejects $label names with a useful 400", async ({ name, error }) => {
  const { app, store } = freshApp();
  const response = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name, engine: "fake" },
  });

  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain(error);
  expect(store.listBots()).toEqual([]);
});

test("a synchronously failed turn start revokes its freshly minted bot capability", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-capability-error-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  registry.register(ghcpDriver);
  const store = openStore(dir);
  cleanups.push(async () => { await registry.disposeAll(); store.close(); });
  const bot = store.createBot({ name: "Planner", engine: "ghcp" });
  const instance = await registry.ensureInstance("ghcp", bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn").mockRejectedValue(new Error("start failed"));
  const capabilities = new BotCapabilityAuthority();
  const internalTools = {
    capabilities,
    baseUrl: "http://127.0.0.1:8799",
    command: process.execPath,
    args: ["D:/absolute/internal-tools-mcp.mjs"],
  };

  await expect(runTurn({ store, registry, bus, internalTools }, bot.id, "plan it")).rejects.toThrow("start failed");
  const token = sendTurn.mock.calls[0][0].integrations?.agents?.env.LOCALFLEET_INTERNAL_TOKEN;
  expect(token).toBeTruthy();
  expect(capabilities.authorize(token)).toBeUndefined();
});

test("bot patch rejects an invalid explicit name without mutating the bot", async () => {
  const { app, store } = freshApp();
  const bot = store.createBot({ name: "Safe", engine: "fake" });

  const response = await app.inject({
    method: "PATCH",
    url: `/bots/${bot.id}`,
    payload: { name: "bad\u2029name", pinned: true },
  });

  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain("forbidden separator");
  expect(store.getBot(bot.id)).toEqual(bot);
});

test("duplicate derives a valid bounded name from a maximum-size source", async () => {
  const { app } = freshApp();
  const created = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "a".repeat(100), engine: "fake" },
  });

  const duplicate = await app.inject({ method: "POST", url: `/bots/${created.json().id}/duplicate` });

  expect(duplicate.statusCode).toBe(200);
  expect(duplicate.json().name).toBe("a".repeat(95) + " copy");
  expect(Buffer.byteLength(duplicate.json().name, "utf8")).toBe(100);
});

test("every turn composes the current bot name and private memory without stale cached identity", async () => {
  const { registry, store, bus } = freshApp();
  const bot = store.createBot({ name: "Scout", engine: "fake" });
  store.setBotMemory(bot.id, "Prefers concise updates.");
  const instance = await registry.ensureInstance("fake", bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn");

  await runTurn({ store, registry, bus }, bot.id, "first");
  store.updateBot(bot.id, { name: "Navigator" });
  store.setBotMemory(bot.id, "Prefers detailed checklists.");
  await runTurn({ store, registry, bus }, bot.id, "second");

  const firstSystem = sendTurn.mock.calls[0]?.[0].system;
  const secondSystem = sendTurn.mock.calls[1]?.[0].system;
  expect(firstSystem).toContain('current display name is "Scout"');
  expect(firstSystem).toContain("Prefers concise updates.");
  expect(secondSystem).toContain('current display name is "Navigator"');
  expect(secondSystem).toContain("Prefers detailed checklists.");
  expect(secondSystem).not.toContain("Prefers concise updates.");
});

test("each turn replays the prior conversation as transcript so the model keeps context", async () => {
  const { registry, store, bus } = freshApp();
  const bot = store.createBot({ name: "Scout", engine: "fake" });
  const instance = await registry.ensureInstance("fake", bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn");

  await runTurn({ store, registry, bus }, bot.id, "what is 2+3");
  await runTurn({ store, registry, bus }, bot.id, "add 4 to that");

  // The first turn has no history; the second replays user+assistant of the first.
  expect(sendTurn.mock.calls[0]?.[0].transcript).toBeUndefined();
  expect(sendTurn.mock.calls[1]?.[0].transcript).toEqual([
    { role: "user", text: "what is 2+3" },
    { role: "assistant", text: "hello" },
  ]);
  // The live message is never duplicated into its own transcript.
  expect(sendTurn.mock.calls[1]?.[0].text).toBe("add 4 to that");
});

test("steer interrupts the live turn then resends as a new turn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-steer-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  const { driver, interrupts } = steerableDriver();
  registry.register(driver);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const app = buildApp({ store, registry, bus, config });
  cleanups.push(async () => { await app.close(); store.close(); });
  const bot = store.createBot({ name: "S", engine: "steerable" });

  // Start a turn that stays open, then steer over it.
  await app.inject({ method: "POST", url: `/threads/${bot.id}/turns`, payload: { text: "first" } });
  const res = await app.inject({ method: "POST", url: `/threads/${bot.id}/steer`, payload: { text: "second" } });

  expect(res.statusCode).toBe(200);
  expect(interrupts()).toBe(1);
  const events = store.readThread(bot.id);
  const userTexts = events
    .filter((e): e is RuntimeEvent & { type: "item.completed"; itemType: "user_text"; text: string } =>
      e.type === "item.completed" && e.itemType === "user_text")
    .map((e) => e.text);
  expect(userTexts).toEqual(["first", "second"]);
  const interrupted = events.filter((e) => e.type === "turn.completed" && e.stopReason === "interrupted");
  expect(interrupted).toHaveLength(1);
});

test("steer with no live turn simply starts a turn without interrupting", async () => {
  const { app, store } = freshApp();
  const bot = store.createBot({ name: "Idle", engine: "fake" });

  const res = await app.inject({ method: "POST", url: `/threads/${bot.id}/steer`, payload: { text: "hello" } });

  expect(res.statusCode).toBe(200);
  expect(res.json().turnId).toBeTruthy();
  const events = store.readThread(bot.id);
  expect(events.some((e) => e.type === "item.completed" && e.itemType === "user_text")).toBe(true);
});

test("steer returns 404 for an unknown bot", async () => {
  const { app } = freshApp();
  const res = await app.inject({ method: "POST", url: `/threads/nope/steer`, payload: { text: "hi" } });
  expect(res.statusCode).toBe(404);
});

test("a vision model's turn carries uploaded images and records them on the user event", async () => {
  const { app, registry, store } = freshApp();
  const bot = store.createBot({ name: "Viz", engine: "fake", model: "gpt-4o" });
  const instance = await registry.ensureInstance("fake", bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn");
  const dataBase64 = Buffer.from("PNGDATA").toString("base64");

  const upload = await app.inject({
    method: "POST",
    url: `/threads/${bot.id}/attachments`,
    payload: { mimeType: "image/png", dataBase64 },
  });
  expect(upload.statusCode).toBe(200);
  const { id } = upload.json();

  await app.inject({
    method: "POST",
    url: `/threads/${bot.id}/turns`,
    payload: { text: "describe this", attachmentIds: [id] },
  });

  expect(sendTurn.mock.calls[0]?.[0].images).toEqual([{ mimeType: "image/png", dataBase64 }]);
  const userEvent = store
    .readThread(bot.id)
    .find((e) => e.type === "item.completed" && e.itemType === "user_text");
  expect(userEvent && "attachments" in userEvent ? userEvent.attachments : undefined).toEqual([
    { id, mimeType: "image/png" },
  ]);

  const fetched = await app.inject({ method: "GET", url: `/attachments/${id}` });
  expect(fetched.statusCode).toBe(200);
  expect(fetched.headers["content-type"]).toContain("image/png");
  expect(fetched.rawPayload.toString()).toBe("PNGDATA");
});

test("a text-only model never receives image bytes", async () => {
  const { app, registry, store } = freshApp();
  const bot = store.createBot({ name: "Txt", engine: "fake", model: "llama-3.1-8b-instruct" });
  const instance = await registry.ensureInstance("fake", bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn");

  const upload = await app.inject({
    method: "POST",
    url: `/threads/${bot.id}/attachments`,
    payload: { mimeType: "image/png", dataBase64: Buffer.from("x").toString("base64") },
  });
  const { id } = upload.json();
  await app.inject({
    method: "POST",
    url: `/threads/${bot.id}/turns`,
    payload: { text: "hi", attachmentIds: [id] },
  });

  expect(sendTurn.mock.calls[0]?.[0].images).toBeUndefined();
  const userEvent = store
    .readThread(bot.id)
    .find((e) => e.type === "item.completed" && e.itemType === "user_text");
  expect(userEvent && "attachments" in userEvent ? userEvent.attachments : undefined).toBeUndefined();
});

test("the attachment endpoint rejects non-image uploads", async () => {
  const { app, store } = freshApp();
  const bot = store.createBot({ name: "V", engine: "fake", model: "gpt-4o" });
  const res = await app.inject({
    method: "POST",
    url: `/threads/${bot.id}/attachments`,
    payload: { mimeType: "text/plain", dataBase64: Buffer.from("nope").toString("base64") },
  });
  expect(res.statusCode).toBe(400);
});

test.each([
  { engine: "fake", driver: fakeDriver, supportsLocalComputer: false },
  { engine: "lmstudio", driver: lmstudioDriver, supportsLocalComputer: false },
  { engine: "ghcp", driver: ghcpDriver, supportsLocalComputer: true },
])("controlled containers follow $engine local-computer capability", async ({
  engine,
  driver,
  supportsLocalComputer,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus, () => engine === "lmstudio" ? { url: "" } : {});
  registry.register(driver);
  const store = openStore(dir);
  cleanups.push(async () => {
    await registry.disposeAll();
    store.close();
  });
  const bot = store.createBot({ name: "Operator", engine });
  const containers = new ContainerManager(async () => ({ stdout: "" }), dir);
  await containers.ensureFor(bot.id);
  const instance = await registry.ensureInstance(engine, bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn").mockResolvedValue({ turnId: "turn-1" });

  setControl(bot.id, "bot");
  await runTurn({ store, registry, bus, containers }, bot.id, "use it");
  setControl(bot.id, "user");
  await runTurn({ store, registry, bus, containers }, bot.id, "do not use it");

  if (supportsLocalComputer) {
    expect(sendTurn.mock.calls[0]?.[0].system).toContain("perform immediate computer work");
    expect(sendTurn.mock.calls[0]?.[0].integrations?.localComputer).toBeDefined();
  } else {
    expect(sendTurn.mock.calls[0]?.[0].system).not.toContain("perform immediate computer work");
    expect(sendTurn.mock.calls[0]?.[0].integrations).toBeUndefined();
  }
  expect(sendTurn.mock.calls[1]?.[0].system).not.toContain("perform immediate computer work");
  expect(sendTurn.mock.calls[1]?.[0].integrations).toBeUndefined();
});

test.each([
  { engine: "fake", driver: fakeDriver, supportsAgentTools: false },
  { engine: "ghcp", driver: ghcpDriver, supportsAgentTools: true },
])("agent tools and identity claims follow $engine agentsMcp capability", async ({
  engine,
  driver,
  supportsAgentTools,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  tempDirs.push(dir);
  const bus = new EventBus();
  const registry = new Registry(bus);
  registry.register(driver);
  const store = openStore(dir);
  cleanups.push(async () => {
    await registry.disposeAll();
    store.close();
  });
  const bot = store.createBot({ name: "Planner", engine });
  const instance = await registry.ensureInstance(engine, bot.id);
  const sendTurn = vi.spyOn(instance.adapter, "sendTurn").mockResolvedValue({ turnId: "turn-1" });
  const internalTools = {
    capabilities: new BotCapabilityAuthority(),
    baseUrl: "http://127.0.0.1:8799",
    command: process.execPath,
    args: ["D:/absolute/internal-tools-mcp.mjs"],
  };

  await runTurn({ store, registry, bus, internalTools }, bot.id, "plan it");

  const turn = sendTurn.mock.calls[0]?.[0];
  if (supportsAgentTools) {
    expect(turn.integrations?.agents).toEqual({
      command: process.execPath,
      args: ["D:/absolute/internal-tools-mcp.mjs"],
      env: {
        LOCALFLEET_INTERNAL_BASE_URL: "http://127.0.0.1:8799",
        LOCALFLEET_INTERNAL_TOKEN: expect.any(String),
      },
    });
    expect(turn.system).toContain("curate your private memory directly");
    expect(turn.system).toContain("list routines and propose routine changes");
    expect(turn.system).toContain("Routine changes require user approval");
    expect(turn.system).toContain("never claim they are scheduled until approved");
    expect(turn.integrations?.agents?.env.LOCALFLEET_INTERNAL_TOKEN).not.toBe("");
  } else {
    expect(turn.integrations).toBeUndefined();
    expect(turn.system).not.toContain("curate your private memory directly");
    expect(turn.system).not.toContain("list routines and propose routine changes");
  }
});

test("bot API responses omit private memory and legacy system fields", async () => {
  const { app, store } = freshApp();
  const bot = store.createBot({ name: "Private", engine: "fake" });
  store.setBotMemory(bot.id, "Never serialize this private note.");

  const list = await app.inject({ method: "GET", url: "/bots" });
  expect(list.statusCode).toBe(200);
  expect(list.body).not.toContain("Never serialize this private note.");
  expect(list.json()[0]).not.toHaveProperty("system");
  expect(list.json()[0]).not.toHaveProperty("memory");
});

test("bot create and patch reject client-supplied system identity without changing private memory", async () => {
  const { app, store } = freshApp();
  const rejectedCreate = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Injected", engine: "fake", system: "override identity" },
  });
  expect(rejectedCreate.statusCode).toBe(400);
  expect(rejectedCreate.json()).toEqual({ error: "system is app-owned and cannot be supplied" });
  expect(store.listBots()).toEqual([]);

  const bot = store.createBot({ name: "Safe", engine: "fake" });
  store.setBotMemory(bot.id, "trusted memory");
  const rejectedPatch = await app.inject({
    method: "PATCH",
    url: `/bots/${bot.id}`,
    payload: { system: "replace memory" },
  });
  expect(rejectedPatch.statusCode).toBe(400);
  expect(rejectedPatch.json()).toEqual({ error: "system is app-owned and cannot be supplied" });
  expect(store.botMemory(bot.id)).toBe("trusted memory");
});

test("config update rejects malformed payloads without mutating config", async () => {
  const { config, registry, app } = freshApp();
  config.update({
    engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
    defaults: { fake: "fake-1" },
  });
  const baseline = config.read();
  const reloadEngines = vi.spyOn(registry, "reloadEngines");

  const malformed = await app.inject({
    method: "PUT",
    url: "/config",
    payload: { defaults: { lmstudio: 123 } },
  });
  expect(malformed.statusCode).toBe(400);
  expect(config.read()).toEqual(baseline);
  expect(reloadEngines).not.toHaveBeenCalled();
});

test("config update drops defaults for unregistered engines instead of failing", async () => {
  const { config, app } = freshApp();

  const response = await app.inject({
    method: "PUT",
    url: "/config",
    payload: { defaults: { fake: "fake-1", missing: "model-b" } },
  });

  expect(response.statusCode).toBe(200);
  expect(response.json().defaults).toEqual({ fake: "fake-1" });
  expect(config.read().defaults).toEqual({ fake: "fake-1" });
});

test("public config omits and purges defaults left by a removed provider", async () => {
  const { config, app } = freshAppWithoutFake();
  // "fake" is no longer registered: a persisted default from the removed provider.
  config.update({ defaults: { fake: "fake-1" } });

  const view = await app.inject({ method: "GET", url: "/config" });
  expect(view.statusCode).toBe(200);
  expect(view.json().defaults).toEqual({});

  const saved = await app.inject({
    method: "PUT",
    url: "/config",
    payload: {
      engines: {
        lmstudio: { url: "http://127.0.0.1:4321/v1" },
        openaiCompat: { url: "", apiKey: "" },
      },
      defaults: { fake: "fake-1" },
    },
  });

  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toEqual({
    lmstudio: { url: "http://127.0.0.1:4321/v1" },
    openaiCompat: { url: "", apiKeyConfigured: false },
    defaults: {},
  });
  expect(config.read().defaults).toEqual({});
});

test("bot routes patch allowlisted presentation fields, delete bots, and duplicate from source", async () => {
  const { app } = freshApp();
  const created = await app.inject({
    method: "POST",
    url: "/bots",
    payload: { name: "Planner", engine: "fake", model: "fake-1" },
  });
  const bot = created.json();

  const patched = await app.inject({
    method: "PATCH",
    url: `/bots/${bot.id}`,
    payload: {
      name: "Planner+",
      model: "fake-2",
      pinned: true,
      unread: true,
      hidden: true,
      engine: "ignored",
      id: "ignored",
      createdAt: "ignored",
    },
  });

  expect(patched.statusCode).toBe(200);
  expect(patched.json()).toEqual({
    id: bot.id,
    name: "Planner+",
    engine: "fake",
    model: "fake-2",
    createdAt: bot.createdAt,
    pinned: true,
    unread: true,
    hidden: true,
  });

  const duplicate = await app.inject({ method: "POST", url: `/bots/${bot.id}/duplicate` });
  expect(duplicate.statusCode).toBe(200);
  expect(duplicate.json()).toMatchObject({
    name: "Planner+ copy",
    engine: "fake",
    model: "fake-2",
    pinned: false,
    unread: false,
    hidden: false,
  });
  expect(duplicate.json().id).not.toBe(bot.id);

  const deleted = await app.inject({ method: "DELETE", url: `/bots/${bot.id}` });
  expect(deleted.statusCode).toBe(200);
  expect(deleted.json()).toEqual({ ok: true });

  const missingPatch = await app.inject({
    method: "PATCH",
    url: "/bots/nope",
    payload: { pinned: false },
  });
  expect(missingPatch.statusCode).toBe(404);

  const missingDelete = await app.inject({ method: "DELETE", url: "/bots/nope" });
  expect(missingDelete.statusCode).toBe(404);

  const missingDuplicate = await app.inject({ method: "POST", url: "/bots/nope/duplicate" });
  expect(missingDuplicate.statusCode).toBe(404);
});

test("duplicate rejects a stored bot whose engine is no longer registered", async () => {
  const { app, store } = freshAppWithoutFake();
  const source = store.createBot({
    name: "Planner",
    engine: "fake",
    model: "fake-1",
  });

  const duplicate = await app.inject({ method: "POST", url: `/bots/${source.id}/duplicate` });
  expect(duplicate.statusCode).toBe(400);
  expect(duplicate.json()).toEqual({ error: "unknown engine" });
  expect(store.listBots()).toEqual([source]);
});

test("internal endpoints are absent without config and hide bad or missing capabilities", async () => {
  const { app: disabled } = freshApp();
  const disabledResponse = await disabled.inject({ method: "GET", url: "/internal/bots/nope/memory" });
  expect(disabledResponse.statusCode).toBe(404);

  const { app, store, capabilities } = freshInternalApp();
  const bot = store.createBot({ name: "Private", engine: "fake" });
  store.setBotMemory(bot.id, "private fact");
  const token = capabilities.mint(bot.id);

  for (const authorization of [undefined, "Bearer wrong-token"]) {
    const response = await app.inject({
      method: "GET",
      url: "/internal/memory",
      headers: authorization ? { authorization } : {},
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "not found" });
    expect(response.body).not.toContain("private fact");
    expect(response.body).not.toContain(token);
  }
});

test("internal memory derives bot scope only from the capability and preserves the Store UTF-8 bound", async () => {
  const { app, store, capabilities } = freshInternalApp();
  const first = store.createBot({ name: "First", engine: "fake" });
  const second = store.createBot({ name: "Second", engine: "fake" });
  store.setBotMemory(second.id, "second-only");
  const firstToken = capabilities.mint(first.id);
  const secondToken = capabilities.mint(second.id);

  const crossRead = await app.inject({
    method: "GET",
    url: "/internal/memory",
    headers: internalHeaders(firstToken),
  });
  expect(crossRead.json()).toEqual({ memory: "" });

  const update = await app.inject({
    method: "PUT",
    url: "/internal/memory",
    headers: internalHeaders(firstToken),
    payload: { text: "first-only", botId: second.id },
  });
  expect(update.statusCode).toBe(200);
  expect(update.json()).toEqual({ memory: "first-only" });
  expect(store.botMemory(first.id)).toBe("first-only");
  expect(store.botMemory(second.id)).toBe("second-only");

  const secondRead = await app.inject({ method: "GET", url: "/internal/memory", headers: internalHeaders(secondToken) });
  expect(secondRead.json()).toEqual({ memory: "second-only" });

  const overflow = await app.inject({
    method: "PUT",
    url: "/internal/memory",
    headers: internalHeaders(firstToken),
    payload: { text: "é".repeat(8 * 1024 + 1) },
  });
  expect(overflow.statusCode).toBe(400);
  expect(overflow.json().error).toContain("16384 UTF-8 bytes");
  expect(store.botMemory(first.id)).toBe("first-only");
});

test("internal routine list and proposal actions derive scope only from distinct bot capabilities", async () => {
  const { app, store, capabilities } = freshInternalApp();
  const first = store.createBot({ name: "First", engine: "fake" });
  const second = store.createBot({ name: "Second", engine: "fake" });
  const firstRoutine = store.createRoutine({ botId: first.id, prompt: "First task", intervalMs: 60_000 });
  store.createRoutine({ botId: second.id, prompt: "Second secret", intervalMs: 120_000 });
  const firstToken = capabilities.mint(first.id);
  const secondToken = capabilities.mint(second.id);

  const listed = await app.inject({
    method: "GET",
    url: "/internal/routines",
    headers: internalHeaders(firstToken),
  });
  expect(listed.json()).toEqual([firstRoutine]);
  expect(listed.body).not.toContain("Second secret");

  const crossBot = await app.inject({
    method: "POST",
    url: "/internal/routine-proposals",
    headers: internalHeaders(secondToken),
    payload: { operation: "delete", targetRoutineId: firstRoutine.id, botId: first.id },
  });
  expect(crossBot.statusCode).toBe(404);
  expect(store.listRoutineProposals(second.id)).toEqual([]);

  const invalidCases = [
    { operation: "create", prompt: "", intervalMinutes: 1 },
    { operation: "create", prompt: "x", intervalMinutes: 0 },
    { operation: "create", prompt: "x".repeat(20_001), intervalMinutes: 1 },
    { operation: "run", prompt: "x", intervalMinutes: 1 },
  ];
  for (const payload of invalidCases) {
    const response = await app.inject({
      method: "POST",
      url: "/internal/routine-proposals",
      headers: internalHeaders(firstToken),
      payload,
    });
    expect(response.statusCode).toBe(400);
  }
});

test("internal proposal persists and emits a canonical event without changing routines", async () => {
  const { app, store, capabilities } = freshInternalApp();
  const bot = store.createBot({ name: "Planner", engine: "fake" });
  const token = capabilities.mint(bot.id);

  const response = await app.inject({
    method: "POST",
    url: "/internal/routine-proposals",
    headers: internalHeaders(token),
    payload: {
      operation: "create",
      prompt: "Review alerts",
      intervalMinutes: 15,
      reason: "Catch regressions",
    },
  });

  expect(response.statusCode).toBe(200);
  const proposal = response.json().proposal;
  expect(proposal).toMatchObject({
    botId: bot.id,
    operation: "create",
    prompt: "Review alerts",
    intervalMs: 900_000,
    reason: "Catch regressions",
    status: "pending",
  });
  expect(store.listRoutines(bot.id)).toEqual([]);
  expect(store.readThread(bot.id)).toContainEqual(expect.objectContaining({
    type: "routine.proposed",
    proposal,
  }));
});

test("user decisions enforce ownership, resolve once, and emit only after an atomic decision", async () => {
  const { app, store, uiBearer } = freshInternalApp();
  const headers = uiHeaders(uiBearer);
  const owner = store.createBot({ name: "Owner", engine: "fake" });
  const other = store.createBot({ name: "Other", engine: "fake" });
  const proposal = store.createRoutineProposal({
    botId: owner.id,
    operation: "create",
    prompt: "Review alerts",
    intervalMs: 60_000,
  });

  const invalid = await app.inject({
    method: "POST",
    url: `/bots/${owner.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "later" },
  });
  expect(invalid.statusCode).toBe(400);

  const crossBot = await app.inject({
    method: "POST",
    url: `/bots/${other.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "approve" },
  });
  expect(crossBot.statusCode).toBe(404);

  const approved = await app.inject({
    method: "POST",
    url: `/bots/${owner.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "approve" },
  });
  expect(approved.statusCode).toBe(200);
  expect(approved.json().proposal.status).toBe("approved");
  expect(store.listRoutines(owner.id)).toHaveLength(1);

  const replay = await app.inject({
    method: "POST",
    url: `/bots/${owner.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "approve" },
  });
  expect(replay.statusCode).toBe(200);
  expect(replay.json().replayed).toBe(true);
  expect(store.listRoutines(owner.id)).toHaveLength(1);

  const conflict = await app.inject({
    method: "POST",
    url: `/bots/${owner.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "reject" },
  });
  expect(conflict.statusCode).toBe(409);
  expect(store.readThread(owner.id).filter((event) => event.type === "routine.proposal.resolved"))
    .toHaveLength(1);
});

test("routine mutations and proposal decisions require renderer authority, not an agent capability", async () => {
  const { app, store, capabilities, uiBearer } = freshInternalApp();
  const bot = store.createBot({ name: "Planner", engine: "fake" });
  const routine = store.createRoutine({ botId: bot.id, prompt: "Existing", intervalMs: 60_000 });
  const proposal = store.createRoutineProposal({
    botId: bot.id,
    operation: "create",
    prompt: "Proposed",
    intervalMs: 120_000,
  });
  const agentToken = capabilities.mint(bot.id);

  for (const request of [
    { method: "POST", url: `/bots/${bot.id}/routines`, payload: { prompt: "Bypass", intervalMs: 1 } },
    { method: "DELETE", url: `/routines/${routine.id}` },
    { method: "POST", url: `/bots/${bot.id}/routine-proposals/${proposal.id}/decision`, payload: { decision: "approve" } },
  ] as const) {
    const unauthenticated = await app.inject(request);
    expect(unauthenticated.statusCode).toBe(403);
    const agentOnly = await app.inject({ ...request, headers: internalHeaders(agentToken) });
    expect(agentOnly.statusCode).toBe(403);
  }
  expect(store.listRoutines(bot.id)).toEqual([routine]);
  expect(store.getRoutineProposal(proposal.id)?.status).toBe("pending");

  const headers = uiHeaders(uiBearer);
  const created = await app.inject({
    method: "POST",
    url: `/bots/${bot.id}/routines`,
    headers,
    payload: { prompt: "Human", intervalMs: 180_000 },
  });
  expect(created.statusCode).toBe(200);
  const deleted = await app.inject({ method: "DELETE", url: `/routines/${routine.id}`, headers });
  expect(deleted.statusCode).toBe(200);
  const decided = await app.inject({
    method: "POST",
    url: `/bots/${bot.id}/routine-proposals/${proposal.id}/decision`,
    headers,
    payload: { decision: "reject" },
  });
  expect(decided.statusCode).toBe(200);
  expect(decided.json().proposal.status).toBe("rejected");
});

test("no HTTP endpoint bootstraps desktop authority or reveals its bearer", async () => {
  const { app, uiBearer } = freshInternalApp();

  for (const url of ["/session", "/", "/health", "/config", "/bots"]) {
    const response = await app.inject({ method: "GET", url });
    expect(response.body).not.toContain(uiBearer);
    expect(response.headers["set-cookie"]).toBeUndefined();
  }
  expect((await app.inject({ method: "GET", url: "/session" })).statusCode).toBe(404);
});

test("buildApp reconciles a committed pending outbox event without duplicate transcript entries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-outbox-"));
  tempDirs.push(dir);
  const store = openStore(dir);
  const bot = store.createBot({ name: "Planner", engine: "fake" });
  const committed = store.createRoutineProposal({
    botId: bot.id,
    operation: "create",
    prompt: "Survive crash",
    intervalMs: 60_000,
  });
  const bus = new EventBus();
  const emit = vi.spyOn(bus, "emit");
  const registry = new Registry(bus);
  registry.register(fakeDriver);
  const app = buildApp({ store, registry, bus, config: openConfigStore(dir) });
  cleanups.push(async () => { await app.close(); store.close(); });

  expect(emit).toHaveBeenCalledWith(committed.event);
  expect(store.pendingOutboxEvents()).toEqual([]);
  expect(store.readThread(bot.id).filter((event) => event.eventId === committed.event.eventId)).toHaveLength(1);

  store.appendEvent(bot.id, committed.event);
  expect(store.readThread(bot.id).filter((event) => event.eventId === committed.event.eventId)).toHaveLength(1);
});

test("an NDJSON append failure leaves the committed proposal pending for lossless reconciliation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-outbox-failure-"));
  tempDirs.push(dir);
  const store = openStore(dir);
  const bot = store.createBot({ name: "Planner", engine: "fake" });
  const firstBus = new EventBus();
  const registry = new Registry(firstBus);
  registry.register(fakeDriver);
  const capabilities = new BotCapabilityAuthority();
  const failingStore = Object.create(store) as typeof store;
  let injected = false;
  failingStore.appendEvent = (threadId, event) => {
    if (!injected && event.type === "routine.proposed") {
      injected = true;
      throw new Error("injected append failure");
    }
    store.appendEvent(threadId, event);
  };
  const internalTools = {
    capabilities,
    baseUrl: "http://127.0.0.1:8799",
    command: process.execPath,
    args: ["D:/absolute/internal-tools-mcp.mjs"],
  };
  const firstApp = buildApp({ store: failingStore, registry, bus: firstBus, config: openConfigStore(dir), internalTools });
  const token = capabilities.mint(bot.id);

  const failed = await firstApp.inject({
    method: "POST",
    url: "/internal/routine-proposals",
    headers: internalHeaders(token),
    payload: { operation: "create", prompt: "Durable", intervalMinutes: 1 },
  });
  expect(failed.statusCode).toBe(500);
  expect(store.listRoutineProposals(bot.id)).toHaveLength(1);
  expect(store.pendingOutboxEvents()).toHaveLength(1);
  await firstApp.close();

  const secondBus = new EventBus();
  const replay = vi.spyOn(secondBus, "emit");
  const secondApp = buildApp({ store, registry: new Registry(secondBus), bus: secondBus, config: openConfigStore(dir) });
  cleanups.push(async () => { await secondApp.close(); store.close(); });
  const event = replay.mock.calls.find(([candidate]) => candidate.type === "routine.proposed")?.[0];
  expect(event).toBeDefined();
  expect(store.pendingOutboxEvents()).toEqual([]);
  expect(store.readThread(bot.id).filter((candidate) => candidate.eventId === event!.eventId)).toHaveLength(1);
});
