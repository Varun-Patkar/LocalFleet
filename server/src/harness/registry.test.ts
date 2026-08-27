import { test, expect } from "vitest";
import { Registry } from "./registry.ts";
import { fakeDriver } from "../drivers/fake.ts";
import { EventBus } from "./bus.ts";

test("registers driver and creates instance", async () => {
  const reg = new Registry(new EventBus());
  reg.register(fakeDriver);
  const inst = await reg.ensureInstance("fake", "bot-1");
  expect(inst.driverKind).toBe("fake");
  expect(reg.getInstance("bot-1")).toBe(inst);
});
