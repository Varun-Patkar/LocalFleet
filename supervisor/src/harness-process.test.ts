import { test, expect } from "vitest";
import { harnessEnvironment, waitForHealth } from "./harness-process.ts";
import { createServer } from "node:http";

test("harness environment carries desktop authority without mutating the supervisor environment", () => {
  const base = { PATH: "test-path", LOCALFLEET_UI_BEARER: "untrusted-inherited-value" };

  expect(harnessEnvironment(base, "generated-high-entropy-value")).toEqual({
    PATH: "test-path",
    LOCALFLEET_UI_BEARER: "generated-high-entropy-value",
  });
  expect(base.LOCALFLEET_UI_BEARER).toBe("untrusted-inherited-value");
});

test("waitForHealth resolves when /health returns ok", async () => {
  const srv = createServer((_, res) => res.end(JSON.stringify({ ok: true })));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as any).port;
  await expect(waitForHealth(port, 2000)).resolves.toBe(true);
  srv.close();
});
