export interface ReadyFilePayload {
  pid: number;
  port: number;
  readyAt: string;
}

export interface StartLocalFleetOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
  pollIntervalMs?: number;
  stdout?: { write(chunk: string): void };
  stderr?: { write(chunk: string): void };
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pidExists?: (pid: number) => boolean;
  readReadyFile?: (readyPath: string) => Promise<string | null>;
  readLogTail?: (logPath: string) => Promise<string>;
  spawnSupervisor?: (options: {
    logPath: string;
    readyPath: string;
    env: NodeJS.ProcessEnv;
    platform: NodeJS.Platform;
  }) => {
    pid?: number;
    once?(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
    once?(event: "error", listener: (error: Error) => void): void;
    unref?(): void;
  } | Promise<{
    pid?: number;
    once?(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
    once?(event: "error", listener: (error: Error) => void): void;
    unref?(): void;
  }>;
  spawnExistingInstanceFocus?: () => Promise<number>;
  killTree?: (pid: number, platform: NodeJS.Platform) => Promise<void>;
}

export function parseReadyFile(raw: string, expectedPid: number): ReadyFilePayload | null;
export function killProcessTree(pid: number, platform: NodeJS.Platform): Promise<void>;
export function runStartLocalFleet(options?: StartLocalFleetOptions): Promise<number>;