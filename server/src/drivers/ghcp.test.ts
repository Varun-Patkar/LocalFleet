import { test, expect } from "vitest";
import { ghcpDriver } from "./ghcp.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";

test("ACP handshake then streamed assistant text", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g1", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand() },
  });
  const out: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") out.push(e.delta); });
  await inst.adapter.sendTurn({ threadId: "g1", text: "hello" });
  await new Promise((r) => setTimeout(r, 200));
  expect(out.join("")).toContain("pong");
  await inst.dispose();
});
