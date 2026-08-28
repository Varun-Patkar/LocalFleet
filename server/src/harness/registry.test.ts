import { test, expect } from "vitest";
import type { RuntimeEvent } from "@localfleet/shared";
import { Registry } from "./registry.ts";
import { fakeDriver } from "../drivers/fake.ts";
import { ghcpDriver } from "../drivers/ghcp.ts";
import { lmstudioDriver } from "../drivers/lmstudio.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";
import { startFakeOpenAI } from "../testing/fake-openai.ts";
import { EventBus } from "./bus.ts";

test("registers driver and creates instance", async () => {
  const reg = new Registry(new EventBus(), () => ({}));
  reg.register(fakeDriver);
  const inst = await reg.ensureInstance("fake", "bot-1");
  expect(inst.driverKind).toBe("fake");
  expect(reg.getInstance("bot-1")).toBe(inst);
});

test("describes engines with decoded config and static model metadata", async () => {
  const configs = { fake: {} };
  const reg = new Registry(new EventBus(), (engine) => configs[engine as keyof typeof configs]);
  reg.register(fakeDriver);

  await expect(reg.describeEngines()).resolves.toEqual([
    expect.objectContaining({
      engine: "fake",
      displayName: "Fake",
      access: "custom",
      state: "available",
      authenticated: true,
      models: { default: "fake-1", options: [{ id: "fake-1", label: "Fake" }] },
    }),
  ]);
});

test("reloads an engine by disposing cached instances", async () => {
  const configs = { fake: {} };
  const reg = new Registry(new EventBus(), (engine) => configs[engine as keyof typeof configs]);
  reg.register(fakeDriver);

  const inst = await reg.ensureInstance("fake", "bot-1");
  await reg.reloadEngines(new Set(["fake"]));

  expect(reg.getInstance("bot-1")).toBeUndefined();
  await expect(inst.snapshot()).resolves.toEqual({ state: "unavailable", authenticated: false, reason: "disposed" });
});

test("degrades only the failing engine during describe", async () => {
  const reg = new Registry(new EventBus(), () => ({}));
  reg.register(fakeDriver);
  reg.register({
    ...fakeDriver,
    driverKind: "broken",
    metadata: { ...fakeDriver.metadata, displayName: "Broken" },
    probe: async () => {
      throw new Error("probe failed");
    },
  });

  await expect(reg.describeEngines()).resolves.toEqual([
    expect.objectContaining({ engine: "fake", state: "available" }),
    expect.objectContaining({ engine: "broken", state: "unavailable", reason: "probe failed" }),
  ]);
});

test("describeEngines surfaces the discovered ghcp catalog while available", async () => {
  const command = fakeCopilotCommand({
    sessionModels: {
      availableModels: [
        { modelId: "gpt-5", name: "GPT-5" },
        { modelId: "claude-sonnet-5", name: "Claude Sonnet 5" },
      ],
      currentModelId: "claude-sonnet-5",
    },
  });
  const reg = new Registry(new EventBus(), () => ({ command }));
  reg.register(ghcpDriver);

  await expect(reg.describeEngines()).resolves.toEqual([
    expect.objectContaining({
      engine: "ghcp",
      state: "available",
      models: {
        default: "claude-sonnet-5",
        options: [
          { id: "gpt-5", label: "GPT-5" },
          { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
        ],
      },
    }),
  ]);

  await expect(reg.refreshModels("ghcp")).resolves.toMatchObject({ default: "claude-sonnet-5" });
});

test("describeEngines falls back to the static ghcp catalog when discovery fails", async () => {
  const reg = new Registry(new EventBus(), () => ({ command: fakeCopilotCommand({ initialize: "fail" }) }));
  reg.register(ghcpDriver);

  await expect(reg.describeEngines()).resolves.toEqual([
    expect.objectContaining({ engine: "ghcp", state: "unavailable", models: ghcpDriver.models }),
  ]);
});

/** Resolve once `predicate` matches a bus event, or reject after `timeoutMs`. */
function busEvent(
  bus: EventBus,
  predicate: (event: RuntimeEvent) => boolean,
  timeoutMs = 5_000,
): Promise<RuntimeEvent> {
  return new Promise<RuntimeEvent>((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("timed out waiting for a matching bus event"));
    }, timeoutMs);
    const off = bus.subscribe((event) => {
      if (!predicate(event)) return;
      clearTimeout(timer);
      off();
      resolve(event);
    });
  });
}

test("hot reload interrupts an in-flight lmstudio turn before evicting the instance", async () => {
  const fake = await startFakeOpenAI({ stallChat: true });
  const bus = new EventBus();
  const events: RuntimeEvent[] = [];
  bus.subscribe((event) => events.push(event));
  const reg = new Registry(bus, () => ({ url: fake.url }));
  reg.register(lmstudioDriver);

  const inst = await reg.ensureInstance("lmstudio", "bot-live");
  const streaming = busEvent(bus, (event) => event.type === "content.delta");
  await inst.adapter.sendTurn({ threadId: "bot-live", text: "hi" });
  await streaming;

  await reg.reloadEngines(new Set(["lmstudio"]));

  const completions = events.filter(
    (event): event is RuntimeEvent & { type: "turn.completed"; ok: boolean; stopReason?: string | null } =>
      event.type === "turn.completed",
  );
  expect(completions).toHaveLength(1);
  expect(completions[0]).toMatchObject({ ok: false, stopReason: "interrupted" });
  expect(reg.getInstance("bot-live")).toBeUndefined();

  await fake.close();
});

test("hot reload interrupts an in-flight ghcp turn before evicting the instance", async () => {
  const bus = new EventBus();
  const events: RuntimeEvent[] = [];
  bus.subscribe((event) => events.push(event));
  const reg = new Registry(bus, () => ({
    command: fakeCopilotCommand({ promptSequence: ["hang"], fallbackText: "should not run" }),
  }));
  reg.register(ghcpDriver);

  const inst = await reg.ensureInstance("ghcp", "bot-ghcp");
  const streaming = busEvent(bus, (event) => event.type === "content.delta");
  await inst.adapter.sendTurn({ threadId: "bot-ghcp", text: "hi" });
  await streaming;

  await reg.reloadEngines(new Set(["ghcp"]));

  const completions = events.filter(
    (event): event is RuntimeEvent & { type: "turn.completed"; ok: boolean; stopReason?: string | null } =>
      event.type === "turn.completed",
  );
  expect(completions).toHaveLength(1);
  expect(completions[0]).toMatchObject({ ok: false, stopReason: "interrupted" });
  expect(events.some((event) => event.type === "runtime.error")).toBe(false);
  expect(reg.getInstance("bot-ghcp")).toBeUndefined();
});

test("hot reload evicts an instance only after its disposal settles", async () => {
  let releaseDispose!: () => void;
  const disposed = new Promise<void>((resolve) => {
    releaseDispose = resolve;
  });
  const reg = new Registry(new EventBus(), () => ({}));
  reg.register({
    ...fakeDriver,
    driverKind: "slow",
    metadata: { ...fakeDriver.metadata, displayName: "Slow" },
    async create(input) {
      const instance = await fakeDriver.create(input);
      return { ...instance, driverKind: "slow", dispose: () => disposed };
    },
  });

  await reg.ensureInstance("slow", "bot-slow");
  const reload = reg.reloadEngines(new Set(["slow"]));
  await Promise.resolve();
  expect(reg.getInstance("bot-slow")).toBeDefined();

  releaseDispose();
  await reload;
  expect(reg.getInstance("bot-slow")).toBeUndefined();
});
