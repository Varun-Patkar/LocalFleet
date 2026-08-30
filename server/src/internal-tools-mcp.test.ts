import { afterEach, expect, test } from "vitest";
import { createServer, type Server } from "node:http";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";

const children: ChildProcessWithoutNullStreams[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

function waitForExit(child: ChildProcessWithoutNullStreams): Promise<number | null> {
  return new Promise((resolve) => child.once("exit", resolve));
}

test("spawned proxy serves MCP over clean newline JSON-RPC and encodes HTTP failures", async () => {
  const requests: Array<{ method: string; url: string; authorization?: string; body: unknown }> = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({
        method: req.method ?? "",
        url: req.url ?? "",
        authorization: req.headers.authorization,
        body,
      });
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url === "/internal/memory") {
        res.end(JSON.stringify({ memory: "Prefers concise updates." }));
        return;
      }
      if (req.method === "PUT" && req.url === "/internal/memory") {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "bot memory exceeds 16384 UTF-8 bytes" }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
    });
    req.resume();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake server did not bind");

  const proxyPath = fileURLToPath(new URL("./internal-tools-mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [proxyPath], {
    env: {
      ...process.env,
      LOCALFLEET_INTERNAL_BASE_URL: `http://127.0.0.1:${address.port}`,
      LOCALFLEET_INTERNAL_TOKEN: "scoped-token",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.push(child);
  let stdout = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });

  for (const message of [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_memory", arguments: {} } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "update_memory", arguments: { text: "x".repeat(17_000) } } },
  ]) {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  child.stdin.end();
  expect(await waitForExit(child)).toBe(0);

  const lines = stdout.trim().split("\n");
  expect(lines).toHaveLength(4);
  const messages = lines.map((line) => JSON.parse(line));
  expect(messages[0]).toMatchObject({
    jsonrpc: "2.0",
    id: 1,
    result: { serverInfo: { name: "localfleet-internal", version: "1.0.0" } },
  });
  expect(messages[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual([
    "read_memory",
    "update_memory",
    "list_routines",
    "propose_routine",
    "propose_routine_action",
  ]);
  expect(messages[2]).toMatchObject({
    id: 3,
    result: { content: [{ type: "text", text: "Prefers concise updates." }] },
  });
  expect(messages[3]).toMatchObject({
    id: 4,
    result: {
      isError: true,
      content: [{ type: "text", text: "bot memory exceeds 16384 UTF-8 bytes" }],
    },
  });
  expect(requests).toEqual([
    {
      method: "GET",
      url: "/internal/memory",
      authorization: "Bearer scoped-token",
      body: undefined,
    },
    {
      method: "PUT",
      url: "/internal/memory",
      authorization: "Bearer scoped-token",
      body: { text: "x".repeat(17_000) },
    },
  ]);
});

test("spawned proxy negotiates the fixed protocol and survives malformed or out-of-order messages cleanly", async () => {
  const proxyPath = fileURLToPath(new URL("./internal-tools-mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [proxyPath], {
    env: {
      ...process.env,
      LOCALFLEET_INTERNAL_BASE_URL: "http://127.0.0.1:1",
      LOCALFLEET_INTERNAL_TOKEN: "scoped-token",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.push(child);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });

  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params: [] })}\n`);
  child.stdin.write(`${JSON.stringify({
    jsonrpc: "2.0",
    id: 3,
    method: "initialize",
    params: { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/unknown", params: {} })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })}\n`);
  child.stdin.write("{malformed\n");
  child.stdin.end();

  expect(await waitForExit(child)).toBe(0);
  expect(stderr).toBe("");
  const messages = stdout.trim().split("\n").map((line) => JSON.parse(line));
  expect(messages).toHaveLength(5);
  expect(messages[0]).toMatchObject({ id: 1, error: { code: -32002, message: "Server not initialized" } });
  expect(messages[1]).toMatchObject({ id: 2, error: { code: -32602, message: "Invalid params" } });
  expect(messages[2]).toMatchObject({ id: 3, result: { protocolVersion: "2024-11-05" } });
  expect(messages[3]).toMatchObject({ id: 4, result: { tools: expect.any(Array) } });
  expect(messages[4]).toMatchObject({ id: null, error: { code: -32700, message: "Parse error" } });
});
