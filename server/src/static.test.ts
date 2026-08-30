import { test, expect, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { openConfigStore } from "./config-store.ts";
import { openStore } from "./store.ts";
import { Registry } from "./harness/registry.ts";
import { EventBus } from "./harness/bus.ts";

let dir: string;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function rendererSourceHash(): string {
  const webRoot = resolve(repoRoot, "web");
  const files = [resolve(webRoot, "index.html")];
  const pending = [resolve(webRoot, "src")];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }

  const hash = createHash("sha256");
  for (const path of files.sort()) {
    hash.update(relative(webRoot, path).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return hash.digest("hex");
}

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

test("serves a renderer built from the current desktop-authority source", async () => {
  dir = mkdtempSync(join(tmpdir(), "lf-static-current-"));
  const bus = new EventBus();
  const reg = new Registry(bus);
  const store = openStore(dir);
  const config = openConfigStore(dir);
  const webDist = resolve(repoRoot, "supervisor/web-dist");
  const app = buildApp({ store, registry: reg, bus, config, webDist });
  await app.ready();

  try {
    const metadataResponse = await app.inject({ method: "GET", url: "/localfleet-build.json" });
    expect(metadataResponse.statusCode).toBe(200);
    const metadata = metadataResponse.json<{
      schemaVersion: number;
      sourceHash: string;
      entry: string;
      routineAuthority: string;
      sessionBootstrap: boolean;
      directRoutineMutation: boolean;
    }>();
    expect(metadata).toMatchObject({
      schemaVersion: 1,
      sourceHash: rendererSourceHash(),
      routineAuthority: "desktop-bridge",
      sessionBootstrap: false,
      directRoutineMutation: false,
    });

    const indexResponse = await app.inject({ method: "GET", url: "/" });
    expect(indexResponse.statusCode).toBe(200);
    expect(indexResponse.body).toContain(`/${metadata.entry}`);
    expect((await app.inject({ method: "GET", url: `/${metadata.entry}` })).statusCode).toBe(200);
  } finally {
    await app.close();
    store.close();
  }
});
