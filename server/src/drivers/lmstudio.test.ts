import { test, expect } from "vitest";
import type { RuntimeEvent } from "@localfleet/shared";
import { createOpenAiCompatibleDriver, lmstudioDriver } from "./lmstudio.ts";
import { startFakeOpenAI } from "../testing/fake-openai.ts";

test("streams deltas from an openai-compatible endpoint", async () => {
  const fake = await startFakeOpenAI();
  const inst = await lmstudioDriver.create({
    instanceId: "b1", displayName: "B", environment: {}, enabled: true,
    config: { url: fake.url },
  });
  const deltas: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") deltas.push(e.delta); });
  await inst.adapter.sendTurn({ threadId: "b1", text: "hi" });
  await new Promise((r) => setTimeout(r, 100));
  expect(deltas.join("")).toBe("Hello world");
  await fake.close();
});

test("probes and refreshes live model catalog", async () => {
  const fake = await startFakeOpenAI({ models: ["alpha", "beta", "alpha"] });

  await expect(lmstudioDriver.probe?.({ url: fake.url }, {})).resolves.toEqual({
    state: "available",
    authenticated: true,
    billing: "metered",
  });
  await expect(lmstudioDriver.loadModels?.({ url: fake.url }, {})).resolves.toEqual({
    default: "alpha",
    options: [
      { id: "alpha", label: "alpha" },
      { id: "beta", label: "beta" },
    ],
  });

  await fake.close();
});

test("sends bearer auth to models and chat but never leaks api keys in errors", async () => {
  const fake = await startFakeOpenAI({
    expectedApiKey: "secret-token",
    failChat: { status: 401, body: "bad upstream secret-token" },
  });
  const driver = createOpenAiCompatibleDriver({
    driverKind: "openai-remote",
    displayName: "Remote OpenAI-compatible",
    defaultUrl: "",
  });
  const inst = await driver.create({
    instanceId: "remote-1",
    displayName: "Remote",
    environment: {},
    enabled: true,
    config: { url: fake.url, apiKey: "secret-token" },
  });

  await expect(driver.loadModels?.({ url: fake.url, apiKey: "secret-token" }, {})).resolves.toEqual({
    default: "local-model",
    options: [{ id: "local-model", label: "local-model" }],
  });
  await expect(inst.generateText?.("hi")).rejects.toThrow(/401/);
  await expect(inst.generateText?.("hi")).rejects.not.toThrow(/secret-token/);
  expect(fake.requests).toEqual([
    { path: "/v1/models", authorization: "Bearer secret-token" },
    { path: "/v1/models", authorization: "Bearer secret-token" },
    { path: "/v1/chat/completions", authorization: "Bearer secret-token" },
    { path: "/v1/chat/completions", authorization: "Bearer secret-token" },
  ]);

  await inst.dispose();
  await fake.close();
});

test("dispose settles an in-flight turn with exactly one interrupted completion", async () => {
  const fake = await startFakeOpenAI({ stallChat: true });
  const inst = await lmstudioDriver.create({
    instanceId: "b-inflight", displayName: "B", environment: {}, enabled: true,
    config: { url: fake.url },
  });

  const events: RuntimeEvent[] = [];
  inst.adapter.onEvent((event) => events.push(event));
  const streaming = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("timed out waiting for the first delta")), 5_000);
    const off = inst.adapter.onEvent((event) => {
      if (event.type === "content.delta") {
        clearTimeout(timeout);
        off();
        resolve();
      }
    });
  });

  await inst.adapter.sendTurn({ threadId: "b-inflight", text: "hi" });
  await streaming;

  await inst.dispose();
  const afterDispose = events.length;

  const completions = events.filter(
    (event): event is RuntimeEvent & { type: "turn.completed"; ok: boolean; stopReason?: string | null } =>
      event.type === "turn.completed",
  );
  expect(completions).toHaveLength(1);
  expect(completions[0].ok).toBe(false);
  expect(completions[0].stopReason).toBe("interrupted");
  expect(events.some((event) => event.type === "runtime.error")).toBe(false);
  expect(events).toHaveLength(afterDispose);

  await fake.close();
});
