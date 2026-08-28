import { describe, expect, test, vi } from "vitest";
import { parseReadyFile, pnpmInvocation, runStartLocalFleet } from "../../scripts/start-localfleet.mjs";
import { shouldRemoveOwnedReadyFile, staleReadyTempPaths } from "./ready-file.ts";

describe("parseReadyFile", () => {
  test("returns the readiness payload only for the expected pid", () => {
    expect(parseReadyFile(JSON.stringify({ pid: 42, port: 8799, readyAt: "now" }), 42)).toEqual({
      pid: 42,
      port: 8799,
      readyAt: "now",
    });
  });

  test("returns null for invalid json", () => {
    expect(parseReadyFile("not json", 42)).toBeNull();
  });

  test("returns null for a different pid", () => {
    expect(parseReadyFile(JSON.stringify({ pid: 41, port: 8799, readyAt: "now" }), 42)).toBeNull();
  });
});

describe("pnpmInvocation", () => {
  test("uses cmd.exe with a constant command boundary for detached supervisor on Windows", () => {
    const env = { ComSpec: "C:/Windows/System32/cmd.exe", LOCALFLEET_DATA_DIR: "C:/tmp/localfleet" };

    expect(pnpmInvocation("win32", env)).toEqual({
      command: "C:/Windows/System32/cmd.exe",
      args: ["/d", "/s", "/c", 'pnpm --filter @localfleet/supervisor start'],
    });
  });

  test("keeps direct pnpm invocation on POSIX", () => {
    expect(pnpmInvocation("linux", { LOCALFLEET_DATA_DIR: "/tmp/localfleet" })).toEqual({
      command: "pnpm",
      args: ["--filter", "@localfleet/supervisor", "start"],
    });
  });
});

test("threads the provided env into the detached Windows supervisor spawn", async () => {
  const child = {
    pid: 4242,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const spawnProcess = vi.fn(() => child as never);
  const env = { ComSpec: "C:/Windows/System32/cmd.exe", LOCALFLEET_DATA_DIR: "C:/tmp/localfleet", TEST_TOKEN: "abc123" };
  // No preexisting ready file, then a freshly written record for a live Electron pid:
  // on Windows readiness requires a changed record whose own pid is alive.
  const readReadyFile = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValue(JSON.stringify({ pid: 4242, port: 8799, readyAt: "now" }));

  const exitCode = await runStartLocalFleet({
    env,
    platform: "win32",
    timeoutMs: 10,
    pollIntervalMs: 1,
    spawnExistingInstanceFocus: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile,
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 4242,
    now: () => 0,
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    openLogFile: vi.fn(() => 77),
    closeLogFile: vi.fn(),
    spawnProcess,
  });

  expect(exitCode).toBe(0);
  expect(child.unref).toHaveBeenCalledOnce();
  expect(spawnProcess).toHaveBeenCalledWith(
    "C:/Windows/System32/cmd.exe",
    ["/d", "/s", "/c", 'pnpm --filter @localfleet/supervisor start'],
    expect.objectContaining({
      env,
      shell: false,
      detached: true,
      windowsHide: true,
    }),
  );
});

test("threads the provided env into the existing-instance focus Windows spawn", async () => {
  const spawnProcess = vi.fn(() => 0 as never);
  const env = { ComSpec: "C:/Windows/System32/cmd.exe", LOCALFLEET_DATA_DIR: "C:/tmp/localfleet", TEST_TOKEN: "focus123" };

  const exitCode = await runStartLocalFleet({
    env,
    platform: "win32",
    spawnProcess,
    spawnSupervisor: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile: vi.fn(async () => JSON.stringify({ pid: 55, port: 8799, readyAt: "now" })),
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 55,
    now: () => 0,
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
  });

  expect(exitCode).toBe(0);
  expect(spawnProcess).toHaveBeenCalledWith(
    "C:/Windows/System32/cmd.exe",
    ["/d", "/s", "/c", 'pnpm --filter @localfleet/supervisor start'],
    expect.objectContaining({
      env,
      shell: false,
      stdio: "inherit",
      windowsHide: true,
    }),
  );
});

test("kills the spawned process tree and reports log tail on timeout", async () => {
  const stdout = { write: vi.fn() };
  const stderr = { write: vi.fn() };
  const child = {
    pid: 4242,
    exitCode: null,
    signalCode: null,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const killTree = vi.fn(async () => {});
  const spawnSupervisor = vi.fn(() => child);
  const readReadyFile = vi.fn(async () => null);
  const readLogTail = vi.fn(async () => "supervisor boot log");
  const sleep = vi.fn(async () => {});

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "win32",
    timeoutMs: 25,
    pollIntervalMs: 10,
    spawnSupervisor,
    spawnExistingInstanceFocus: vi.fn(),
    killTree,
    readReadyFile,
    readLogTail,
    pidExists: () => true,
    now: (() => {
      let tick = 0;
      return () => {
        tick += 10;
        return tick;
      };
    })(),
    sleep,
    stdout,
    stderr,
  });

  expect(exitCode).toBe(1);
  expect(spawnSupervisor).toHaveBeenCalledOnce();
  expect(killTree).toHaveBeenCalledWith(4242, "win32");
  expect(child.unref).not.toHaveBeenCalled();
  expect(readLogTail).toHaveBeenCalledOnce();
  expect(String(stderr.write.mock.calls[0]?.[0] ?? "")).toContain("Timed out waiting for LocalFleet readiness");
  expect(String(stderr.write.mock.calls[1]?.[0] ?? "")).toContain("supervisor boot log");
});

test("focuses an existing ready instance instead of starting another supervisor", async () => {
  const spawnSupervisor = vi.fn();
  const spawnExistingInstanceFocus = vi.fn(async () => 0);

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "linux",
    spawnSupervisor,
    spawnExistingInstanceFocus,
    killTree: vi.fn(async () => {}),
    readReadyFile: vi.fn(async () => JSON.stringify({ pid: 55, port: 8799, readyAt: "now" })),
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 55,
    now: () => 0,
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
  });

  expect(exitCode).toBe(0);
  expect(spawnSupervisor).not.toHaveBeenCalled();
  expect(spawnExistingInstanceFocus).toHaveBeenCalledOnce();
});

test("closes the parent log descriptor after spawning the detached supervisor", async () => {
  const child = {
    pid: 4242,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const openLogFile = vi.fn(() => 99);
  const closeLogFile = vi.fn();
  const spawnProcess = vi.fn(() => child as never);

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "linux",
    timeoutMs: 10,
    pollIntervalMs: 1,
    spawnExistingInstanceFocus: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile: vi.fn(async () => JSON.stringify({ pid: 4242, port: 8799, readyAt: "now" })),
    readLogTail: vi.fn(async () => ""),
    pidExists: () => false,
    now: () => 0,
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    openLogFile,
    closeLogFile,
    spawnProcess,
  });

  expect(exitCode).toBe(0);
  expect(openLogFile).toHaveBeenCalledOnce();
  expect(closeLogFile).toHaveBeenCalledOnce();
  expect(closeLogFile).toHaveBeenCalledWith(99);
  expect(spawnProcess).toHaveBeenCalledOnce();
});

test("closes the parent log descriptor when detached spawn throws", async () => {
  const closeLogFile = vi.fn();
  const stderr = { write: vi.fn() };
  const spawnProcess = vi.fn(() => {
    throw new Error("spawn failed");
  });

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "linux",
    spawnExistingInstanceFocus: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile: vi.fn(async () => null),
    readLogTail: vi.fn(async () => ""),
    pidExists: () => false,
    now: () => 0,
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr,
    openLogFile: vi.fn(() => 77),
    closeLogFile,
    spawnProcess,
  });

  expect(exitCode).toBe(1);
  expect(closeLogFile).toHaveBeenCalledOnce();
  expect(closeLogFile).toHaveBeenCalledWith(77);
  expect(spawnProcess).toHaveBeenCalledOnce();
  expect(String(stderr.write.mock.calls[0]?.[0] ?? "")).toContain("spawn failed");
});

test("times out an existing-instance focus launch and falls back to normal startup", async () => {
  const focusedChild = {
    pid: 9001,
    kill: vi.fn(),
    once: vi.fn(),
  };
  const supervisorChild = {
    pid: 4242,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const killTree = vi.fn(async () => {});
  const sleep = vi.fn(async () => {});

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "win32",
    timeoutMs: 20,
    pollIntervalMs: 5,
    spawnSupervisor: vi.fn(() => supervisorChild),
    spawnExistingInstanceFocus: vi.fn(async () => focusedChild),
    killTree,
    readReadyFile: vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify({ pid: 55, port: 8799, readyAt: "stale" }))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify({ pid: 4242, port: 8799, readyAt: "now" })),
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 55 || pid === 4242,
    now: (() => {
      let tick = 0;
      return () => {
        tick += 5;
        return tick;
      };
    })(),
    sleep,
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    focusTimeoutMs: 10_000,
  });

  expect(exitCode).toBe(0);
  expect(killTree).toHaveBeenCalledWith(9001, "win32");
  expect(supervisorChild.unref).toHaveBeenCalledOnce();
});

test("returns success when matching readiness appears during polling and detaches the child", async () => {
  const child = {
    pid: 4242,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const readReadyFile = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(JSON.stringify({ pid: 4242, port: 8799, readyAt: "now" }));

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "/tmp/localfleet" },
    platform: "linux",
    timeoutMs: 30,
    pollIntervalMs: 10,
    spawnSupervisor: vi.fn(() => child),
    spawnExistingInstanceFocus: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile,
    readLogTail: vi.fn(async () => ""),
    pidExists: () => false,
    now: (() => {
      let tick = 0;
      return () => {
        tick += 10;
        return tick;
      };
    })(),
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
  });

  expect(exitCode).toBe(0);
  expect(readReadyFile).toHaveBeenCalledTimes(3);
  expect(child.unref).toHaveBeenCalledOnce();
});

test("keeps polling on Windows when the detached wrapper exits before Electron writes readiness", async () => {
  let onExit: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
  const child = {
    pid: 4242,
    once: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      if (event === "exit") {
        onExit = listener as (code: number | null, signal: NodeJS.Signals | null) => void;
      }
    }),
    unref: vi.fn(),
  };
  const readReadyFile = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(JSON.stringify({ pid: 9164, port: 8799, readyAt: "now" }));
  const sleep = vi.fn(async () => {
    onExit?.(1, null);
  });

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "C:/tmp/localfleet" },
    platform: "win32",
    timeoutMs: 20,
    pollIntervalMs: 10,
    spawnSupervisor: vi.fn(() => child),
    spawnExistingInstanceFocus: vi.fn(),
    killTree: vi.fn(async () => {}),
    readReadyFile,
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 9164,
    now: (() => {
      let tick = 0;
      return () => {
        tick += 10;
        return tick;
      };
    })(),
    sleep,
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
  });

  expect(exitCode).toBe(0);
  expect(readReadyFile).toHaveBeenCalledTimes(2);
  expect(child.unref).toHaveBeenCalledOnce();
});

test("ignores an unchanged preexisting Windows ready file until a new detached supervisor rewrites it", async () => {
  const existingReady = JSON.stringify({ pid: 55, port: 8799, readyAt: "existing" });
  const child = {
    pid: 4242,
    once: vi.fn(),
    unref: vi.fn(),
  };
  const readReadyFile = vi
    .fn()
    .mockResolvedValueOnce(existingReady)
    .mockResolvedValueOnce(existingReady)
    .mockResolvedValueOnce(JSON.stringify({ pid: 9164, port: 8799, readyAt: "new" }));

  const exitCode = await runStartLocalFleet({
    env: { LOCALFLEET_DATA_DIR: "C:/tmp/localfleet" },
    platform: "win32",
    timeoutMs: 30,
    pollIntervalMs: 10,
    spawnSupervisor: vi.fn(() => child),
    spawnExistingInstanceFocus: vi.fn(async () => ({ pid: 9001, kill: vi.fn(), once: vi.fn() })),
    killTree: vi.fn(async () => {}),
    readReadyFile,
    readLogTail: vi.fn(async () => ""),
    pidExists: (pid: number) => pid === 55 || pid === 9164,
    now: (() => {
      let tick = 0;
      return () => {
        tick += 10;
        return tick;
      };
    })(),
    sleep: vi.fn(async () => {}),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    focusTimeoutMs: 0,
  });

  expect(exitCode).toBe(0);
  expect(readReadyFile).toHaveBeenCalledTimes(3);
  expect(child.unref).toHaveBeenCalledOnce();
});

describe("ready-file helpers", () => {
  test("targets only the current pid temp file for stale cleanup", () => {
    expect(staleReadyTempPaths("/tmp/supervisor-ready.json", 42)).toEqual(["/tmp/supervisor-ready.json.42.tmp"]);
  });

  test("keeps the ready file when parsing fails during owned-file removal", () => {
    expect(shouldRemoveOwnedReadyFile("not json", 42)).toBe(false);
  });

  test("removes the ready file only when it still belongs to the current pid", () => {
    expect(shouldRemoveOwnedReadyFile(JSON.stringify({ pid: 42 }), 42)).toBe(true);
    expect(shouldRemoveOwnedReadyFile(JSON.stringify({ pid: 41 }), 42)).toBe(false);
  });
});