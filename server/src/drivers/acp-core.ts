// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
// See github/copilot-cli#3889.
//
// Minimal JSON-RPC-2.0-over-stdio client for ACP (Agent Client Protocol)
// CLIs. Framing is line-delimited JSON — one JSON object per line on
// stdin/stdout, NOT Content-Length framed (Copilot CLI's ACP transport).
// The protocol mechanics live here; per-harness quirks (spawn argv, event
// mapping) live in the driver that uses this client.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export type AcpNotificationHandler = (params: any) => void;
export type AcpServerRequestHandler = (id: number | string, params: any) => void;

export interface AcpSpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class AcpClient {
  readonly child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly notificationHandlers = new Map<string, AcpNotificationHandler>();
  private readonly serverRequestHandlers = new Map<string, AcpServerRequestHandler>();
  private buf = "";
  private disposed = false;

  constructor(command: string, args: string[], opts: AcpSpawnOptions = {}) {
    this.child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.on("close", () => this.rejectAll(new Error("acp process closed")));
    this.child.on("error", (err) => this.rejectAll(err));
  }

  /** Register a handler for a server→client notification (no id). */
  onNotification(method: string, handler: AcpNotificationHandler): void {
    this.notificationHandlers.set(method, handler);
  }

  /** Register a handler for a server→client request (has id, needs a reply). */
  onServerRequest(method: string, handler: AcpServerRequestHandler): void {
    this.serverRequestHandlers.set(method, handler);
  }

  /** Send a JSON-RPC request and resolve with its result (matched by id). */
  request(method: string, params: unknown, timeoutMs = 30_000): Promise<any> {
    return new Promise<any>((resolve, reject) => {
      const id = this.nextId++;
      let timer: ReturnType<typeof setTimeout> | null = null;
      if (timeoutMs) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, timeoutMs);
        timer.unref?.();
      }
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** Reply to a server→client request. */
  respond(id: number | string, result: unknown): void {
    this.write({ jsonrpc: "2.0", id, result });
  }

  /** Fire-and-forget notification to the agent. */
  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectAll(new Error("acp client disposed"));
    killTree(this.child);
  }

  private write(obj: unknown): void {
    if (this.disposed) return;
    try {
      this.child.stdin.write(JSON.stringify(obj) + "\n");
    } catch {
      // stdin closed — pending requests will reject on process close
    }
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (!line.trim()) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      this.dispatch(msg);
    }
  }

  private dispatch(msg: any): void {
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const pend = this.pending.get(msg.id);
      if (!pend) return;
      this.pending.delete(msg.id);
      if (pend.timer) clearTimeout(pend.timer);
      if (msg.error) {
        const error = new Error(msg.error.message ?? JSON.stringify(msg.error));
        Object.assign(error, { code: msg.error.code, data: msg.error.data });
        pend.reject(error);
      } else {
        pend.resolve(msg.result);
      }
      return;
    }
    if (msg.id !== undefined && msg.method) {
      const handler = this.serverRequestHandlers.get(msg.method);
      if (handler) handler(msg.id, msg.params ?? {});
      else this.respond(msg.id, null);
      return;
    }
    if (msg.method) {
      this.notificationHandlers.get(msg.method)?.(msg.params ?? {});
    }
  }

  private rejectAll(error: Error): void {
    for (const pend of this.pending.values()) {
      if (pend.timer) clearTimeout(pend.timer);
      pend.reject(error);
    }
    this.pending.clear();
  }
}

/** Spawn an ACP CLI and return a ready client. */
export function spawnAcp(command: string, args: string[], opts: AcpSpawnOptions = {}): AcpClient {
  return new AcpClient(command, args, opts);
}

/** Kill a child and its descendants. The Copilot CLI spawns MCP servers and
 * `docker exec` grandchildren, so a bare `child.kill()` on Windows would orphan
 * them; `taskkill /T /F` terminates the whole tree. */
function killTree(child: ChildProcessWithoutNullStreams): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" }).on("error", () => {});
      return;
    } catch {
      // fall through to signal-based kill
    }
  }
  try {
    child.kill();
  } catch {
    // already gone
  }
}
