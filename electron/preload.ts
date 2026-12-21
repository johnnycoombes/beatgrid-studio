import { contextBridge, ipcRenderer, webUtils } from "electron";

export interface BackendState {
  baseUrl: string;
  port: number;
  status: "starting" | "ready" | "error";
  error?: string;
  logs: string[];
}

export interface BeatgridDesktopAPI {
  platform: NodeJS.Platform;
  getBackendState: () => Promise<BackendState>;
  restartBackend: () => Promise<BackendState>;
  onBackendStateChanged: (cb: (state: BackendState) => void) => () => void;
  openAudioFiles: () => Promise<string[]>;
  openFolder: () => Promise<string | null>;
  saveExportFile: (options: {
    defaultName: string;
    format: "json" | "csv" | "rekordbox_xml";
  }) => Promise<string | null>;
  selectExportDir: () => Promise<string | null>;
  showItemInFolder: (targetPath: string) => Promise<void>;
  getPathForFile: (file: File) => string;
}

const api: BeatgridDesktopAPI = {
  platform: process.platform,
  getBackendState: () => ipcRenderer.invoke("backend:getState"),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  onBackendStateChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BackendState) =>
      cb(state);
    ipcRenderer.on("backend:stateChanged", listener);
    return () => ipcRenderer.removeListener("backend:stateChanged", listener);
  },
  openAudioFiles: () => ipcRenderer.invoke("dialog:openAudioFiles"),
  openFolder: () => ipcRenderer.invoke("dialog:openFolder"),
  saveExportFile: (options) =>
    ipcRenderer.invoke("dialog:saveExportFile", options),
  selectExportDir: () => ipcRenderer.invoke("dialog:selectExportDir"),
  showItemInFolder: (targetPath) =>
    ipcRenderer.invoke("shell:showItemInFolder", targetPath),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return (file as File & { path?: string }).path || "";
    }
  },
};

contextBridge.exposeInMainWorld("beatgridAPI", api);
