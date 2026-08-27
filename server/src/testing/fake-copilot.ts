// Fake GitHub Copilot CLI (ACP mode) for driver tests. Writes a temp Node
// ESM script that speaks line-delimited JSON-RPC-2.0 over stdio and returns
// its path. The ghcp driver detects a `.mjs`/`.js` command and runs it with
// the current Node binary, so the returned path is a valid `config.command`.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAKE_SCRIPT = `
import { readFileSync } from "node:fs";
let buf = "";
process.stdin.setEncoding("utf8");

// Report the process-level --additional-mcp-config (#3889) this child was
// spawned with, so tests can prove a respawn happened with new integrations.
function spawnedMcpServers() {
  const i = process.argv.indexOf("--additional-mcp-config");
  if (i === -1) return "";
  try {
    const cfg = JSON.parse(readFileSync(process.argv[i + 1], "utf8"));
    return Object.keys(cfg.mcpServers || {}).join(",");
  } catch {
    return "";
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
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
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fake-session-1" } });
    return;
  }
  if (msg.method === "session/prompt") {
    const sessionId = msg.params && msg.params.sessionId;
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

/** Write the fake CLI to a temp file and return its path for config.command. */
export function fakeCopilotCommand(): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-copilot-"));
  const scriptPath = join(dir, "copilot.mjs");
  writeFileSync(scriptPath, FAKE_SCRIPT, "utf8");
  return scriptPath;
}
