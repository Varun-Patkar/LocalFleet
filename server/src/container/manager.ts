// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
//
// Per-bot desktop container lifecycle. Every bot gets its own XFCE desktop
// container, and they all bind-mount one shared host volume so bots can read
// and write each other's files under a single fleet workspace.
import { mkdir } from "node:fs/promises";

import { IMAGE_TAG } from "./image.ts";

export type CommandRunner = (args: string[]) => Promise<{ stdout: string }>;

export interface ContainerInfo {
  containerName: string;
  viewerPort: number;
  socketPath: string;
}

const VIEWER_PORT_BASE = 6900;
const INTERNAL_VIEWER_PORT = 6901;
const VALID_BOT_ID = /^[A-Za-z0-9_-]+$/;

/** Reject any botId that could escape a container name or filesystem path
 * (e.g. `../` traversal or a slash). Store ids come from `newId()`, so this
 * only rejects hostile input. */
export function assertValidBotId(botId: string): void {
  if (!VALID_BOT_ID.test(botId)) {
    throw new Error(`invalid botId: ${botId}`);
  }
}
const MEMORY = "4g";
const CPUS = "2";
const PIDS_LIMIT = "512";
const SOCKET_PATH = "/run/user/1000/localfleet-cua.sock";

/** Lazy real runner: only pulls in child_process when actually invoked, so
 * tests that inject a mock never touch Docker. */
export const dockerRunner: CommandRunner = async (args) => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const { stdout } = await run("docker", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return { stdout };
};

export class ContainerManager {
  private readonly instances = new Map<string, ContainerInfo>();

  constructor(
    private readonly run: CommandRunner,
    private readonly dataDir: string,
  ) {}

  async ensureFor(botId: string): Promise<ContainerInfo> {
    assertValidBotId(botId);
    const existing = this.instances.get(botId);
    if (existing) return existing;

    const containerName = `localfleet-${botId}`;
    // Bind-mount paths use forward slashes so they are valid inside the container.
    const workspaceDir = `${this.dataDir}/fleet-workspace`;
    const info: ContainerInfo = {
      containerName,
      viewerPort: VIEWER_PORT_BASE + this.instances.size,
      socketPath: SOCKET_PATH,
    };

    // Real `docker inspect` of a missing container EXITS NON-ZERO, so the
    // execFile-based runner rejects. Treat a rejection (or empty stdout) as
    // "container absent" and take the create path.
    let present = false;
    try {
      const { stdout } = await this.run(["inspect", containerName]);
      present = stdout.trim() !== "";
    } catch {
      present = false;
    }
    if (!present) {
      await mkdir(workspaceDir, { recursive: true });
      await mkdir(`${workspaceDir}/bots/${botId}`, { recursive: true });
      await this.run([
        "run",
        "-d",
        "--name",
        containerName,
        "-v",
        `${workspaceDir}:/workspace`,
        "--memory",
        MEMORY,
        "--cpus",
        CPUS,
        "--pids-limit",
        PIDS_LIMIT,
        "-p",
        `127.0.0.1:${info.viewerPort}:${INTERNAL_VIEWER_PORT}`,
        "--label",
        `com.localfleet.bot=${botId}`,
        IMAGE_TAG,
      ]);
    }

    this.instances.set(botId, info);
    return info;
  }

  async stop(botId: string): Promise<void> {
    const info = this.instances.get(botId);
    if (!info) return;
    await this.run(["stop", info.containerName]);
    this.instances.delete(botId);
  }

  async stopAll(): Promise<void> {
    for (const botId of [...this.instances.keys()]) {
      await this.stop(botId);
    }
  }

  list(): string[] {
    return [...this.instances.keys()];
  }

  /** Info for an already-running container, or undefined if not started.
   * Never triggers Docker — the turn path uses this to gate computer-use. */
  get(botId: string): ContainerInfo | undefined {
    return this.instances.get(botId);
  }
}
