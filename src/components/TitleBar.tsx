import React from "react";
import {
  Activity,
  Download,
  FolderPlus,
  Music2,
  Plus,
  RefreshCw,
} from "lucide-react";
import { BackendHealth, BackendState } from "../types";

interface TitleBarProps {
  backendState: BackendState;
  health: BackendHealth | null;
  readyTrackCount: number;
  hasActiveTrack: boolean;
  isWindows: boolean;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onOpenExport: () => void;
  onRestartBackend: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  backendState,
  health,
  readyTrackCount,
  hasActiveTrack,
  isWindows,
  onAddFiles,
  onAddFolder,
  onOpenExport,
  onRestartBackend,
}) => {
  const isHealthy =
    backendState.status === "ready" && health?.status === "ok" && health?.numpy;

  const statusLabel =
    backendState.status === "starting"
      ? "Starting engine..."
      : backendState.status === "error"
        ? "Engine offline"
        : !health?.numpy
          ? "NumPy missing"
          : !health?.ffmpeg
            ? "Engine ready (WAV only)"
            : `Engine ready · ${health.models.join("/")}`;

  return (
    <header className={`titlebar ${isWindows ? "titlebar--win" : ""}`}>
      <div className="titlebar__brand">
        <div className="titlebar__logo">
          <Music2 size={16} />
        </div>
        <div className="titlebar__title-group">
          <span className="titlebar__title">Beatgrid Studio</span>
          <span className="titlebar__subtitle">rekordbox BLSTM + HMM</span>
        </div>
      </div>

      <div className="titlebar__actions">
        <button
          className="btn btn--ghost btn--sm"
          onClick={onAddFiles}
          title="Add audio files (Ctrl+O)"
        >
          <Plus size={14} />
          <span>Add Tracks</span>
        </button>
        <button
          className="btn btn--ghost btn--sm"
          onClick={onAddFolder}
          title="Scan folder for batch analysis"
        >
          <FolderPlus size={14} />
          <span>Add Folder</span>
        </button>
        <button
          className="btn btn--primary btn--sm"
          onClick={onOpenExport}
          disabled={!hasActiveTrack && readyTrackCount === 0}
          title="Export beatgrids to Rekordbox XML, ANLZ, JSON, or CSV (Ctrl+E)"
        >
          <Download size={14} />
          <span>
            Export{readyTrackCount > 1 ? ` (${readyTrackCount})` : ""}
          </span>
        </button>
      </div>

      <div className="titlebar__status">
        <div
          className={`status-pill ${
            isHealthy
              ? "status-pill--ok"
              : backendState.status === "starting"
                ? "status-pill--warn"
                : "status-pill--err"
          }`}
          title={
            health
              ? `Python ${health.python} | ffmpeg: ${health.ffmpeg || "not found"} | models: ${health.models.join(", ")}`
              : backendState.error || "Connecting to local engine"
          }
        >
          <Activity size={12} />
          <span>{statusLabel}</span>
        </div>
        {backendState.status !== "ready" && (
          <button
            className="icon-btn"
            onClick={onRestartBackend}
            title="Restart Python backend engine"
          >
            <RefreshCw size={13} />
          </button>
        )}
      </div>
    </header>
  );
};
