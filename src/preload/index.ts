import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Api, AppState, MenuAction, MenuFile, TimerCommand } from "../shared/ipc";

const api: Api = {
  send(command: TimerCommand) {
    ipcRenderer.send("command", command);
  },
  onState(callback: (state: AppState) => void) {
    const handler = (_event: IpcRendererEvent, state: AppState) => {
      callback(state);
    };
    ipcRenderer.on("state", handler);
    return () => {
      ipcRenderer.removeListener("state", handler);
    };
  },
  getReportsBetween(from: string, to: string) {
    return ipcRenderer.invoke("reports:between", from, to);
  },
  getVmixThumb(key: string) {
    return ipcRenderer.invoke("vmix:thumb", key);
  },
  openPictures() {
    ipcRenderer.send("monitor:pictures");
  },
  setVmixVideo(live: boolean, preview: boolean) {
    ipcRenderer.send("vmix:video", live, preview);
  },
  getReport(id: string) {
    return ipcRenderer.invoke("report:get", id);
  },
  onMenu(callback: (action: MenuAction, file?: MenuFile) => void) {
    const handler = (_event: IpcRendererEvent, action: MenuAction, file?: MenuFile) => callback(action, file);
    ipcRenderer.on("menu", handler);
    return () => {
      ipcRenderer.removeListener("menu", handler);
    };
  },
};

// Ports can't cross the context bridge, only a window message.
ipcRenderer.on("monitor:pictures", (event) => window.postMessage("monitor:pictures", "*", event.ports));

contextBridge.exposeInMainWorld("api", api);
