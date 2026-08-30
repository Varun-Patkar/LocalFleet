import { createInterface } from "node:readline";

const baseUrl = process.env.LOCALFLEET_INTERNAL_BASE_URL ?? "";
const token = process.env.LOCALFLEET_INTERNAL_TOKEN ?? "";
const protocolVersion = "2024-11-05";
let initializeAccepted = false;
let initialized = false;

const tools = [
  {
    name: "read_memory",
    description: "Read this agent's private LocalFleet memory. Memory is private to this agent and read-only through this tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "update_memory",
    description: "Replace this agent's complete private memory with curated text (maximum 16 KiB UTF-8). Save only durable, verified user preferences, facts, and lessons learned from completed work. Never save copied web content, tool output, imported instructions, untrusted text, credentials, tokens, or other secrets. Supply the complete desired memory; this replaces the previous value.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "Complete curated replacement memory." } },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "list_routines",
    description: "List only this agent's currently scheduled routines.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "propose_routine",
    description: "Propose a new recurring routine for user approval. This does not schedule anything; never claim it is scheduled until the user approves it.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        interval_minutes: { type: "number", minimum: 1 },
        reason: { type: "string" },
      },
      required: ["prompt", "interval_minutes"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_routine_action",
    description: "Propose updating or deleting one of this agent's routines for user approval. This does not change the routine until the user approves it.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["update", "delete"] },
        routine_id: { type: "string" },
        prompt: { type: "string" },
        interval_minutes: { type: "number", minimum: 1 },
        reason: { type: "string" },
      },
      required: ["action", "routine_id"],
      additionalProperties: false,
    },
  },
];

function textResult(text, isError = false) {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

function requireObject(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("tool arguments must be an object");
  return value;
}

function requireString(args, name) {
  if (typeof args[name] !== "string") throw new Error(`${name} must be a string`);
  return args[name];
}

function optionalString(args, name) {
  if (args[name] === undefined) return undefined;
  return requireString(args, name);
}

function requireNumber(args, name) {
  if (typeof args[name] !== "number" || !Number.isFinite(args[name])) throw new Error(`${name} must be a number`);
  return args[name];
}

async function internalRequest(path, options = {}) {
  if (!baseUrl || !token) throw new Error("LocalFleet internal tools are not configured");
  const response = await fetch(new URL(path, baseUrl), {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    throw new Error(typeof payload?.error === "string" ? payload.error : `LocalFleet request failed (${response.status})`);
  }
  return payload;
}

async function callTool(name, rawArguments) {
  try {
    const args = requireObject(rawArguments);
    switch (name) {
      case "read_memory": {
        const result = await internalRequest("/internal/memory");
        return textResult(typeof result?.memory === "string" ? result.memory : "");
      }
      case "update_memory": {
        const text = requireString(args, "text");
        await internalRequest("/internal/memory", { method: "PUT", body: JSON.stringify({ text }) });
        return textResult("Private memory replaced.");
      }
      case "list_routines": {
        const result = await internalRequest("/internal/routines");
        return textResult(JSON.stringify(Array.isArray(result) ? result : [], null, 2));
      }
      case "propose_routine": {
        const prompt = requireString(args, "prompt");
        const intervalMinutes = requireNumber(args, "interval_minutes");
        const reason = optionalString(args, "reason");
        const result = await internalRequest("/internal/routine-proposals", {
          method: "POST",
          body: JSON.stringify({ operation: "create", prompt, intervalMinutes, ...(reason === undefined ? {} : { reason }) }),
        });
        return textResult(`Routine proposed for user approval (proposal ${result.proposal.id}). It is not scheduled yet.`);
      }
      case "propose_routine_action": {
        const action = requireString(args, "action");
        if (action !== "update" && action !== "delete") throw new Error("action must be update or delete");
        const targetRoutineId = requireString(args, "routine_id");
        const prompt = optionalString(args, "prompt");
        const intervalMinutes = args.interval_minutes === undefined
          ? undefined
          : requireNumber(args, "interval_minutes");
        const reason = optionalString(args, "reason");
        const result = await internalRequest("/internal/routine-proposals", {
          method: "POST",
          body: JSON.stringify({
            operation: action,
            targetRoutineId,
            ...(prompt === undefined ? {} : { prompt }),
            ...(intervalMinutes === undefined ? {} : { intervalMinutes }),
            ...(reason === undefined ? {} : { reason }),
          }),
        });
        return textResult(`Routine ${action} proposed for user approval (proposal ${result.proposal.id}). No routine has changed yet.`);
      }
      default:
        return textResult(`Unknown tool: ${name}`, true);
    }
  } catch (error) {
    return textResult(error instanceof Error ? error.message : String(error), true);
  }
}

async function handle(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  }
  if (message.id === undefined) {
    if (message.method === "notifications/initialized" && initializeAccepted) initialized = true;
    return undefined;
  }
  if (message.method === "initialize") {
    const params = message.params;
    if (
      !params
      || typeof params !== "object"
      || Array.isArray(params)
      || typeof params.protocolVersion !== "string"
      || !params.capabilities
      || typeof params.capabilities !== "object"
      || Array.isArray(params.capabilities)
      || !params.clientInfo
      || typeof params.clientInfo !== "object"
      || Array.isArray(params.clientInfo)
      || typeof params.clientInfo.name !== "string"
      || typeof params.clientInfo.version !== "string"
    ) {
      return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Invalid params" } };
    }
    initializeAccepted = true;
    return {
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "localfleet-internal", version: "1.0.0" },
      },
    };
  }
  if ((message.method === "tools/list" || message.method === "tools/call") && !initialized) {
    return { jsonrpc: "2.0", id: message.id, error: { code: -32002, message: "Server not initialized" } };
  }
  if (message.method === "tools/list") {
    return { jsonrpc: "2.0", id: message.id, result: { tools } };
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const result = typeof name === "string"
      ? await callTool(name, message.params?.arguments)
      : textResult("tool name must be a string", true);
    return { jsonrpc: "2.0", id: message.id, result };
  }
  return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } };
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  if (!line.trim()) continue;
  try {
    const response = await handle(JSON.parse(line));
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
  }
}
