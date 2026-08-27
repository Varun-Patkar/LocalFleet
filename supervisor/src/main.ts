import { app, Tray, Menu, shell, BrowserWindow } from "electron";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HarnessProcess } from "./harness-process.ts";
import { runShutdown } from "./shutdown.ts";

const here = dirname(fileURLToPath(import.meta.url));

const HARNESS_PORT = 8799;
const APP_URL = `http://127.0.0.1:${HARNESS_PORT}`;

const harness = new HarnessProcess(HARNESS_PORT);
let tray: Tray | undefined;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    await harness.start();
    tray = new Tray(resolve(here, "../assets/tray.png"));
    tray.setToolTip("LocalFleet");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open", click: () => void shell.openExternal(APP_URL) },
        { label: "Exit", click: () => void onExit() },
      ]),
    );
  });
}

// Keep the app alive in the background even with no windows open.
app.on("window-all-closed", () => {});

async function onExit(): Promise<void> {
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

  await harness.stop();
  app.quit();
}
