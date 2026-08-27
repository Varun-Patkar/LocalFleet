import { test, expect } from "vitest";
import { waitForHealth } from "./harness-process.ts";
import { createServer } from "node:http";

test("waitForHealth resolves when /health returns ok", async () => {
  const srv = createServer((_, res) => res.end(JSON.stringify({ ok: true })));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as any).port;
  await expect(waitForHealth(port, 2000)).resolves.toBe(true);
  srv.close();
});
