import { ChildProcess, execFile, spawn } from "child_process";
import fs from "fs";
import http from "http";
import net from "net";
import path from "path";
import { app } from "electron";

export interface BackendState {
  baseUrl: string;
  port: number;
  status: "starting" | "ready" | "error";
  error?: string;
  logs: string[];
}

const MAX_LOG_LINES = 150;

function findFreePort(preferred: number): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        const port =
          typeof addr === "object" && addr ? addr.port : preferred + 1;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, "127.0.0.1", () => {
      server.close(() => resolve(preferred));
    });
  });
}

function httpGetJson(url: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        raw += chunk;
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("Health check timeout"));
    });
  });
}

export class PythonBridge {
  private proc: ChildProcess | null = null;
  private state: BackendState = {
    baseUrl: "http://127.0.0.1:18421",
    port: 18421,
    status: "starting",
    logs: [],
  };

  private pushLog(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    this.state.logs.push(trimmed);
    if (this.state.logs.length > MAX_LOG_LINES) {
      this.state.logs.splice(0, this.state.logs.length - MAX_LOG_LINES);
    }
  }

  public getState(): BackendState {
    return {
      ...this.state,
      logs: [...this.state.logs],
    };
  }

  private resolveLaunchCommand(port: number): {
    command: string;
    args: string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
  } {
    const isWin = process.platform === "win32";
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      BEATGRID_PORT: String(port),
      PYTHONUNBUFFERED: "1",
    };

    // 1. Packaged app: look for PyInstaller bundled beatgrid-engine.exe in resources/
    if (app.isPackaged) {
      const resourcesDir = process.resourcesPath;
      const bundledExe = path.join(
        resourcesDir,
        "beatgrid-engine",
        isWin ? "beatgrid-engine.exe" : "beatgrid-engine",
      );
      const bundledModels = path.join(resourcesDir, "models");
      const bundledFfmpeg = path.join(
        resourcesDir,
        "bin",
        isWin ? "ffmpeg.exe" : "ffmpeg",
      );

      if (fs.existsSync(bundledModels)) {
        env.BEATGRID_MODELS_DIR = bundledModels;
      }
      if (fs.existsSync(bundledFfmpeg)) {
        env.FFMPEG_PATH = bundledFfmpeg;
      }
      if (fs.existsSync(bundledExe)) {
        return {
          command: bundledExe,
          args: ["--host", "127.0.0.1", "--port", String(port)],
          cwd: path.dirname(bundledExe),
          env,
        };
      }
    }

    // 2. Development mode: use backend/.venv if present, else system python
    const projectRoot = app.isPackaged
      ? process.resourcesPath
      : path.resolve(__dirname, "..");
    const backendDir = path.join(projectRoot, "backend");
    const serverScript = path.join(backendDir, "server.py");

    const venvPython = isWin
      ? path.join(backendDir, ".venv", "Scripts", "python.exe")
      : path.join(backendDir, ".venv", "bin", "python");

    const rootVenvPython = isWin
      ? path.join(projectRoot, ".venv", "Scripts", "python.exe")
      : path.join(projectRoot, ".venv", "bin", "python");

    let pythonBin = process.env.BEATGRID_PYTHON || "";
    if (!pythonBin && fs.existsSync(venvPython)) {
      pythonBin = venvPython;
    } else if (!pythonBin && fs.existsSync(rootVenvPython)) {
      pythonBin = rootVenvPython;
    } else if (!pythonBin) {
      pythonBin = isWin ? "python" : "python3";
    }

    return {
      command: pythonBin,
      args: [serverScript, "--host", "127.0.0.1", "--port", String(port)],
      cwd: backendDir,
      env,
    };
  }

  public async start(): Promise<BackendState> {
    await this.stop();

    const port = await findFreePort(18421);
    const baseUrl = `http://127.0.0.1:${port}`;
    this.state = {
      baseUrl,
      port,
      status: "starting",
      logs: [],
    };

    const launch = this.resolveLaunchCommand(port);
    this.pushLog(
      `Launching engine: ${launch.command} ${launch.args.join(" ")}`,
    );

    try {
      const child = spawn(launch.command, launch.args, {
        cwd: launch.cwd,
        env: launch.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      this.proc = child;

      child.stdout?.on("data", (buf: Buffer) => {
        for (const line of buf.toString("utf8").split(/\r?\n/)) {
          this.pushLog(`[engine] ${line}`);
        }
      });

      child.stderr?.on("data", (buf: Buffer) => {
        for (const line of buf.toString("utf8").split(/\r?\n/)) {
          this.pushLog(`[engine] ${line}`);
        }
      });

      child.on("error", (err) => {
        this.pushLog(`Failed to spawn backend: ${err.message}`);
        this.state.status = "error";
        this.state.error = `Unable to start Python engine (${err.message}). Ensure Python 3.11+ and backend requirements are installed.`;
      });

      child.on("exit", (code, signal) => {
        if (this.proc === child) {
          this.proc = null;
          if (this.state.status === "starting") {
            this.state.status = "error";
            this.state.error = `Engine exited early (code=${code}, signal=${signal}). Check logs for missing packages.`;
          }
        }
      });

      // Poll /api/health until ready (up to 25s)
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        if (this.state.status === "error") {
          return this.getState();
        }
        try {
          await httpGetJson(`${baseUrl}/api/health`);
          this.state.status = "ready";
          this.state.error = undefined;
          return this.getState();
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }

      this.state.status = "error";
      this.state.error =
        "Timed out waiting for Beatgrid Studio Python engine to respond.";
      return this.getState();
    } catch (err) {
      this.state.status = "error";
      this.state.error = err instanceof Error ? err.message : String(err);
      return this.getState();
    }
  }

  public async stop(): Promise<void> {
    const child = this.proc;
    this.proc = null;
    if (!child || child.killed) return;

    const pid = child.pid;
    if (process.platform === "win32" && pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () =>
          resolve(),
        );
      });
    } else {
      child.kill("SIGTERM");
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Process already exited
        }
      }, 1500);
    }
  }
}
