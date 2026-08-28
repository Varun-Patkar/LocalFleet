import { afterEach, expect, test } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openConfigStore, DEFAULT_CONFIG } from "./config-store.ts";

let dir: string | undefined;
let configPath: string | undefined;

afterEach(() => {
  if (dir) {
    rmSync(dir, { recursive: true, force: true });
  }
  dir = undefined;
  configPath = undefined;
});

function freshStore() {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  configPath = join(dir, "config.json");
  return openConfigStore(dir);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("opens with default config on a fresh directory", () => {
  const store = freshStore();
  expect(store.read()).toEqual(DEFAULT_CONFIG);
  expect(store.publicView()).toEqual({
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "", apiKeyConfigured: false },
    defaults: {},
  });
});

test("persists secrets while redacting them from the public view", () => {
  const store = freshStore();

  store.update({
    engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
    defaults: { "openai-remote": "model-a" },
  });

  expect(store.publicView()).toEqual({
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "https://models.example/v1", apiKeyConfigured: true },
    defaults: { "openai-remote": "model-a" },
  });
  expect(readFileSync(configPath!, "utf8")).toContain("secret");
  expect(JSON.stringify(store.publicView())).not.toContain("secret");
});

test("survives reopen after a nested partial update", () => {
  const store = freshStore();

  store.update({
    engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
    defaults: { "openai-remote": "model-a" },
  });
  store.update({
    engines: { lmstudio: { url: "http://127.0.0.1:4321/v1" } },
  });

  expect(store.read()).toEqual({
    engines: {
      lmstudio: { url: "http://127.0.0.1:4321/v1" },
      openaiCompat: { url: "https://models.example/v1", apiKey: "secret" },
    },
    defaults: { "openai-remote": "model-a" },
  });

  const reopened = openConfigStore(dir!);
  expect(reopened.read()).toEqual({
    engines: {
      lmstudio: { url: "http://127.0.0.1:4321/v1" },
      openaiCompat: { url: "https://models.example/v1", apiKey: "secret" },
    },
    defaults: { "openai-remote": "model-a" },
  });
  expect(reopened.publicView()).toEqual({
    lmstudio: { url: "http://127.0.0.1:4321/v1" },
    openaiCompat: { url: "https://models.example/v1", apiKeyConfigured: true },
    defaults: { "openai-remote": "model-a" },
  });
});

test("keeps the remote api key when only the lmstudio url changes", () => {
  const store = freshStore();

  store.update({
    engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
  });
  store.update({
    engines: { lmstudio: { url: "http://127.0.0.1:4321/v1" } },
  });

  expect(store.read().engines.openaiCompat.apiKey).toBe("secret");
  expect(store.publicView().openaiCompat.apiKeyConfigured).toBe(true);
});

test("fails to open malformed config json and names the path", () => {
  const storeDir = mkdtempSync(join(tmpdir(), "lf-"));
  const path = join(storeDir, "config.json");
  writeFileSync(path, "{ not valid json", "utf8");

  expect(() => openConfigStore(storeDir)).toThrowError(new RegExp(escapeRegExp(path)));

  rmSync(storeDir, { recursive: true, force: true });
});

test("fails to open non-object config json and names the path", () => {
  const storeDir = mkdtempSync(join(tmpdir(), "lf-"));
  const path = join(storeDir, "config.json");
  writeFileSync(path, "null", "utf8");

  expect(() => openConfigStore(storeDir)).toThrowError(new RegExp(escapeRegExp(path)));

  rmSync(storeDir, { recursive: true, force: true });
});
