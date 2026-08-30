// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
// See github/copilot-cli#3889.
//
// GitHub Copilot CLI driver over ACP (Agent Client Protocol) — line-delimited
// JSON-RPC-2.0 on stdio. Copilot CLI accepts stdio `mcpServers` in
// `session/new` but does NOT connect them (issue #3889); per-turn MCP
// integrations must instead be passed at PROCESS SPAWN via the CLI flag
// `--additional-mcp-config <jsonFilePath>`. Because that flag is process-level
// (not per-session), the child is spawned LAZILY on the first sendTurn so the
// flag can be built from that turn's integrations. One process per instance;
// sessions are cached per threadId via `session/new`.
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  newEventId,
  newId,
  ProviderError,
  type DriverCreateInput,
  type ModelCatalog,
  type ProviderAdapter,
  type ProviderDriver,
  type ProviderInstance,
  type ProviderSnapshot,
  type RuntimeEvent,
  type RuntimeEventListener,
  type SendTurnInput,
  type ThreadId,
  type TurnStartResult,
} from "@localfleet/shared";
import { spawnAcp, type AcpClient } from "./acp-core.ts";

const DRIVER_KIND = "ghcp";
const DEFAULT_COMMAND = "copilot";
/** Argv (after the binary) that puts the Copilot CLI into ACP stdio mode.
 * The fake ignores unknown args, so only the real CLI cares about this. */
const ACP_ARGS = ["--acp"];
const INIT_TIMEOUT = 20_000;
const NEW_SESSION_TIMEOUT = 30_000;
const FALLBACK_OUTPUT_LIMIT = 16_384;

const DEFAULT_MODELS: ModelCatalog = {
  default: "gpt-5",
  options: [{ id: "gpt-5", label: "GPT-5" }],
};

// The Copilot CLI has no model-list command; the authoritative catalog is the
// `models` block ACP returns from `session/new`.
const CATALOG_HELP =
  "GitHub Copilot did not return a model catalog. Check that the Copilot CLI is installed and signed in (run `copilot login`), then retry.";

export interface GhcpConfig {
  command?: string;
  extraMcpConfigPath?: string;
}

function decodeConfig(raw: unknown): GhcpConfig {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    command: typeof o.command === "string" && o.command ? o.command : DEFAULT_COMMAND,
    extraMcpConfigPath:
      typeof o.extraMcpConfigPath === "string" && o.extraMcpConfigPath
        ? o.extraMcpConfigPath
        : undefined,
  };
}

function buildPromptText(turn: SendTurnInput): string {
  return turn.system ? `${turn.system}\n\n${turn.text}` : turn.text;
}

/** Prompt for the stateless `-p` fallback: no ACP session means the CLI keeps
 * no memory, so prior turns must be replayed inline or context is lost. With no
 * history this is exactly `buildPromptText` so single-shot prompts are unchanged. */
function buildFallbackPrompt(turn: SendTurnInput): string {
  if (!turn.transcript?.length) return buildPromptText(turn);
  const history = turn.transcript
    .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text}`)
    .join("\n\n");
  const parts: string[] = [];
  if (turn.system) parts.push(turn.system);
  parts.push(`Conversation so far:\n${history}`);
  parts.push(`User: ${turn.text}`);
  return parts.join("\n\n");
}

function acpInvocation(
  config: GhcpConfig,
  turn: SendTurnInput,
  mcpConfigPath: string | null,
): { cmd: string; args: string[] } {
  const command = config.command ?? DEFAULT_COMMAND;
  const args = [
    ...ACP_ARGS,
    ...(turn.model ? ["--model", turn.model] : []),
    ...(mcpConfigPath ? ["--additional-mcp-config", `@${mcpConfigPath}`] : []),
    ...(config.extraMcpConfigPath ? ["--additional-mcp-config", `@${config.extraMcpConfigPath}`] : []),
  ];
  if (/\.(mjs|cjs|js)$/.test(command)) {
    return { cmd: process.execPath, args: [command, ...args] };
  }
  return { cmd: command, args };
}

function promptFallbackInvocation(config: GhcpConfig, prompt: string): { cmd: string; args: string[] } {
  const command = config.command ?? DEFAULT_COMMAND;
  const args = ["-p", prompt, "--allow-all-tools"];
  if (/\.(mjs|cjs|js)$/.test(command)) {
    return { cmd: process.execPath, args: [command, ...args] };
  }
  return { cmd: command, args };
}

function appendBounded(existing: string, chunk: string): string {
  const next = existing + chunk;
  return next.length > FALLBACK_OUTPUT_LIMIT ? next.slice(0, FALLBACK_OUTPUT_LIMIT) : next;
}

function classifySetupFailure(error: unknown): boolean {
  const message = errorMessage(error);
  const lower = message.toLowerCase();
  return (
    lower.includes("enoent") ||
    lower.includes("not found") ||
    lower.includes("authentication") ||
    lower.includes("not authenticated") ||
    lower.includes("sign in") ||
    lower.includes("login") ||
    lower.includes("subscription") ||
    lower.includes("billing")
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runPromptFallback(
  config: GhcpConfig,
  environment: Record<string, string>,
  turn: SendTurnInput,
): Promise<string> {
  const { cmd, args } = promptFallbackInvocation(config, buildFallbackPrompt(turn));
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: turn.cwd ?? homedir(),
      env: { ...process.env, ...environment },
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout = appendBounded(stdout, chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      stderr = appendBounded(stderr, chunk);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      const detail = stderr.trim() || stdout.trim();
      reject(new Error(detail ? `prompt fallback failed: ${detail}` : `prompt fallback exited with code ${code ?? "unknown"}`));
    });
  });
}

async function probeGhcp(config: GhcpConfig, environment: Record<string, string>): Promise<ProviderSnapshot> {
  const { cmd, args } = acpInvocation(config, { threadId: "probe", text: "" }, null);
  const client = spawnAcp(cmd, args, {
    cwd: homedir(),
    env: { ...process.env, ...environment },
  });
  try {
    await client.request(
      "initialize",
      { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } },
      INIT_TIMEOUT,
    );
    return { state: "available", authenticated: true, billing: "subscription" };
  } catch (error) {
    const message = errorMessage(error);
    return {
      state: "unavailable",
      authenticated: false,
      reason: message,
    };
  } finally {
    client.dispose();
  }
}

/** Turn an ACP `session/new` `models` block into a ModelCatalog. */
function parseSessionModels(models: unknown): ModelCatalog {
  const block = (models ?? {}) as { availableModels?: unknown; currentModelId?: unknown };
  const rows = Array.isArray(block.availableModels) ? block.availableModels : null;
  if (!rows) throw new ProviderError("model_catalog_outage", CATALOG_HELP);

  const seen = new Set<string>();
  const options: ModelCatalog["options"] = [];
  for (const row of rows) {
    const record = (row ?? {}) as { modelId?: unknown; name?: unknown };
    const id = typeof record.modelId === "string" ? record.modelId.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof record.name === "string" ? record.name.trim() : "";
    options.push({ id, label: name || id });
  }
  if (options.length === 0) throw new ProviderError("model_catalog_outage", CATALOG_HELP);

  const current = typeof block.currentModelId === "string" ? block.currentModelId.trim() : "";
  return { default: seen.has(current) ? current : options[0].id, options };
}

async function loadGhcpModels(
  config: GhcpConfig,
  environment: Record<string, string>,
): Promise<ModelCatalog> {
  const { cmd, args } = acpInvocation(config, { threadId: "catalog", text: "" }, null);
  const client = spawnAcp(cmd, args, {
    cwd: homedir(),
    env: { ...process.env, ...environment },
  });
  try {
    await client.request(
      "initialize",
      { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } },
      INIT_TIMEOUT,
    );
    const session = await client.request(
      "session/new",
      { cwd: homedir(), mcpServers: [] },
      NEW_SESSION_TIMEOUT,
    );
    return parseSessionModels((session ?? {}).models);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("model_catalog_outage", `${CATALOG_HELP} (${errorMessage(error)})`, {
      cause: error,
    });
  } finally {
    client.dispose();
  }
}

/** Build a temp MCP config JSON from a turn's integrations for #3889's
 * `--additional-mcp-config`. Returns null when the turn carries none. */
function writeAdditionalMcpConfig(turn: SendTurnInput): string | null {
  const servers: Record<string, { command: string; args: string[]; env: Record<string, string> }> = {};
  const computer = turn.integrations?.computer;
  const localComputer = turn.integrations?.localComputer;
  const agents = turn.integrations?.agents;
  if (localComputer) {
    servers.computer = {
      command: localComputer.command,
      args: localComputer.args,
      env: localComputer.env ?? {},
    };
  }
  if (agents) {
    servers.agents = { command: agents.command, args: agents.args, env: agents.env };
  }
  // Cloud `computer` (box) is reached through a REST-to-MCP proxy elsewhere;
  // the ghcp MVP wires only stdio integrations into the additional config.
  if (computer && !localComputer) {
    // Marker so the bundle records that a cloud computer was requested; the
    // proxy command is injected by the container layer in a later task.
  }
  if (Object.keys(servers).length === 0) return null;
  const dir = mkdtempSync(join(tmpdir(), "ghcp-mcp-"));
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const path = join(dir, "mcp.json");
  writeFileSync(path, JSON.stringify({ mcpServers: servers }), { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(path, 0o600);
  return path;
}

/** Stable serialization of a turn's integrations so the driver can tell when a
 * later turn needs a DIFFERENT process-level `--additional-mcp-config` (#3889)
 * than the live child was spawned with, and respawn accordingly. */
function processFingerprint(turn: SendTurnInput): string {
  const stable = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  };
  return stable({ model: turn.model ?? null, integrations: turn.integrations ?? null });
}

export const ghcpDriver: ProviderDriver<GhcpConfig> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "GitHub Copilot",
    supportsMultipleInstances: true,
    access: "subscription",
  },
  install: {
    command: {
      darwin: "npm install -g @github/copilot",
      linux: "npm install -g @github/copilot",
      win32: "npm install -g @github/copilot",
    },
    docsUrl: "https://github.com/github/copilot-cli",
    signInCommand: "copilot login",
    needsNode: true,
  },
  decodeConfig,
  defaultConfig: () => decodeConfig({}),
  models: DEFAULT_MODELS,
  probe: probeGhcp,
  loadModels: loadGhcpModels,

  async create(input: DriverCreateInput<GhcpConfig>): Promise<ProviderInstance> {
    const config = decodeConfig(input.config);
    const command = config.command ?? DEFAULT_COMMAND;

    const listeners = new Set<RuntimeEventListener>();
    const active = new Map<ThreadId, { turnId: string; sessionId: string | null }>();
    const inflight = new Set<Promise<void>>();
    const threadSessions = new Map<ThreadId, string>();
    const sessionThreads = new Map<string, ThreadId>();

    let client: AcpClient | null = null;
    let clientReady: Promise<AcpClient> | null = null;
    let spawnedHash: string | null = null;
    let activeMcpConfigPath: string | null = null;

    const emit = (event: RuntimeEvent): void => {
      for (const listener of [...listeners]) listener(event);
    };
    const base = (threadId: ThreadId, turnId: string) => ({
      eventId: newEventId(),
      provider: DRIVER_KIND,
      threadId,
      turnId,
      createdAt: new Date().toISOString(),
    });

    // The command may be a bare binary ("copilot") or a path to a Node script
    // (the fake CLI). A `.mjs`/`.js` command is run with the current Node.
    const routeUpdate = (params: any): void => {
      const threadId = sessionThreads.get(params?.sessionId);
      if (!threadId) return;
      const turn = active.get(threadId);
      if (!turn) return;
      const u = params.update ?? {};
      if (u.sessionUpdate === "agent_message_chunk") {
        const delta = u.content?.text;
        if (typeof delta === "string" && delta) {
          emit({ ...base(threadId, turn.turnId), type: "content.delta", streamKind: "assistant_text", delta });
        }
      } else if (u.sessionUpdate === "agent_thought_chunk") {
        const delta = u.content?.text;
        if (typeof delta === "string" && delta) {
          emit({ ...base(threadId, turn.turnId), type: "content.delta", streamKind: "reasoning_text", delta });
        }
      } else if (u.sessionUpdate === "tool_call") {
        emit({
          ...base(threadId, turn.turnId),
          type: "item.started",
          itemType: "tool",
          title: String(u.rawInput?.command ?? u.title ?? "tool").slice(0, 80),
        });
      } else if (u.sessionUpdate === "tool_call_update") {
        if (u.status === "completed" || u.status === "failed") {
          emit({
            ...base(threadId, turn.turnId),
            type: "item.completed",
            itemType: "tool",
            ok: u.status !== "failed",
          });
        }
      }
    };

    const routePermission = (id: number | string, params: any): void => {
      const threadId = sessionThreads.get(params?.sessionId);
      const turn = threadId ? active.get(threadId) : undefined;
      if (threadId && turn) {
        const toolCall = params.toolCall ?? {};
        emit({
          ...base(threadId, turn.turnId),
          type: "request.opened",
          requestType: "permission",
          tool: String(toolCall.kind ?? "tool"),
          summary: String(toolCall.rawInput?.command ?? toolCall.title ?? "permission request").slice(0, 200),
        });
      }
      // Fail closed: cancel until an explicit approval channel is wired.
      client?.respond(id, { outcome: { outcome: "cancelled" } });
    };

    // Lazy: spawn + initialize on first turn so #3889's process-level
    // `--additional-mcp-config` can carry that turn's integrations. When a
    // later turn needs a DIFFERENT integration set than the live child was
    // spawned with, dispose the child and respawn before running the turn.
    const ensureClient = async (turn: SendTurnInput): Promise<AcpClient> => {
      const hash = processFingerprint(turn);
      if (clientReady) {
        if (hash === spawnedHash) return clientReady;
        // Integrations changed (e.g. computer became available) — the CLI flag
        // is process-level, so respawn.
        disposeClient();
      }
      clientReady = (async () => {
        const mcpConfigPath = writeAdditionalMcpConfig(turn);
        activeMcpConfigPath = mcpConfigPath;
        const { cmd, args } = acpInvocation(config, turn, mcpConfigPath);
        const c = spawnAcp(cmd, args, {
          cwd: turn.cwd ?? homedir(),
          env: { ...process.env, ...input.environment },
        });
        c.onNotification("session/update", routeUpdate);
        c.onServerRequest("session/request_permission", routePermission);
        await c.request(
          "initialize",
          { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } },
          INIT_TIMEOUT,
        );
        client = c;
        spawnedHash = hash;
        return c;
      })();
      return clientReady;
    };

    const ensureSession = async (c: AcpClient, turn: SendTurnInput): Promise<{ sessionId: string; created: boolean }> => {
      const existing = threadSessions.get(turn.threadId);
      if (existing) return { sessionId: existing, created: false };
      const result = await c.request("session/new", { cwd: turn.cwd ?? homedir(), mcpServers: [] }, NEW_SESSION_TIMEOUT);
      const sessionId = typeof result?.sessionId === "string" ? result.sessionId : null;
      if (!sessionId) throw new Error("session/new returned no sessionId");
      threadSessions.set(turn.threadId, sessionId);
      sessionThreads.set(sessionId, turn.threadId);
      const live = active.get(turn.threadId);
      if (live) {
        emit({
          ...base(turn.threadId, live.turnId),
          type: "session.started",
          sessionId,
          model: turn.model ?? null,
        });
      }
      return { sessionId, created: true };
    };

    /** True while `turnId` is still the thread's live turn — false once the
     * turn has emitted its terminal event (including an interrupted one). */
    const isCurrent = (threadId: ThreadId, turnId: string): boolean =>
      active.get(threadId)?.turnId === turnId;

    /** Emit a turn's single terminal event; repeat calls are no-ops so an
     * interrupted turn can never complete twice. */
    const completeTurn = (
      threadId: ThreadId,
      turnId: string,
      completion: { ok: boolean; stopReason?: string | null },
    ): void => {
      if (!isCurrent(threadId, turnId)) return;
      active.delete(threadId);
      emit({ ...base(threadId, turnId), type: "turn.completed", ...completion });
    };

    const sendTurn = async (turn: SendTurnInput): Promise<TurnStartResult> => {
      const { threadId } = turn;
      if (active.has(threadId)) throw new Error("a turn is already running on this thread");
      const turnId = newId();
      active.set(threadId, { turnId, sessionId: null });
      emit({ ...base(threadId, turnId), type: "turn.started" });

      const running = (async () => {
        let canFallback = true;
        try {
          const c = await ensureClient(turn);
          const { sessionId, created } = await ensureSession(c, turn);
          if (!isCurrent(threadId, turnId)) return;
          active.set(threadId, { turnId, sessionId });
          canFallback = false;
          // The #3889 workaround is live: this turn goes over the ACP session.
          emit({ ...base(threadId, turnId), type: "turn.transport", transport: "acp" });
          // A brand-new session has no memory of prior turns, so replay them;
          // an existing session already holds the history server-side.
          const text = created ? buildFallbackPrompt(turn) : buildPromptText(turn);
          const prompt: Array<Record<string, unknown>> = [{ type: "text", text }];
          for (const img of turn.images ?? []) {
            prompt.push({ type: "image", mimeType: img.mimeType, data: img.dataBase64 });
          }
          const result = await c.request("session/prompt", {
            sessionId,
            prompt,
          });
          const reason = result?.stopReason;
          completeTurn(threadId, turnId, {
            ok: reason === "end_turn" || reason === "cancelled",
            stopReason: reason === "end_turn" ? null : (reason ?? "failed"),
          });
        } catch (e) {
          // A settled turn was already terminated by disposal; stay silent.
          if (!isCurrent(threadId, turnId)) return;
          if (!canFallback) {
            // ACP prompt failures can leave the child/session relationship out of sync,
            // so tear down the whole client before the next turn reuses stale state.
            disposeClient();
            emit({
              ...base(threadId, turnId),
              type: "runtime.error",
              message: errorMessage(e),
            });
            completeTurn(threadId, turnId, { ok: false, stopReason: "error" });
            return;
          }
          try {
            // ACP setup failed — fall back to the stateless `copilot -p` path.
            emit({ ...base(threadId, turnId), type: "turn.transport", transport: "cli" });
            const text = await runPromptFallback(config, input.environment, turn);
            disposeClient();
            if (!isCurrent(threadId, turnId)) return;
            emit({ ...base(threadId, turnId), type: "item.completed", itemType: "assistant_text", text });
            completeTurn(threadId, turnId, { ok: true });
          } catch (fallbackError) {
            disposeClient();
            if (!isCurrent(threadId, turnId)) return;
            const message = errorMessage(fallbackError);
            emit({
              ...base(threadId, turnId),
              type: "runtime.error",
              message,
              setup: classifySetupFailure(e) || classifySetupFailure(fallbackError),
            });
            completeTurn(threadId, turnId, { ok: false, stopReason: "error" });
          }
        }
      })();
      inflight.add(running);
      void running.finally(() => inflight.delete(running));

      return { turnId };
    };

    const disposeClient = (): void => {
      client?.dispose();
      client = null;
      clientReady = null;
      spawnedHash = null;
      if (activeMcpConfigPath) {
        rmSync(dirname(activeMcpConfigPath), { recursive: true, force: true });
        activeMcpConfigPath = null;
      }
      // Cached sessions belong to the child we just killed; a later turn must
      // issue a fresh `session/new` instead of reusing a dead session id.
      threadSessions.clear();
      sessionThreads.clear();
    };

    /** Terminate every live turn with one interrupted completion, tear down the
     * child, and wait for the in-flight turn bodies to unwind, so no event can
     * escape after the caller (hot reload, shutdown) drops its listeners. */
    const settleActiveTurns = async (): Promise<void> => {
      for (const [threadId, turn] of [...active]) {
        completeTurn(threadId, turn.turnId, { ok: false, stopReason: "interrupted" });
      }
      disposeClient();
      await Promise.allSettled([...inflight]);
    };

    const adapter: ProviderAdapter = {
      provider: DRIVER_KIND,
      capabilities: {
        sessionModelSwitch: "unsupported",
        computerMcp: true,
        agentsMcp: true,
        localComputerMcp: true,
        queueing: true,
        images: false,
      },
      sendTurn,
      interruptTurn: async (threadId) => {
        const turn = active.get(threadId);
        if (turn?.sessionId) client?.notify("session/cancel", { sessionId: turn.sessionId });
      },
      respondToRequest: async () => "unavailable" as const,
      hasSession: (threadId) => threadSessions.has(threadId),
      stopAll: async () => {
        await settleActiveTurns();
      },
      onEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    return {
      instanceId: input.instanceId,
      driverKind: DRIVER_KIND,
      displayName: input.displayName,
      enabled: input.enabled,
      models: DEFAULT_MODELS,
      adapter,
      async snapshot(): Promise<ProviderSnapshot> {
        return { state: "available", authenticated: true, billing: "subscription" };
      },
      async dispose(): Promise<void> {
        await settleActiveTurns();
        listeners.clear();
      },
    };
  },
};
