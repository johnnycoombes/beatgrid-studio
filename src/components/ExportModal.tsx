import React, { useState } from "react";
import {
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  X,
} from "lucide-react";
import { engineClient } from "../api/client";
import { ExportFormat, TrackItem } from "../types";

interface ExportModalProps {
  open: boolean;
  activeTrack: TrackItem | null;
  readyTracks: TrackItem[];
  onClose: () => void;
}

const FORMAT_OPTIONS: {
  id: ExportFormat;
  title: string;
  ext: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "rekordbox_xml",
    title: "Rekordbox XML",
    ext: ".xml",
    desc: 'DJ_PLAYLISTS XML with Windows file://localhost/ URIs and per-bar downbeat <TEMPO Battito="1"/> warp markers measured every bar.',
    icon: <FileCode2 size={18} />,
  },
  {
    id: "anlz",
    title: "Rekordbox ANLZ Binary",
    ext: ".DAT + .EXT",
    desc: "Big-endian PMAI binary ANLZ0000.DAT (PQTZ ms) and ANLZ0000.EXT (PQT2 µs fraction) with per-bar measured BPM on the sample lattice.",
    icon: <Database size={18} />,
  },
  {
    id: "json",
    title: "JSON Beatgrid",
    ext: ".json",
    desc: "Full analysis payload with detected HMM beats, fitted/edited beatgrid, and sample-lattice microseconds.",
    icon: <FileJson size={18} />,
  },
  {
    id: "csv",
    title: "CSV Spreadsheet",
    ext: ".csv",
    desc: "Tabular beat index, bar number, beat-in-bar, seconds, milliseconds, microseconds, and BPM.",
    icon: <FileSpreadsheet size={18} />,
  },
];

function serializeTrackForExport(track: TrackItem): Record<string, unknown> {
  return {
    file_path: track.file_path,
    filename: track.filename,
    model: track.analysis?.model ?? "model8",
    duration: track.analysis?.duration ?? 0,
    metadata: track.analysis?.metadata ?? {},
    detected_beats: track.analysis?.detected_beats ?? [],
    grid: track.activeGrid ?? track.analysis?.grid ?? {},
  };
}

function downloadBlob(
  content: string | Uint8Array,
  filename: string,
  mime: string,
) {
  const part: BlobPart =
    typeof content === "string" ? content : new Uint8Array(content);
  const blob = new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  activeTrack,
  readyTracks,
  onClose,
}) => {
  const [format, setFormat] = useState<ExportFormat>("rekordbox_xml");
  const [scope, setScope] = useState<"active" | "batch">(
    activeTrack?.status === "ready" ? "active" : "batch",
  );
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [writtenFiles, setWrittenFiles] = useState<string[]>([]);

  if (!open) return null;

  const targetTracks =
    scope === "active" && activeTrack?.status === "ready"
      ? [activeTrack]
      : readyTracks;

  const handleExport = async () => {
    if (targetTracks.length === 0) return;
    setExporting(true);
    setError(null);
    setWrittenFiles([]);

    try {
      const payloadTracks = targetTracks.map(serializeTrackForExport);
      const desktop = window.beatgridAPI;
      let outputPath: string | null = null;
      let outputDir: string | null = null;

      if (desktop) {
        const needsDirectory =
          format === "anlz" ||
          (targetTracks.length > 1 && format !== "rekordbox_xml");
        if (needsDirectory) {
          outputDir = await desktop.selectExportDir();
          if (!outputDir) {
            setExporting(false);
            return;
          }
        } else {
          const baseName =
            format === "rekordbox_xml"
              ? "rekordbox_beatgrids.xml"
              : `${targetTracks[0].filename.replace(/\.[^.]+$/, "")}.beatgrid.${format}`;
          outputPath = await desktop.saveExportFile({
            defaultName: baseName,
            format,
          });
          if (!outputPath) {
            setExporting(false);
            return;
          }
        }
      }

      const res = await engineClient.exportTracks({
        format,
        tracks: payloadTracks,
        output_path: outputPath,
        output_dir: outputDir,
      });

      if (res.written_files && res.written_files.length > 0) {
        setWrittenFiles(res.written_files);
      } else if (res.content && res.filename) {
        downloadBlob(res.content, res.filename, "text/plain;charset=utf-8");
        setWrittenFiles([res.filename]);
      } else if (res.files) {
        for (const f of res.files) {
          const binStr = atob(f.base64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++)
            bytes[i] = binStr.charCodeAt(i);
          downloadBlob(bytes, f.filename, "application/octet-stream");
        }
        setWrittenFiles(res.files.map((f) => f.filename));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <div>
            <h2>Export Beatgrids</h2>
            <p className="text-muted">
              Choose scope and target format for Rekordbox or external tools.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal__body">
          <div className="scope-row">
            <button
              className={`scope-pill ${scope === "active" ? "is-active" : ""}`}
              disabled={!activeTrack || activeTrack.status !== "ready"}
              onClick={() => setScope("active")}
            >
              Active Track
              {activeTrack?.status === "ready"
                ? ` (${activeTrack.filename})`
                : ""}
            </button>
            <button
              className={`scope-pill ${scope === "batch" ? "is-active" : ""}`}
              disabled={readyTracks.length === 0}
              onClick={() => setScope("batch")}
            >
              All Analyzed Tracks ({readyTracks.length})
            </button>
          </div>

          <div className="format-grid">
            {FORMAT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                className={`format-card ${format === opt.id ? "format-card--selected" : ""}`}
                onClick={() => setFormat(opt.id)}
              >
                <div className="format-card__icon">{opt.icon}</div>
                <div className="format-card__info">
                  <div className="format-card__title">
                    <span>{opt.title}</span>
                    <span className="format-card__ext mono">{opt.ext}</span>
                  </div>
                  <p className="format-card__desc">{opt.desc}</p>
                </div>
              </button>
            ))}
          </div>

          {error && <div className="alert alert--err">{error}</div>}

          {writtenFiles.length > 0 && (
            <div className="alert alert--ok">
              <div className="alert__row">
                <CheckCircle2 size={16} />
                <span>
                  Exported {writtenFiles.length} file
                  {writtenFiles.length > 1 ? "s" : ""}
                </span>
                {window.beatgridAPI && (
                  <button
                    className="btn btn--surface btn--xs"
                    onClick={() =>
                      window.beatgridAPI?.showItemInFolder(writtenFiles[0])
                    }
                  >
                    <FolderOpen size={12} />
                    <span>Show in Explorer</span>
                  </button>
                )}
              </div>
              <div className="export-paths mono">
                {writtenFiles.slice(0, 4).map((fp) => (
                  <div key={fp}>{fp}</div>
                ))}
                {writtenFiles.length > 4 && (
                  <div>...and {writtenFiles.length - 4} more</div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="modal__foot">
          <button className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
          <button
            className="btn btn--primary"
            disabled={exporting || targetTracks.length === 0}
            onClick={handleExport}
          >
            <Download size={14} />
            <span>
              {exporting
                ? "Exporting..."
                : `Export ${targetTracks.length} Track${targetTracks.length === 1 ? "" : "s"}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
