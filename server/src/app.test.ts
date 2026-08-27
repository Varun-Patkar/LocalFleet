import { test, expect } from "vitest";
import { buildApp } from "./app.ts";
import { openStore } from "./store.ts";
import { Registry } from "./harness/registry.ts";
import { EventBus } from "./harness/bus.ts";
import { fakeDriver } from "./drivers/fake.ts";
import { ContainerManager } from "./container/manager.ts";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";

test("create bot then run a turn produces transcript", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  const bus = new EventBus();
  const reg = new Registry(bus); reg.register(fakeDriver);
  const store = openStore(dir);
  const app = buildApp({ store, registry: reg, bus });
  const bot = await app.inject({ method: "POST", url: "/bots", payload: { name: "B", engine: "fake" } });
  const id = bot.json().id;
  await app.inject({ method: "POST", url: `/threads/${id}/turns`, payload: { text: "hi" } });
  await new Promise((r) => setTimeout(r, 50));
  const t = await app.inject({ method: "GET", url: `/threads/${id}` });
  const types = t.json().map((e: any) => e.type);
  expect(types).toContain("turn.completed");
});

test("computer and control routes 404 for an unknown bot (M3)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  const bus = new EventBus();
  const reg = new Registry(bus); reg.register(fakeDriver);
  const store = openStore(dir);
  const containers = new ContainerManager(async () => ({ stdout: "" }), dir);
  const app = buildApp({ store, registry: reg, bus, containers });
  const c = await app.inject({ method: "POST", url: "/bots/nope/computer" });
  expect(c.statusCode).toBe(404);
  const ctl = await app.inject({ method: "POST", url: "/bots/nope/computer/control", payload: { driver: "user" } });
  expect(ctl.statusCode).toBe(404);
});
