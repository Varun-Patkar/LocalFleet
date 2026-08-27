import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";

// Polls GET http://127.0.0.1:${port}/health until it returns {ok:true} or the
// timeout elapses. Pure and Electron-free so it is unit-testable under vitest.
export async function waitForHealth(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok === true) return true;
      }
    } catch {
      // connection refused while the harness is still starting — keep polling.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

export class HarnessProcess {
  private child?: ChildProcess;

  constructor(
    private readonly port = 8799,
    private readonly startTimeoutMs = 30_000,
  ) {}

  async start(): Promise<{ port: number }> {
    // Spawn the harness via tsx running the server entrypoint as a child process.
    const entry = resolve(process.cwd(), "server/src/index.ts");
    this.child = spawn("tsx", [entry], {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: process.env,
    });
    const healthy = await waitForHealth(this.port, this.startTimeoutMs);
    if (!healthy) {
      this.child.kill();
      throw new Error(`harness did not become healthy on port ${this.port}`);
    }
    return { port: this.port };
  }

  async stop(): Promise<void> {
    if (!this.child) return;
    this.child.kill();
    this.child = undefined;
  }
}
