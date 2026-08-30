import { afterEach, expect, test, vi } from "vitest";
import type { RuntimeEvent } from "@localfleet/shared";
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
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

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
