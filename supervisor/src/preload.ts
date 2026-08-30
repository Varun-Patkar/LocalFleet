import { contextBridge, ipcRenderer } from "electron";
import { createRoutineBridge } from "./routine-authority.ts";

contextBridge.exposeInMainWorld(
  "localfleetDesktop",
  createRoutineBridge((channel, payload) => ipcRenderer.invoke(channel, payload)),
);