import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeOpenAiOptions {
  models?: string[];
  expectedApiKey?: string;
  failModels?: { status: number; body?: string };
  failChat?: { status: number; body?: string };
  /** Stream one delta and then never finish, so the caller keeps an in-flight turn. */
  stallChat?: boolean;
}

/** Minimal OpenAI-compatible endpoint for driver tests. Binds 127.0.0.1:0
 * and streams two SSE chunks then [DONE]. `url` ends in /v1 to match the
 * driver's default base. */
export async function startFakeOpenAI(
  options: FakeOpenAiOptions = {},
): Promise<{
  url: string;
  requests: Array<{ path: string; authorization: string | null }>;
  close: () => Promise<void>;
}> {
  const requests: Array<{ path: string; authorization: string | null }> = [];
  const models = options.models ?? ["local-model"];
  const openResponses = new Set<ServerResponse>();
  const server = createServer((req, res) => {
    requests.push({
      path: req.url ?? "",
      authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : null,
    });
    if (options.expectedApiKey) {
      const expectedHeader = `Bearer ${options.expectedApiKey}`;
      if (req.headers.authorization !== expectedHeader) {
        res.writeHead(401, { "content-type": "text/plain" });
        res.end("missing expected bearer token");
        return;
      }
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      if (options.failModels) {
        res.writeHead(options.failModels.status, { "content-type": "text/plain" });
        res.end(options.failModels.body ?? "");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      if (options.failChat) {
        res.writeHead(options.failChat.status, { "content-type": "text/plain" });
        res.end(options.failChat.body ?? "");
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`);
      if (options.stallChat) {
        openResponses.add(res);
        res.on("close", () => openResponses.delete(res));
        return;
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "world" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        for (const res of openResponses) res.destroy();
        openResponses.clear();
        server.close(() => resolve());
      }),
  };
}
