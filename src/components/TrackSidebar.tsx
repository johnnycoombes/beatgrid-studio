import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FolderPlus,
  Loader2,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { TrackItem } from "../types";
import { formatDurationShort } from "../utils/gridMath";

interface TrackSidebarProps {
  tracks: TrackItem[];
  activeTrackId: string | null;
  batchRunning: boolean;
  onSelectTrack: (id: string) => void;
  onRemoveTrack: (id: string) => void;
  onClearTracks: () => void;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onDropFiles: (filePaths: string[]) => void;
  onAnalyzeSingle: (id: string) => void;
  onAnalyzeAll: () => void;
  onCancelBatch: () => void;
}

export const TrackSidebar: React.FC<TrackSidebarProps> = ({
  tracks,
  activeTrackId,
  batchRunning,
  onSelectTrack,
  onRemoveTrack,
  onClearTracks,
  onAddFiles,
  onAddFolder,
  onDropFiles,
  onAnalyzeSingle,
  onAnalyzeAll,
  onCancelBatch,
}) => {
  const [query, setQuery] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.filename.toLowerCase().includes(q) ||
        (t.analysis?.metadata.artist || "").toLowerCase().includes(q) ||
        (t.analysis?.metadata.title || "").toLowerCase().includes(q),
    );
  }, [tracks, query]);

  const counts = useMemo(() => {
    let ready = 0;
    let pending = 0;
    for (const t of tracks) {
      if (t.status === "ready") ready++;
      if (t.status === "idle" || t.status === "error") pending++;
    }
    return { ready, pending };
  }, [tracks]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    const droppedPaths: string[] = [];
    const files = Array.from(e.dataTransfer.files || []);
    for (const file of files) {
      const p = window.beatgridAPI
        ? window.beatgridAPI.getPathForFile(file)
        : (file as File & { path?: string }).path || "";
      if (p) droppedPaths.push(p);
    }
    if (droppedPaths.length > 0) {
      onDropFiles(droppedPaths);
    }
  };

  return (
    <aside
      className={`sidebar ${isDragOver ? "sidebar--dragover" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="sidebar__header">
        <div className="sidebar__heading">
          <span>Track Queue</span>
          <span className="badge">{tracks.length}</span>
        </div>
        <div className="sidebar__header-btns">
          <button
            className="icon-btn"
            onClick={onAddFiles}
            title="Add audio files"
          >
            <Plus size={14} />
          </button>
          <button className="icon-btn" onClick={onAddFolder} title="Add folder">
            <FolderPlus size={14} />
          </button>
          {tracks.length > 0 && (
            <button
              className="icon-btn icon-btn--danger"
              onClick={onClearTracks}
              title="Clear track queue"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="sidebar__search">
        <Search size={13} className="sidebar__search-icon" />
        <input
          type="text"
          placeholder="Filter tracks..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="sidebar__batch-bar">
        {batchRunning ? (
          <button
            className="btn btn--danger btn--full btn--sm"
            onClick={onCancelBatch}
          >
            <Square size={12} />
            <span>Cancel Batch Analysis</span>
          </button>
        ) : (
          <button
            className="btn btn--accent btn--full btn--sm"
            onClick={onAnalyzeAll}
            disabled={tracks.length === 0 || counts.pending === 0}
          >
            <Sparkles size={13} />
            <span>
              {counts.pending > 0
                ? `Analyze Queue (${counts.pending})`
                : "All Tracks Analyzed"}
            </span>
          </button>
        )}
      </div>

      <div className="sidebar__list">
        {tracks.length === 0 ? (
          <div className="dropzone" onClick={onAddFiles}>
            <Upload size={22} />
            <p className="dropzone__title">Drop audio files or folders</p>
            <p className="dropzone__sub">MP3, WAV, FLAC, M4A, AIFF, OGG</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="sidebar__empty">
            No tracks match &ldquo;{query}&rdquo;
          </div>
        ) : (
          filtered.map((track) => {
            const active = track.id === activeTrackId;
            const bpm = track.activeGrid?.bpm ?? track.analysis?.grid.bpm;
            const dur =
              track.analysis?.duration ?? track.analysis?.metadata.duration;
            return (
              <div
                key={track.id}
                className={`track-card ${active ? "track-card--active" : ""}`}
                onClick={() => onSelectTrack(track.id)}
              >
                <div className="track-card__top">
                  <span className="track-card__name" title={track.file_path}>
                    {track.analysis?.metadata.title || track.filename}
                  </span>
                  <div className="track-card__icons">
                    {track.dirty && (
                      <span className="dirty-dot" title="Edited beatgrid" />
                    )}
                    {track.status === "ready" && (
                      <CheckCircle2 size={13} className="text-ok" />
                    )}
                    {(track.status === "analyzing" ||
                      track.status === "queued") && (
                      <Loader2 size={13} className="spin text-accent" />
                    )}
                    {track.status === "error" && (
                      <span title={track.error || "Analysis failed"}>
                        <AlertCircle size={13} className="text-danger" />
                      </span>
                    )}
                    <button
                      className="track-card__remove"
                      title="Remove track"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveTrack(track.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div className="track-card__meta">
                  <span className="track-card__sub">
                    {track.analysis?.metadata.artist || track.filename}
                  </span>
                  <div className="track-card__stats">
                    {bpm ? (
                      <span className="bpm-chip">{bpm.toFixed(2)} BPM</span>
                    ) : track.status === "idle" || track.status === "error" ? (
                      <button
                        className="analyze-chip"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAnalyzeSingle(track.id);
                        }}
                      >
                        <Play size={9} /> Analyze
                      </button>
                    ) : null}
                    {dur ? (
                      <span className="dur-chip">
                        {formatDurationShort(dur)}
                      </span>
                    ) : null}
                  </div>
                </div>

                {(track.status === "analyzing" ||
                  track.status === "queued") && (
                  <div className="track-card__progress">
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.round(track.progress * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="track-card__stage">
                      {track.stage} ({Math.round(track.progress * 100)}%)
                    </span>
                  </div>
                )}

                {track.status === "error" && track.error && (
                  <div className="track-card__error">{track.error}</div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar__footer">
        <span>
          {counts.ready}/{tracks.length} analyzed
        </span>
        <span>Drop folder for batch</span>
      </div>
    </aside>
  );
};
