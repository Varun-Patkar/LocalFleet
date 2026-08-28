export interface ReadyFilePayload {
  pid: number;
  port: number;
  readyAt: string;
}

export interface PnpmInvocation {
  command: string;
  args: string[];
}

export interface StartLocalFleetOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
  focusTimeoutMs?: number;
  pollIntervalMs?: number;
  stdout?: { write(chunk: string): void };
  stderr?: { write(chunk: string): void };
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pidExists?: (pid: number) => boolean;
  readReadyFile?: (readyPath: string) => Promise<string | null>;
  readLogTail?: (logPath: string) => Promise<string>;
  openLogFile?: (logPath: string) => number;
  closeLogFile?: (fd: number) => void;
  spawnProcess?: typeof import("node:child_process").spawn;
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
  spawnExistingInstanceFocus?: () => number | {
    pid?: number;
    kill?(): void;
    once?(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
    once?(event: "error", listener: (error: Error) => void): void;
  } | Promise<number | {
    pid?: number;
    kill?(): void;
    once?(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
    once?(event: "error", listener: (error: Error) => void): void;
  }>;
  killTree?: (pid: number, platform: NodeJS.Platform) => Promise<void>;
}

export function parseReadyFile(raw: string, expectedPid: number): ReadyFilePayload | null;
export function pnpmInvocation(platform: NodeJS.Platform, env?: NodeJS.ProcessEnv): PnpmInvocation;
export function killProcessTree(pid: number, platform: NodeJS.Platform): Promise<void>;
export function runStartLocalFleet(options?: StartLocalFleetOptions): Promise<number>;