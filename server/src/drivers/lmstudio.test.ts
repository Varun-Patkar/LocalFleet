import { test, expect } from "vitest";
import { lmstudioDriver } from "./lmstudio.ts";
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
