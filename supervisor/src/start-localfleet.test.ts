import { describe, expect, test, vi } from "vitest";
import { parseReadyFile, runStartLocalFleet } from "../../scripts/start-localfleet.mjs";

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