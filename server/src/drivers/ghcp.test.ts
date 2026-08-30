import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, expect } from "vitest";
import { ghcpDriver } from "./ghcp.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";
import { ProviderError, type RuntimeEvent } from "@localfleet/shared";

function makeArgvPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "ghcp-argv-"));
  const filePath = join(dir, "argv.jsonl");
  writeFileSync(filePath, "", "utf8");
  return filePath;
}

function readInvocations(path: string): string[][] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Disposal kills the tree asynchronously (taskkill on Windows), so poll. */
async function expectExited(pid: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (isAlive(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(isAlive(pid)).toBe(false);
}

async function waitForCompletion(inst: Awaited<ReturnType<typeof ghcpDriver.create>>, threadId: string): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  return await new Promise<RuntimeEvent[]>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`timed out waiting for turn.completed for ${threadId}`)), 2_000);
    const off = inst.adapter.onEvent((event) => {
      events.push(event);
      if (event.threadId === threadId && event.type === "turn.completed") {
        clearTimeout(timeout);
        off();
        resolve(events);
      }
    });
  });
}

test("driver metadata signInCommand is 'copilot login'", () => {
  expect(ghcpDriver.install?.signInCommand).toBe("copilot login");
});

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
  await waitForCompletion(inst, "g1");
  expect(out.join("")).toContain("pong");
  await inst.dispose();
});

test("the ACP path reports transport 'acp' and never spawns the -p fallback", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-acp-transport", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath }) },
  });
  const transports: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "turn.transport") transports.push(e.transport); });

  await inst.adapter.sendTurn({ threadId: "g-acp-transport", text: "hello" });
  await waitForCompletion(inst, "g-acp-transport");

  expect(transports).toEqual(["acp"]);
  const invocations = readInvocations(argvPath);
  expect(invocations.some((argv) => argv.includes("-p"))).toBe(false);
  await inst.dispose();
});

test("spawns ACP with model and @-prefixed MCP config", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-argv", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath }) },
  });

  await inst.adapter.sendTurn({
    threadId: "g-argv",
    text: "hello",
    model: "gpt-5.1",
    integrations: { localComputer: { command: "docker", args: ["exec", "-i", "c", "cua-driver"], env: {} } },
  });
  await waitForCompletion(inst, "g-argv");

  const invocations = readInvocations(argvPath);
  expect(invocations[0]).toEqual(expect.arrayContaining(["--acp", "--model", "gpt-5.1"]));
  expect(invocations[0]).toEqual(expect.arrayContaining(["--additional-mcp-config"]));
  expect(invocations[0].find((value) => value.startsWith("@"))).toBeDefined();
  await inst.dispose();
});

test("protects and deletes token-bearing MCP config on dispose", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-secret", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath }) },
  });

  await inst.adapter.sendTurn({
    threadId: "g-secret",
    text: "hello",
    integrations: { agents: { command: "node", args: ["proxy.mjs"], env: { LOCALFLEET_INTERNAL_TOKEN: "secret" } } },
  });
  await waitForCompletion(inst, "g-secret");
  const configPath = readInvocations(argvPath)[0].find((value) => value.startsWith("@"))!.slice(1);
  expect(readFileSync(configPath, "utf8")).toContain("secret");
  if (process.platform !== "win32") {
    expect(statSync(configPath).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(configPath)).mode & 0o777).toBe(0o700);
  }

  await inst.dispose();
  expect(existsSync(configPath)).toBe(false);
  expect(existsSync(dirname(configPath))).toBe(false);
});

test("deletes the previous MCP config on respawn and failed initialization", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-residue", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath }) },
  });
  await inst.adapter.sendTurn({
    threadId: "g-residue", text: "one",
    integrations: { agents: { command: "node", args: [], env: { LOCALFLEET_INTERNAL_TOKEN: "first" } } },
  });
  await waitForCompletion(inst, "g-residue");
  const firstPath = readInvocations(argvPath)[0].find((value) => value.startsWith("@"))!.slice(1);
  await inst.adapter.sendTurn({ threadId: "g-residue", text: "two", model: "changed" });
  await waitForCompletion(inst, "g-residue");
  expect(existsSync(firstPath)).toBe(false);
  await inst.dispose();

  const failedArgvPath = makeArgvPath();
  const failed = await ghcpDriver.create({
    instanceId: "g-failed-secret", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath: failedArgvPath, initialize: "fail" }) },
  });
  await failed.adapter.sendTurn({
    threadId: "g-failed-secret", text: "fail",
    integrations: { agents: { command: "node", args: [], env: { LOCALFLEET_INTERNAL_TOKEN: "failed" } } },
  });
  await waitForCompletion(failed, "g-failed-secret");
  const failedPath = readInvocations(failedArgvPath)[0].find((value) => value.startsWith("@"))!.slice(1);
  expect(existsSync(failedPath)).toBe(false);
  await failed.dispose();
});

test("respawns the child when model changes because it is process-level", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g2", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ argvPath }) },
  });
  const out: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") out.push(e.delta); });

  await inst.adapter.sendTurn({ threadId: "g2", text: "hello", model: "gpt-5" });
  await waitForCompletion(inst, "g2");

  out.length = 0;
  await inst.adapter.sendTurn({
    threadId: "g2",
    text: "do it",
    model: "gpt-5.1",
  });
  await waitForCompletion(inst, "g2");

  const invocations = readInvocations(argvPath);
  expect(invocations).toHaveLength(2);
  expect(invocations[0]).toEqual(expect.arrayContaining(["--model", "gpt-5"]));
  expect(invocations[1]).toEqual(expect.arrayContaining(["--model", "gpt-5.1"]));
  await inst.dispose();
});

test("falls back to prompt mode on initialize failure before prompt streaming", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-fallback", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ initialize: "fail", fallbackText: "fallback answer", argvPath }) },
  });

  await inst.adapter.sendTurn({ threadId: "g-fallback", text: "hello", system: "system prompt" });
  const events = await waitForCompletion(inst, "g-fallback");

  const invocations = readInvocations(argvPath);
  expect(invocations).toHaveLength(2);
  expect(invocations[1]).toEqual(expect.arrayContaining(["-p", "system prompt\n\nhello", "--allow-all-tools"]));

  const assistantItems = events.filter(
    (event): event is RuntimeEvent & { type: "item.completed"; itemType: "assistant_text"; text: string } =>
      event.type === "item.completed" && event.itemType === "assistant_text",
  );
  expect(assistantItems).toHaveLength(1);
  expect(assistantItems[0].text).toBe("fallback answer");
  expect(events.some((event) => event.type === "turn.completed" && event.ok)).toBe(true);
  expect(events.some((event) => event.type === "runtime.error")).toBe(false);
  expect(events.some((event) => event.type === "turn.transport" && event.transport === "cli")).toBe(true);
  expect(events.some((event) => event.type === "turn.transport" && event.transport === "acp")).toBe(false);
  await inst.dispose();
});

test("stateless fallback replays the transcript so context is preserved", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-fallback-ctx", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ initialize: "fail", fallbackText: "7", argvPath }) },
  });

  await inst.adapter.sendTurn({
    threadId: "g-fallback-ctx",
    text: "add 4 to that",
    system: "system prompt",
    transcript: [
      { role: "user", text: "what is 2+3" },
      { role: "assistant", text: "5" },
    ],
  });
  await waitForCompletion(inst, "g-fallback-ctx");

  const invocations = readInvocations(argvPath);
  const promptArg = invocations[1][invocations[1].indexOf("-p") + 1];
  expect(promptArg).toContain("system prompt");
  expect(promptArg).toContain("User: what is 2+3");
  expect(promptArg).toContain("Assistant: 5");
  expect(promptArg).toContain("User: add 4 to that");
  await inst.dispose();
});

test("does not classify post-prompt not found errors as setup or trigger fallback", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-prompt-fail", displayName: "G", environment: {}, enabled: true,
    config: {
      command: fakeCopilotCommand({ prompt: "failNotFound", fallbackText: "should not run", argvPath }),
    },
  });

  await inst.adapter.sendTurn({ threadId: "g-prompt-fail", text: "hello" });
  const events = await waitForCompletion(inst, "g-prompt-fail");

  const invocations = readInvocations(argvPath);
  expect(invocations).toHaveLength(1);
  expect(invocations[0]).toEqual(expect.arrayContaining(["--acp"]));
  expect(invocations[0]).not.toEqual(expect.arrayContaining(["-p", "hello", "--allow-all-tools"]));

  const error = events.find((event): event is RuntimeEvent & { type: "runtime.error"; message: string; setup?: boolean } =>
    event.type === "runtime.error",
  );
  expect(error).toBeDefined();
  expect(error?.message).toContain("prompt resource not found");
  expect(error?.setup).not.toBe(true);
  expect(events.some((event) => event.type === "turn.completed" && !event.ok)).toBe(true);
  await inst.dispose();
});

test("loadModels reads the ACP session catalog and honours currentModelId", async () => {
  const catalog = await ghcpDriver.loadModels!(
    {
      command: fakeCopilotCommand({
        sessionModels: {
          availableModels: [
            { modelId: "gpt-5", name: "GPT-5", description: "fast" },
            { modelId: "claude-sonnet-5", name: "Claude Sonnet 5", description: "balanced" },
          ],
          currentModelId: "claude-sonnet-5",
        },
      }),
    },
    {},
  );

  expect(catalog).toEqual({
    default: "claude-sonnet-5",
    options: [
      { id: "gpt-5", label: "GPT-5" },
      { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
    ],
  });
});

test("loadModels dedupes ids, skips invalid rows, and falls back to the first option", async () => {
  const catalog = await ghcpDriver.loadModels!(
    {
      command: fakeCopilotCommand({
        sessionModels: {
          availableModels: [
            { modelId: "", name: "Blank" },
            { modelId: 42, name: "Numeric" },
            { modelId: "gpt-5", name: "GPT-5" },
            { modelId: "gpt-5", name: "Duplicate GPT-5" },
            { modelId: "claude-sonnet-5", name: "   " },
          ],
          currentModelId: "not-in-catalog",
        },
      }),
    },
    {},
  );

  expect(catalog).toEqual({
    default: "gpt-5",
    options: [
      { id: "gpt-5", label: "GPT-5" },
      { id: "claude-sonnet-5", label: "claude-sonnet-5" },
    ],
  });
});

test.each([
  ["missing", undefined],
  ["empty", { availableModels: [], currentModelId: "gpt-5" }],
  ["malformed", { availableModels: "nope" }],
])("loadModels raises model_catalog_outage for a %s catalog", async (_label, sessionModels) => {
  const error = await ghcpDriver
    .loadModels!({ command: fakeCopilotCommand({ sessionModels }) }, {})
    .then(() => null, (e: unknown) => e);

  expect(error).toBeInstanceOf(ProviderError);
  expect((error as ProviderError).code).toBe("model_catalog_outage");
  expect((error as ProviderError).message).toMatch(/copilot login/i);
});

test("loadModels raises model_catalog_outage when the handshake fails", async () => {
  const error = await ghcpDriver
    .loadModels!({ command: fakeCopilotCommand({ initialize: "fail" }) }, {})
    .then(() => null, (e: unknown) => e);

  expect(error).toBeInstanceOf(ProviderError);
  expect((error as ProviderError).code).toBe("model_catalog_outage");
});

test("loadModels disposes the ACP child on success and on failure", async () => {
  const pidPath = makeArgvPath();
  await ghcpDriver.loadModels!(
    {
      command: fakeCopilotCommand({
        pidPath,
        sessionModels: { availableModels: [{ modelId: "gpt-5", name: "GPT-5" }], currentModelId: "gpt-5" },
      }),
    },
    {},
  );
  await ghcpDriver
    .loadModels!({ command: fakeCopilotCommand({ pidPath }) }, {})
    .catch(() => undefined);

  const pids = readFileSync(pidPath, "utf8").split(/\r?\n/).filter(Boolean).map(Number);
  expect(pids).toHaveLength(2);
  for (const pid of pids) await expectExited(pid);
});

test("a prompt failure does not poison the next turn with a dead child's session", async () => {
  const argvPath = makeArgvPath();
  const inst = await ghcpDriver.create({
    instanceId: "g-poison", displayName: "G", environment: {}, enabled: true,
    config: {
      command: fakeCopilotCommand({ promptSequence: ["ok", "failNotFound"], fallbackText: "should not run", argvPath }),
    },
  });

  await inst.adapter.sendTurn({ threadId: "g-poison", text: "one" });
  const first = await waitForCompletion(inst, "g-poison");
  await inst.adapter.sendTurn({ threadId: "g-poison", text: "two" });
  await waitForCompletion(inst, "g-poison");
  await inst.adapter.sendTurn({ threadId: "g-poison", text: "three" });
  const third = await waitForCompletion(inst, "g-poison");

  const sessionOf = (events: RuntimeEvent[]): string | undefined =>
    events.find((event): event is RuntimeEvent & { type: "session.started"; sessionId: string } =>
      event.type === "session.started",
    )?.sessionId;

  expect(sessionOf(third)).toBeDefined();
  expect(sessionOf(third)).not.toBe(sessionOf(first));
  expect(third.filter((event) => event.type === "content.delta").map((event) => (event as { delta: string }).delta).join("")).toContain("pong");
  expect(third.some((event) => event.type === "turn.completed" && event.ok)).toBe(true);
  expect(third.some((event) => event.type === "runtime.error")).toBe(false);

  // Two ACP children (the failed one was replaced); no `-p` fallback.
  const invocations = readInvocations(argvPath);
  expect(invocations).toHaveLength(2);
  for (const invocation of invocations) expect(invocation).toEqual(expect.arrayContaining(["--acp"]));
  await inst.dispose();
});

test("dispose settles an in-flight turn with exactly one interrupted completion", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g-inflight", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand({ promptSequence: ["hang"], fallbackText: "should not run" }) },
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

  await inst.adapter.sendTurn({ threadId: "g-inflight", text: "hello" });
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
});

test("marks missing CLI as a setup error", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g-missing", displayName: "G", environment: {}, enabled: true,
    config: { command: "definitely-not-a-real-copilot-command" },
  });

  await inst.adapter.sendTurn({ threadId: "g-missing", text: "hello" });
  const events = await waitForCompletion(inst, "g-missing");

  const error = events.find((event): event is RuntimeEvent & { type: "runtime.error"; setup?: boolean } => event.type === "runtime.error");
  expect(error).toBeDefined();
  expect(error?.setup).toBe(true);
  expect(events.some((event) => event.type === "turn.completed" && !event.ok)).toBe(true);
  await inst.dispose();
});
