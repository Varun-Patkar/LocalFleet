import { app, Tray, Menu, shell, BrowserWindow, clipboard, ipcMain } from "electron";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HarnessProcess } from "./harness-process.ts";
import { shouldRemoveOwnedReadyFile, staleReadyTempPaths } from "./ready-file.ts";
import { runShutdown } from "./shutdown.ts";
import { APP_URL, classifyNavigationTarget, classifyOpenLinkTarget } from "./url-policy.ts";
import { createWindowLifecycle, type WindowLifecycle } from "./window-lifecycle.ts";
import { mainWindowChromeOptions, mainWindowUrl } from "./window-options.ts";
import { createRoutineHttpRequest, registerRoutineIpc } from "./routine-authority.ts";

const here = dirname(fileURLToPath(import.meta.url));

const HARNESS_PORT = 8799;
const DATA_DIR = process.env.LOCALFLEET_DATA_DIR || resolve(homedir(), ".localfleet");
const READY_PATH = resolve(DATA_DIR, "supervisor-ready.json");

const uiBearer = randomBytes(32).toString("base64url");
const harness = new HarnessProcess(HARNESS_PORT, 30_000, uiBearer);
registerRoutineIpc(ipcMain, createRoutineHttpRequest(APP_URL, uiBearer), APP_URL);
let tray: Tray | undefined;
let mainWindow: BrowserWindow | undefined;
let lifecycle: WindowLifecycle | undefined;
let exitPromise: Promise<void> | undefined;

function clearStaleReadyFile(): void {
  for (const tempPath of staleReadyTempPaths(READY_PATH, process.pid)) {
    rmSync(tempPath, { force: true });
  }
  rmSync(READY_PATH, { force: true });
}

function writeReadyFile(): void {
  mkdirSync(DATA_DIR, { recursive: true });
  const tempPath = `${READY_PATH}.${process.pid}.tmp`;
  writeFileSync(
    tempPath,
    JSON.stringify({
      pid: process.pid,
      port: HARNESS_PORT,
      readyAt: new Date().toISOString(),
    }),
  );
  renameSync(tempPath, READY_PATH);
}

function removeOwnedReadyFile(): void {
  if (!existsSync(READY_PATH)) {
    return;
  }

  try {
    if (shouldRemoveOwnedReadyFile(readFileSync(READY_PATH, "utf8"), process.pid)) {
      rmSync(READY_PATH, { force: true });
    }
  } catch (error) {
    console.warn("LocalFleet supervisor could not verify ready-file ownership during cleanup", error);
  }
}

function installExternalNavigationHandlers(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (classifyNavigationTarget(url) === "external-http") {
      void shell.openExternal(url);
      return { action: "deny" };
    }

    return { action: classifyNavigationTarget(url) === "internal" ? "allow" : "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    const disposition = classifyNavigationTarget(url);
    if (disposition !== "internal") {
      event.preventDefault();
    }
    if (disposition === "external-http") {
      void shell.openExternal(url);
    }
  });
}

function installContextMenu(window: BrowserWindow): void {
  window.webContents.on("context-menu", (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];

    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        template.push({ label: suggestion, click: () => window.webContents.replaceMisspelling(suggestion) });
      }
      if (params.dictionarySuggestions.length > 0) {
        template.push({ type: "separator" });
      }
      template.push({ label: "Add to Dictionary", click: () => window.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    }

    if (params.isEditable) {
      if (template.length > 0) {
        template.push({ type: "separator" });
      }
      template.push(
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "selectAll" },
      );
    } else if (params.selectionText.trim().length > 0) {
      if (template.length > 0) {
        template.push({ type: "separator" });
      }
      template.push({ role: "copy" }, { role: "selectAll" });
    }

    if (params.linkURL) {
      if (template.length > 0) {
        template.push({ type: "separator" });
      }
      template.push(
        {
          label: "Open Link",
          click: () => {
            const disposition = classifyOpenLinkTarget(params.linkURL);
            if (disposition === "external-http") {
              void shell.openExternal(params.linkURL);
              return;
            }
            if (disposition === "internal") {
              void window.loadURL(params.linkURL);
            }
          },
        },
        {
          label: "Copy Link Address",
          click: () => clipboard.writeText(params.linkURL),
        },
      );
    }

    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window });
    }
  });
}

async function waitForMainWindowReady(window: BrowserWindow): Promise<void> {
  await new Promise<void>((resolveReady) => {
    window.webContents.once("did-finish-load", () => resolveReady());
  });
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#101418",
    title: "LocalFleet",
    ...mainWindowChromeOptions(process.platform),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: resolve(here, "preload.cjs"),
    },
  });

  installExternalNavigationHandlers(window);
  installContextMenu(window);
  return window;
}

function createTray(): Tray {
  const nextTray = new Tray(resolve(here, "../assets/tray.png"));
  nextTray.setToolTip("LocalFleet");
  nextTray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open", click: () => lifecycle?.show() },
      { label: "Exit", click: () => void onExit() },
    ]),
  );
  nextTray.on("double-click", () => lifecycle?.show());
  return nextTray;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => lifecycle?.show());
  app.whenReady().then(async () => {
    clearStaleReadyFile();
    await harness.start();
    tray = createTray();
    mainWindow = createMainWindow();
    lifecycle = createWindowLifecycle(mainWindow);
    mainWindow.on("close", (event) => lifecycle?.handleClose(event));
    const rendererReady = waitForMainWindowReady(mainWindow);
    await mainWindow.loadURL(mainWindowUrl(APP_URL, process.platform));
    await rendererReady;
    writeReadyFile();
    lifecycle.markReady();
    lifecycle.show();
  }).catch((error) => {
    console.error("LocalFleet supervisor startup failed", error);
    removeOwnedReadyFile();
    void harness.stop().finally(() => app.exit(1));
  });
}

// Keep the app alive in the background even with no windows open.
app.on("window-all-closed", () => {});
app.on("activate", () => lifecycle?.show());

async function onExit(): Promise<void> {
  if (exitPromise) {
    return exitPromise;
  }

  lifecycle?.beginQuit();
  exitPromise = performExit();
  await exitPromise;
}

async function performExit(): Promise<void> {
  const win = new BrowserWindow({
    width: 320,
    height: 200,
    alwaysOnTop: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: "LocalFleet",
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  await win.loadFile(resolve(here, "../shutdown.html"));

  const post = async (path: string) => {
    try {
      await fetch(`${APP_URL}${path}`, { method: "POST" });
    } catch {
      // harness may already be gone — cleanup is best-effort.
    }
  };

  for await (const progress of runShutdown({
    stopTurns: () => post("/admin/stop-turns"),
    stopContainers: () => post("/admin/stop-containers"),
    flush: () => post("/admin/flush"),
  })) {
    win.webContents.send("progress", progress);
  }

  tray?.destroy();
  tray = undefined;
  removeOwnedReadyFile();
  await harness.stop();
  app.quit();
}
