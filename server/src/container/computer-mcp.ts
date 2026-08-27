// Injects the in-container `cua-driver` MCP so an agent's "hands" reach its own
// desktop VM. The GHCP driver mounts stdio integrations named `computer`, so a
// bot's container is reached with `docker exec -i <container> cua-driver mcp
// --socket <sock>`. See github/copilot-cli#3889 for why this is spawned via
// `--additional-mcp-config` rather than an in-session mcpServers entry.

/** Minimal shape needed to address a running container's cua-driver socket. */
export interface ComputerTarget {
  containerName: string;
  socketPath: string;
}

export interface ComputerMcpConfig {
  mcpServers: {
    computer: { command: string; args: string[]; env: Record<string, string> };
  };
}

/** The `--additional-mcp-config` JSON the GHCP driver writes to a temp file. */
export function computerMcpConfig(info: ComputerTarget): ComputerMcpConfig {
  return {
    mcpServers: {
      computer: {
        command: "docker",
        args: ["exec", "-i", info.containerName, "cua-driver", "mcp", "--socket", info.socketPath],
        env: {},
      },
    },
  };
}

/** The stdio command bundle a turn carries as `integrations.localComputer`.
 * The GHCP driver already maps that bundle to an MCP server named `computer`,
 * so no driver change is required to hand the bot its container hands. */
export function computerIntegration(info: ComputerTarget): {
  command: string;
  args: string[];
  env: Record<string, string>;
} {
  const { command, args, env } = computerMcpConfig(info).mcpServers.computer;
  return { command, args, env };
}
