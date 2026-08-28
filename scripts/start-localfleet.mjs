import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_FOCUS_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_INTERVAL_MS = 250;
const READY_FILENAME = "supervisor-ready.json";

function resolveDataDir(env = process.env) {
  return env.LOCALFLEET_DATA_DIR || join(homedir(), ".localfleet");
}

function resolveLauncherPaths(env = process.env) {
  const dataDir = resolveDataDir(env);
  const logsDir = join(dataDir, "logs");
  return {
    dataDir,
    logsDir,
    readyPath: join(dataDir, READY_FILENAME),
    logPath: join(logsDir, "supervisor.log"),
  };
}

function parseReadyRecord(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.pid === "number" &&
      Number.isInteger(parsed.pid) &&
      parsed.pid > 0 &&
      typeof parsed?.port === "number" &&
      Number.isInteger(parsed.port) &&
      parsed.port > 0 &&
      typeof parsed?.readyAt === "string" &&
      parsed.readyAt.length > 0
    ) {
      return parsed;
    }
  } catch {
    return null;
  }

  return null;
}

export function parseReadyFile(raw, expectedPid) {
  const parsed = parseReadyRecord(raw);
  if (!parsed || parsed.pid !== expectedPid) {
    return null;
  }
  return parsed;
}

function detachedReadyRecord(raw, platform, expectedPid, pidExists, previousReadyRaw = null) {
  if (platform === "win32") {
    const parsed = parseReadyRecord(raw);
    return parsed && raw !== previousReadyRaw && pidExists(parsed.pid) ? parsed : null;
  }

  return parseReadyFile(raw, expectedPid);
}

async function defaultReadReadyFile(readyPath) {
  if (!existsSync(readyPath)) {
    return null;
  }
  return readFileSync(readyPath, "utf8");
}

async function defaultReadLogTail(logPath, lineCount = 40) {
  if (!existsSync(logPath)) {
    return "";
  }

  const lines = readFileSync(logPath, "utf8").trimEnd().split(/\r?\n/);
  return lines.slice(-lineCount).join("\n");
}

function defaultPidExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultSleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function defaultOpenLogFile(logPath) {
  mkdirSync(dirname(logPath), { recursive: true });
  return openSync(logPath, "a");
}

function defaultCloseLogFile(fd) {
  closeSync(fd);
}

const PNPM_START_ARGS = ["--filter", "@localfleet/supervisor", "start"];
const PNPM_START_COMMAND = "pnpm --filter @localfleet/supervisor start";

export function pnpmInvocation(platform, env = process.env) {
  if (platform === "win32") {
    return {
      command: env.ComSpec || env.COMSPEC || process.env.ComSpec || process.env.COMSPEC || "cmd.exe",
      args: ["/d", "/s", "/c", PNPM_START_COMMAND],
    };
  }

  return {
    command: "pnpm",
    args: PNPM_START_ARGS,
  };
}

function defaultSpawnSupervisor({ logPath, platform, env, openLogFile, closeLogFile, spawnProcess }) {
  const logFd = openLogFile(logPath);
  const invocation = pnpmInvocation(platform, env);
  try {
    return spawnProcess(invocation.command, invocation.args, {
      cwd: REPO_ROOT,
      env,
      detached: true,
      stdio: ["ignore", logFd, logFd],
      shell: false,
      windowsHide: true,
    });
  } finally {
    closeLogFile(logFd);
  }
}

function defaultSpawnExistingInstanceFocus({ platform, env, spawnProcess }) {
  const invocation = pnpmInvocation(platform, env);
  return spawnProcess(invocation.command, invocation.args, {
    cwd: REPO_ROOT,
    env,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
  });
}

async function waitForExistingInstanceFocus({ child, focusTimeoutMs, pollIntervalMs, killTree, platform, now, sleep }) {
  if (typeof child === "number") {
    return child === 0
      ? { kind: "focused" }
      : { kind: "error", error: new Error(`focus launcher exited with code ${child}`) };
  }

  let childExit = null;
  let childError = null;
  child.once?.("exit", (code, signal) => {
    childExit = { code, signal };
  });
  child.once?.("error", (error) => {
    childError = error;
  });

  const deadline = now() + focusTimeoutMs;
  while (now() <= deadline) {
    if (childError) {
      return { kind: "error", error: childError };
    }
    if (childExit) {
      if (childExit.code === 0) {
        return { kind: "focused" };
      }
      return {
        kind: "error",
        error: new Error(`focus launcher exited with code ${childExit.code ?? "null"} signal ${childExit.signal ?? "null"}`),
      };
    }
    await sleep(pollIntervalMs);
  }

  if (child.pid) {
    await killTree(child.pid, platform);
  } else {
    child.kill?.();
  }
  return { kind: "timeout" };
}

export async function killProcessTree(pid, platform) {
  if (!pid) {
    return;
  }

  if (platform === "win32") {
    await new Promise((resolveKill, rejectKill) => {
      const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("error", rejectKill);
      killer.once("exit", (code) => {
        if (code === 0 || code === 128 || code === 255) {
          resolveKill();
          return;
        }
        rejectKill(new Error(`taskkill exited with code ${code ?? "null"}`));
      });
    });
    return;
  }

  try {
    process.kill(-pid, "SIGTERM");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
      return;
    }
    throw error;
  }
}

async function reportFailure({ stderr, message, logPath, readLogTail }) {
  stderr.write(`${message}\n`);
  const tail = await readLogTail(logPath);
  if (tail.trim().length > 0) {
    stderr.write(`${tail}\n`);
  }
}

export async function runStartLocalFleet(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const focusTimeoutMs = options.focusTimeoutMs ?? DEFAULT_FOCUS_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pidExists = options.pidExists ?? defaultPidExists;
  const readReadyFile = options.readReadyFile ?? defaultReadReadyFile;
  const readLogTail = options.readLogTail ?? defaultReadLogTail;
  const openLogFile = options.openLogFile ?? defaultOpenLogFile;
  const closeLogFile = options.closeLogFile ?? defaultCloseLogFile;
  const spawnProcess = options.spawnProcess ?? spawn;
  const spawnSupervisor =
    options.spawnSupervisor ??
    ((spawnOptions) => defaultSpawnSupervisor({ ...spawnOptions, platform, env, openLogFile, closeLogFile, spawnProcess }));
  const spawnExistingInstanceFocus =
    options.spawnExistingInstanceFocus ??
    (() => defaultSpawnExistingInstanceFocus({ platform, env, spawnProcess }));
  const killTree = options.killTree ?? killProcessTree;
  const { logPath, readyPath } = resolveLauncherPaths(env);

  const existingReadyRaw = await readReadyFile(readyPath);
  const existingReady = parseReadyRecord(existingReadyRaw);
  if (existingReady && pidExists(existingReady.pid)) {
    stdout.write(`LocalFleet is already running (pid ${existingReady.pid}). Focusing existing window.\n`);
    const focusChild = await spawnExistingInstanceFocus();
    const focusResult = await waitForExistingInstanceFocus({
      child: focusChild,
      focusTimeoutMs,
      pollIntervalMs,
      killTree,
      platform,
      now,
      sleep,
    });
    if (focusResult.kind === "focused") {
      return 0;
    }
    if (focusResult.kind === "error") {
      await reportFailure({
        stderr,
        message: `LocalFleet existing-instance focus failed: ${focusResult.error.message}`,
        logPath,
        readLogTail,
      });
      return 1;
    }
  }

  let child;
  try {
    child = await spawnSupervisor({ logPath, readyPath, env, platform });
  } catch (error) {
    await reportFailure({
      stderr,
      message: error instanceof Error ? error.message : String(error),
      logPath,
      readLogTail,
    });
    return 1;
  }
  const childPid = child?.pid;
  if (!childPid) {
    await reportFailure({
      stderr,
      message: "Failed to launch the LocalFleet supervisor.",
      logPath,
      readLogTail,
    });
    return 1;
  }

  let childExit = null;
  let childError = null;
  child.once?.("exit", (code, signal) => {
    childExit = { code, signal };
  });
  child.once?.("error", (error) => {
    childError = error;
  });

  const deadline = now() + timeoutMs;
  while (now() <= deadline) {
    const ready = detachedReadyRecord(await readReadyFile(readyPath), platform, childPid, pidExists, existingReadyRaw);
    if (ready) {
      child.unref?.();
      stdout.write(`LocalFleet is ready on port ${ready.port}. Detached supervisor pid ${ready.pid}.\n`);
      return 0;
    }

    if (childError) {
      await killTree(childPid, platform);
      await reportFailure({
        stderr,
        message: `LocalFleet supervisor failed to start: ${childError.message}`,
        logPath,
        readLogTail,
      });
      return 1;
    }

    if (childExit && platform !== "win32") {
      await killTree(childPid, platform);
      await reportFailure({
        stderr,
        message: `LocalFleet supervisor exited before readiness (code ${childExit.code ?? "null"}, signal ${childExit.signal ?? "null"}).`,
        logPath,
        readLogTail,
      });
      return 1;
    }

    await sleep(pollIntervalMs);
  }

  await killTree(childPid, platform);
  await reportFailure({
    stderr,
    message: `Timed out waiting for LocalFleet readiness after ${timeoutMs}ms.`,
    logPath,
    readLogTail,
  });
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runStartLocalFleet()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(async (error) => {
      const { logPath } = resolveLauncherPaths(process.env);
      await reportFailure({
        stderr: process.stderr,
        message: error instanceof Error ? error.message : String(error),
        logPath,
        readLogTail: defaultReadLogTail,
      });
      process.exitCode = 1;
    });
}