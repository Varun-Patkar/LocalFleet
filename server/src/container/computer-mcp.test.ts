import { test, expect } from "vitest";
import { computerMcpConfig } from "./computer-mcp.ts";

test("builds additional-mcp-config for cua-driver in the container", () => {
  const cfg = computerMcpConfig({ containerName: "localfleet-bot-1", socketPath: "/run/cua.sock" });
  expect(cfg.mcpServers.computer.command).toContain("docker");
  expect(JSON.stringify(cfg)).toContain("cua-driver");
});
