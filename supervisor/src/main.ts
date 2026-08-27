import { app, Tray, Menu, shell } from "electron";
import { resolve } from "node:path";
import { HarnessProcess } from "./harness-process.ts";

const HARNESS_PORT = 8799;
const APP_URL = `http://127.0.0.1:${HARNESS_PORT}`;

const harness = new HarnessProcess(HARNESS_PORT);
let tray: Tray | undefined;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    await harness.start();
    tray = new Tray(resolve(import.meta.dirname, "../assets/tray.png"));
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
  await harness.stop();
  app.quit();
}
