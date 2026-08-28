import { test, expect } from "vitest";
import { ghcpDriver } from "./ghcp.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";

async function waitForOutput(out: string[], expected: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (out.join("").includes(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  expect(out.join("")).toContain(expected);
}

test("probe returns available after a bounded ACP initialize", async () => {
  await expect(ghcpDriver.probe?.({ command: fakeCopilotCommand() }, {})).resolves.toEqual({
    state: "available",
    authenticated: true,
    billing: "subscription",
  });
});

test("ACP handshake then streamed assistant text", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g1", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand() },
  });
  const out: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") out.push(e.delta); });
  await inst.adapter.sendTurn({ threadId: "g1", text: "hello" });
  await waitForOutput(out, "pong");
  await inst.dispose();
});

test("respawns the child with new integrations on a later turn (M1)", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g2", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand() },
  });
  const out: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") out.push(e.delta); });

  // Turn 1: no integrations — child spawned without --additional-mcp-config.
  await inst.adapter.sendTurn({ threadId: "g2", text: "hello" });
  await waitForOutput(out, "pong");
  expect(out.join("")).not.toContain("mcp:computer");

  out.length = 0;
  // Turn 2: localComputer arrives — the driver must dispose the current child
  // and respawn WITH the process-level --additional-mcp-config for #3889.
  await inst.adapter.sendTurn({
    threadId: "g2",
    text: "do it",
    integrations: { localComputer: { command: "docker", args: ["exec", "-i", "c", "cua-driver"], env: {} } },
  });
  await waitForOutput(out, "pong");
  // Proves the respawned child was given the new integrations (computer MCP).
  await waitForOutput(out, "mcp:computer");
  await inst.dispose();
});
