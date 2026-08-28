import { test, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "./app.ts";
import { openConfigStore } from "./config-store.ts";
import { openStore } from "./store.ts";
import { Registry } from "./harness/registry.ts";
import { EventBus } from "./harness/bus.ts";

let dir: string;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

test("serves index.html from web-dist at /", async () => {
  dir = mkdtempSync(join(tmpdir(), "lf-static-"));
  const webDist = join(dir, "web-dist");
  mkdirSync(webDist, { recursive: true });
  writeFileSync(join(webDist, "index.html"), "<!doctype html><title>LocalFleet</title>");

  const bus = new EventBus();
  const reg = new Registry(bus);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const app = buildApp({ store, registry: reg, bus, config, webDist });
  await app.ready();

  const res = await app.inject({ method: "GET", url: "/" });
  expect(res.statusCode).toBe(200);
  store.close();
});
