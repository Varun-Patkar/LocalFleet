import { test, expect } from "vitest";
import { Registry } from "./registry.ts";
import { fakeDriver } from "../drivers/fake.ts";
import { ghcpDriver } from "../drivers/ghcp.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";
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
