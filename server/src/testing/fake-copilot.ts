// Fake GitHub Copilot CLI (ACP mode) for driver tests. Writes a temp Node
// ESM script that speaks line-delimited JSON-RPC-2.0 over stdio and returns
// its path. The ghcp driver detects a `.mjs`/`.js` command and runs it with
// the current Node binary, so the returned path is a valid `config.command`.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface FakeCopilotOptions {
  initialize?: "ok" | "fail" | "timeout";
  prompt?: "ok" | "failNotFound";
  fallbackText?: string;
  argvPath?: string;
  /** Verbatim `models` object attached to the `session/new` result. Omit to
   * model a CLI that reports no catalog at all. */
  sessionModels?: unknown;
  /** File the child writes its pid to, so tests can assert disposal. */
  pidPath?: string;
}

function makeFakeScript(options: FakeCopilotOptions): string {
  return `
import { readFileSync } from "node:fs";
import { appendFileSync } from "node:fs";
let buf = "";
process.stdin.setEncoding("utf8");

const initializeMode = ${JSON.stringify(options.initialize ?? "ok")};
const promptMode = ${JSON.stringify(options.prompt ?? "ok")};
const fallbackText = ${JSON.stringify(options.fallbackText ?? "fallback ok")};
const argvPath = ${JSON.stringify(options.argvPath ?? null)};
const sessionModels = ${JSON.stringify(options.sessionModels ?? null)};
const pidPath = ${JSON.stringify(options.pidPath ?? null)};

function recordArgv() {
  if (!argvPath) return;
  appendFileSync(argvPath, JSON.stringify(process.argv.slice(2)) + "\\n", "utf8");
}

recordArgv();
if (pidPath) appendFileSync(pidPath, String(process.pid) + "\\n", "utf8");

// Report the process-level --additional-mcp-config (#3889) this child was
// spawned with, so tests can prove a respawn happened with new integrations.
function spawnedMcpServers() {
  const i = process.argv.indexOf("--additional-mcp-config");
  if (i === -1) return "";
  try {
    const path = String(process.argv[i + 1] || "").replace(/^@/, "");
    const cfg = JSON.parse(readFileSync(path, "utf8"));
    return Object.keys(cfg.mcpServers || {}).join(",");
  } catch {
    return "";
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

if (process.argv.includes("-p")) {
  process.stdout.write(fallbackText + "\\n");
  process.exit(0);
}

function update(sessionId, text) {
  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });
}

process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    handle(msg);
  }
});

function handle(msg) {
  if (msg.method === "initialize") {
    if (initializeMode === "timeout") return;
    if (initializeMode === "fail") {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32001, message: "authentication required" } });
      return;
    }
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] },
    });
    return;
  }
  if (msg.method === "session/new") {
    const result = { sessionId: "fake-session-1" };
    if (sessionModels !== null) result.models = sessionModels;
    send({ jsonrpc: "2.0", id: msg.id, result });
    return;
  }
  if (msg.method === "session/prompt") {
    const sessionId = msg.params && msg.params.sessionId;
    if (promptMode === "failNotFound") {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32002, message: "prompt resource not found" } });
      return;
    }
    update(sessionId, "po");
    update(sessionId, "ng");
    const servers = spawnedMcpServers();
    if (servers) update(sessionId, "|mcp:" + servers);
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    return;
  }
  if (msg.id !== undefined) {
    send({ jsonrpc: "2.0", id: msg.id, result: null });
  }
}
`;
}

/** Write the fake CLI to a temp file and return its path for config.command. */
export function fakeCopilotCommand(options: FakeCopilotOptions = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-copilot-"));
  const scriptPath = join(dir, "copilot.mjs");
  writeFileSync(scriptPath, makeFakeScript(options), "utf8");
  return scriptPath;
}
