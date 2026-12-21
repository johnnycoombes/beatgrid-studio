import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Crosshair,
  Flag,
  Hand,
  Redo2,
  RefreshCw,
  RotateCcw,
  Sliders,
  Undo2,
} from "lucide-react";
import {
  AnalysisSettings,
  BeatGrid,
  GridMode,
  LatticeUnit,
  ModelChoice,
} from "../types";
import { getBeatAtTime } from "../utils/gridMath";

interface GridEditorPanelProps {
  grid: BeatGrid | undefined;
  duration: number;
  currentTime: number;
  settings: AnalysisSettings;
  analysisSeconds?: number;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  analyzing: boolean;
  onBpmChange: (newBpm: number, anchorAtPlayhead?: boolean) => void;
  onScaleTempo: (factor: 0.5 | 2) => void;
  onNudgePhase: (deltaMs: number) => void;
  onSetDownbeat: (snapPhase: boolean) => void;
  onWarpNearestDownbeat: () => void;
  onCycleBarPhase: (delta: number) => void;
  onModeChange: (mode: GridMode) => void;
  onUnitChange: (unit: LatticeUnit) => void;
  onSettingsChange: (next: AnalysisSettings) => void;
  onReanalyze: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
}

export const GridEditorPanel: React.FC<GridEditorPanelProps> = ({
  grid,
  currentTime,
  settings,
  analysisSeconds,
  canUndo,
  canRedo,
  dirty,
  analyzing,
  onBpmChange,
  onScaleTempo,
  onNudgePhase,
  onSetDownbeat,
  onWarpNearestDownbeat,
  onCycleBarPhase,
  onModeChange,
  onUnitChange,
  onSettingsChange,
  onReanalyze,
  onUndo,
  onRedo,
  onReset,
}) => {
  const [bpmInput, setBpmInput] = useState(
    grid ? grid.bpm.toFixed(2) : "120.00",
  );
  const tapTimesRef = useRef<number[]>([]);
  const [tapCount, setTapCount] = useState(0);

  useEffect(() => {
    if (grid) {
      setBpmInput(grid.bpm.toFixed(2));
    }
  }, [grid?.bpm]);

  const commitBpmInput = () => {
    const val = parseFloat(bpmInput);
    if (Number.isFinite(val) && val >= 20 && val <= 300) {
      onBpmChange(val, true);
    } else if (grid) {
      setBpmInput(grid.bpm.toFixed(2));
    }
  };

  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapTimesRef.current;
    if (taps.length > 0 && now - taps[taps.length - 1] > 2200) {
      taps.length = 0;
    }
    taps.push(now);
    if (taps.length > 8) taps.shift();
    setTapCount(taps.length);

    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) {
        sum += taps[i] - taps[i - 1];
      }
      const avgMs = sum / (taps.length - 1);
      const bpm = Number((60_000 / avgMs).toFixed(2));
      if (bpm >= 30 && bpm <= 260) {
        onBpmChange(bpm, true);
      }
    }
  };

  const disabled = !grid;
  const curBeat = getBeatAtTime(grid, currentTime);
  const firstBeat = grid?.beats[0];
  const firstMs = firstBeat ? Math.floor(firstBeat.us / 1000) : 0;
  const firstFrac = firstBeat ? firstBeat.us % 1000 : 0;
  const warpCount = grid?.warp_markers?.length ?? 0;

  return (
    <section className="editor-grid">
      {/* Card 1: Tempo / Per-Bar Warp */}
      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Tempo &amp; Bar-Warp</span>
          <div className="segmented">
            <button
              className={`segmented__btn ${grid?.mode === "warp" ? "is-active" : ""}`}
              onClick={() => onModeChange("warp")}
              disabled={disabled}
              title="Warp every bar independently from downbeat to downbeat"
            >
              Bar-Warp (1/bar)
            </button>
            <button
              className={`segmented__btn ${grid?.mode === "constant" ? "is-active" : ""}`}
              onClick={() => onModeChange("constant")}
              disabled={disabled}
              title="Constant BPM with downbeat warp markers every bar"
            >
              Constant
            </button>
          </div>
        </div>

        <div className="bpm-row">
          <div className="bpm-input-wrap">
            <input
              type="number"
              step="0.01"
              min="20"
              max="300"
              value={bpmInput}
              disabled={disabled}
              onChange={(e) => setBpmInput(e.target.value)}
              onBlur={commitBpmInput}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitBpmInput();
              }}
              className="bpm-input mono"
            />
            <span className="bpm-unit">
              {grid?.mode === "warp" ? "AVG BPM" : "BPM"}
            </span>
          </div>

          <div className="btn-row">
            <button
              className="btn btn--surface btn--sm"
              onClick={() => onScaleTempo(0.5)}
              disabled={disabled}
              title="Halve BPM (0.5x) — merges every 2 bars"
            >
              ½×
            </button>
            <button
              className="btn btn--surface btn--sm"
              onClick={() => onScaleTempo(2)}
              disabled={disabled}
              title="Double BPM (2x) — splits every bar on downbeat midpoint"
            >
              2×
            </button>
            <button
              className="btn btn--surface btn--sm"
              onClick={handleTapTempo}
              disabled={disabled}
              title="Tap Tempo repeatedly to set BPM"
            >
              <Hand size={13} />
              <span>Tap{tapCount > 1 ? ` (${tapCount})` : ""}</span>
            </button>
          </div>
        </div>

        <div className="nudge-strip">
          {[-1, -0.1, -0.01, 0.01, 0.1, 1].map((delta) => (
            <button
              key={delta}
              className="nudge-btn mono"
              disabled={disabled}
              onClick={() => grid && onBpmChange(grid.bpm + delta, true)}
            >
              {delta > 0 ? `+${delta}` : delta}
            </button>
          ))}
        </div>
      </div>

      {/* Card 2: Downbeat Warp & Phase Alignment */}
      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">Downbeat Warp (Every Bar)</span>
          <span className="mono text-amber">
            {grid
              ? `Bar ${curBeat.barNumber}: ${curBeat.barBpm.toFixed(2)} BPM`
              : "--"}
          </span>
        </div>

        <div className="nudge-strip">
          <button
            className="nudge-btn mono"
            disabled={disabled}
            onClick={() => onNudgePhase(-10)}
            title="Slip all bar downbeats left 10 ms (Alt+Left)"
          >
            <ArrowLeft size={12} /> 10ms
          </button>
          <button
            className="nudge-btn mono"
            disabled={disabled}
            onClick={() => onNudgePhase(-1)}
            title="Slip all bar downbeats left 1 ms"
          >
            -1ms
          </button>
          <button
            className="nudge-btn mono"
            disabled={disabled}
            onClick={() => onNudgePhase(1)}
            title="Slip all bar downbeats right 1 ms"
          >
            +1ms
          </button>
          <button
            className="nudge-btn mono"
            disabled={disabled}
            onClick={() => onNudgePhase(10)}
            title="Slip all bar downbeats right 10 ms (Alt+Right)"
          >
            10ms <ArrowRight size={12} />
          </button>
        </div>

        <div className="downbeat-actions">
          <button
            className="btn btn--amber btn--sm"
            disabled={disabled}
            onClick={onWarpNearestDownbeat}
            title={`Warp nearest Bar Downbeat marker to playhead (${currentTime.toFixed(3)}s)`}
          >
            <Crosshair size={13} />
            <span>Warp Bar 1 Here</span>
          </button>
          <button
            className="btn btn--red btn--sm"
            disabled={disabled}
            onClick={() => onSetDownbeat(true)}
            title="Align global grid phase and set Beat 1 at playhead"
          >
            <Flag size={13} />
            <span>Set Beat 1</span>
          </button>
          <button
            className="btn btn--surface btn--sm"
            disabled={disabled}
            onClick={() => onCycleBarPhase(1)}
            title="Shift downbeat bar phase (+1 beat)"
          >
            Bar +1
          </button>
        </div>
      </div>

      {/* Card 3: Detector Parameters & ANLZ Lattice Info */}
      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">
            <Sliders size={13} /> Detector &amp; ANLZ Lattice
          </span>
          <div className="btn-row">
            <button
              className="icon-btn"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo grid edit (Ctrl+Z)"
            >
              <Undo2 size={13} />
            </button>
            <button
              className="icon-btn"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo grid edit (Ctrl+Y)"
            >
              <Redo2 size={13} />
            </button>
            <button
              className="icon-btn"
              onClick={onReset}
              disabled={!dirty}
              title="Reset to originally detected beatgrid"
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>

        <div className="settings-row">
          <label className="field">
            <span>BLSTM Model</span>
            <select
              value={settings.model}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  model: e.target.value as ModelChoice,
                })
              }
            >
              <option value="model8">model8 (rekordbox default)</option>
              <option value="model7">model7 (madmom fold 7)</option>
            </select>
          </label>

          <label className="field">
            <span>Chunk Window</span>
            <select
              value={settings.chunk_seconds}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  chunk_seconds: Number(e.target.value),
                })
              }
            >
              <option value={60}>60s (rekordbox)</option>
              <option value={30}>30s</option>
              <option value={0}>Full track (no chunking)</option>
            </select>
          </label>

          <label className="field">
            <span>ANLZ Lattice</span>
            <select
              value={grid?.unit ?? settings.unit}
              onChange={(e) => {
                const u = Number(e.target.value) as LatticeUnit;
                onSettingsChange({ ...settings, unit: u });
                if (grid) onUnitChange(u);
              }}
            >
              <option value={44100}>44100 Hz (raw)</option>
              <option value={11025}>11025 Hz (sr/4)</option>
            </select>
          </label>
        </div>

        <div className="lattice-footer">
          <div className="lattice-stats mono">
            <span>Warps: {warpCount} bars</span>
            <span>
              PQTZ/2: {firstBeat ? `${firstMs}ms+${firstFrac}µs` : "--"}
            </span>
            {analysisSeconds !== undefined && (
              <span>{analysisSeconds.toFixed(1)}s</span>
            )}
          </div>
          <button
            className="btn btn--surface btn--sm"
            onClick={onReanalyze}
            disabled={analyzing || disabled}
          >
            <RefreshCw size={12} className={analyzing ? "spin" : ""} />
            <span>Re-Analyze</span>
          </button>
        </div>
      </div>
    </section>
  );
};
