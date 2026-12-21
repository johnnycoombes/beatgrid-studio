import path from "path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { PythonBridge } from "./pythonBridge";

const bridge = new PythonBridge();
let mainWindow: BrowserWindow | null = null;

const AUDIO_FILTER_EXTENSIONS = [
  "mp3",
  "wav",
  "flac",
  "m4a",
  "aac",
  "ogg",
  "aiff",
  "aif",
  "opus",
  "wma",
];

function createWindow(): void {
  const isWin = process.platform === "win32";
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 700,
    backgroundColor: "#0a0c10",
    title: "Beatgrid Studio",
    ...(isWin
      ? {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: {
            color: "#0e1218",
            symbolColor: "#cbd5e1",
            height: 40,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  const devUrl =
    process.env.VITE_DEV_SERVER_URL ||
    (!app.isPackaged ? "http://127.0.0.1:5173" : "");
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle("backend:getState", () => bridge.getState());

  ipcMain.handle("backend:restart", async () => {
    return bridge.start();
  });

  ipcMain.handle("dialog:openAudioFiles", async () => {
    const result = await dialog.showOpenDialog({
      title: "Add Audio Tracks",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Audio Files", extensions: AUDIO_FILTER_EXTENSIONS },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle("dialog:openFolder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Select Folder to Batch Analyze",
      properties: ["openDirectory"],
    });
    return result.canceled || result.filePaths.length === 0
      ? null
      : result.filePaths[0];
  });

  ipcMain.handle(
    "dialog:saveExportFile",
    async (
      _event,
      options: {
        defaultName: string;
        format: "json" | "csv" | "rekordbox_xml";
      },
    ) => {
      const filtersByFormat: Record<
        "json" | "csv" | "rekordbox_xml",
        Electron.FileFilter[]
      > = {
        json: [{ name: "JSON Beatgrid", extensions: ["json"] }],
        csv: [{ name: "CSV Table", extensions: ["csv"] }],
        rekordbox_xml: [{ name: "Rekordbox XML", extensions: ["xml"] }],
      };

      const result = await dialog.showSaveDialog({
        title: "Save Export",
        defaultPath: options.defaultName,
        filters: filtersByFormat[options.format] || [
          { name: "All Files", extensions: ["*"] },
        ],
      });
      return result.canceled ? null : result.filePath || null;
    },
  );

  ipcMain.handle("dialog:selectExportDir", async () => {
    const result = await dialog.showOpenDialog({
      title: "Select Export Folder",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled || result.filePaths.length === 0
      ? null
      : result.filePaths[0];
  });

  ipcMain.handle(
    "shell:showItemInFolder",
    async (_event, targetPath: string) => {
      if (targetPath) {
        shell.showItemInFolder(targetPath);
      }
    },
  );
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  createWindow();
  await bridge.start();
  mainWindow?.webContents.send("backend:stateChanged", bridge.getState());
});

app.on("window-all-closed", async () => {
  await bridge.stop();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  void bridge.stop();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
