import { app, Tray, Menu, shell, BrowserWindow, clipboard } from "electron";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HarnessProcess } from "./harness-process.ts";
import { runShutdown } from "./shutdown.ts";
import { createWindowLifecycle, type WindowLifecycle } from "./window-lifecycle.ts";

const here = dirname(fileURLToPath(import.meta.url));

const HARNESS_PORT = 8799;
const APP_URL = `http://127.0.0.1:${HARNESS_PORT}`;

const harness = new HarnessProcess(HARNESS_PORT);
let tray: Tray | undefined;
let mainWindow: BrowserWindow | undefined;
let lifecycle: WindowLifecycle | undefined;
let exitPromise: Promise<void> | undefined;

function isInternalAppUrl(target: string): boolean {
  try {
    const appUrl = new URL(APP_URL);
    const url = new URL(target);
    return url.origin === appUrl.origin;
  } catch {
    return false;
  }
}

function isExternalHttpUrl(target: string): boolean {
  try {
    const url = new URL(target);
    return (url.protocol === "http:" || url.protocol === "https:") && !isInternalAppUrl(target);
  } catch {
    return false;
  }
}

function installExternalNavigationHandlers(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalHttpUrl(url)) {
      void shell.openExternal(url);
      return { action: "deny" };
    }

    return { action: isInternalAppUrl(url) ? "allow" : "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isExternalHttpUrl(url)) {
      event.preventDefault();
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
            if (isExternalHttpUrl(params.linkURL)) {
              void shell.openExternal(params.linkURL);
              return;
            }
            void window.loadURL(params.linkURL);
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
    titleBarStyle: "hidden",
    titleBarOverlay: process.platform === "win32" ? { color: "#101418", symbolColor: "#f5f7fa", height: 60 } : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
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
    await harness.start();
    tray = createTray();
    mainWindow = createMainWindow();
    lifecycle = createWindowLifecycle(mainWindow);
    mainWindow.on("close", (event) => lifecycle?.handleClose(event));
    const rendererReady = waitForMainWindowReady(mainWindow);
    await mainWindow.loadURL(APP_URL);
    await rendererReady;
    lifecycle.markReady();
    lifecycle.show();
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
  await harness.stop();
  app.quit();
}
