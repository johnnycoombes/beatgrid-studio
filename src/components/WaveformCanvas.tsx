import React, { useEffect, useRef, useState } from "react";
import { BeatGrid, WaveformData } from "../types";
import { formatTimecode } from "../utils/gridMath";
import {
  DEFAULT_WAVE_PALETTE,
  maxPoolBands,
  paintBandColumn,
  paintStackedColumn,
  stackedPick,
  WAVE_PALETTES,
  type WavePaletteName,
} from "../utils/wavePalette";

interface WaveformCanvasProps {
  waveform: WaveformData | undefined;
  grid: BeatGrid | undefined;
  detectedBeats: [number, number][] | undefined;
  duration: number;
  currentTime: number;
  zoomSeconds: number;
  showActivations: boolean;
  showRawBeats: boolean;
  dragGridMode: boolean;
  loopRange: [number, number] | null;
  onSeek: (timeSec: number) => void;
  onZoomChange: (zoomSec: number) => void;
  onNudgePhaseLive: (deltaMs: number, commit: boolean) => void;
  onMoveWarpMarkerLive: (
    barIndex: number,
    newTimeSec: number,
    commit: boolean,
  ) => void;
}

const RULER_H = 30;

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  waveform,
  grid,
  detectedBeats,
  duration,
  currentTime,
  zoomSeconds,
  showActivations,
  showRawBeats,
  dragGridMode,
  loopRange,
  onSeek,
  onZoomChange,
  onNudgePhaseLive,
  onMoveWarpMarkerLive,
}) => {
  const overviewRef = useRef<HTMLCanvasElement | null>(null);
  const detailRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [canvasWidth, setCanvasWidth] = useState(900);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoveredWarpIdx, setHoveredWarpIdx] = useState<number | null>(null);
  const [paletteName, setPaletteName] =
    useState<WavePaletteName>(DEFAULT_WAVE_PALETTE);

  const dragStateRef = useRef<{
    mode: "none" | "seek" | "overview" | "grid" | "warp";
    startX: number;
    lastX: number;
    accumDeltaMs: number;
    warpBarIdx: number;
    lastWarpTime: number;
  }>({
    mode: "none",
    startX: 0,
    lastX: 0,
    accumDeltaMs: 0,
    warpBarIdx: -1,
    lastWarpTime: 0,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setCanvasWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const halfWindow = zoomSeconds / 2;
  const viewStart = currentTime - halfWindow;
  const viewEnd = currentTime + halfWindow;

  const findWarpMarkerNearCursor = (
    localX: number,
    localY: number,
    width: number,
  ): number | null => {
    if (!grid || !grid.warp_markers || localY > RULER_H + 8) return null;
    let bestIdx: number | null = null;
    let bestDist = 14; // px hit radius on downbeat warp handle
    for (let i = 0; i < grid.warp_markers.length; i++) {
      const m = grid.warp_markers[i];
      if (m.time < viewStart - 0.5 || m.time > viewEnd + 0.5) continue;
      const mx = ((m.time - viewStart) / zoomSeconds) * width;
      const dist = Math.abs(localX - mx);
      if (dist <= bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  // --- Render Overview Strip ---
  useEffect(() => {
    const canvas = overviewRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvasWidth;
    const height = 56;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(0, 0, width, height);

    if (!waveform || duration <= 0) return;

    const pal = WAVE_PALETTES[paletteName];
    const ov = waveform.overview;
    const { low, mid, high, bins } = ov;
    const isStacked = ov.band_stacked !== false;
    const bandPeak = Math.max(1, ov.band_peak ?? 255);
    ctx.imageSmoothingEnabled = false;

    if (isStacked) {
      // PWV6 bottom-up stacked 3-band overview (matches ProLink-monitor paintStackedColumn)
      const bottom = height - 1;
      const drawH = height - 2;
      for (let x = 0; x < width; x++) {
        const a = Math.min(bins - 1, Math.floor((x * bins) / width));
        const b = Math.max(a + 1, Math.min(bins, Math.floor(((x + 1) * bins) / width)));
        const idx = stackedPick(low, mid, high, a, b);
        paintStackedColumn(ctx, x, bottom, drawH, low[idx], mid[idx], high[idx], 1, pal);
      }
    } else {
      // Mirrored 3-band fallback
      const midY = height / 2;
      const maxAmp = height * 0.44;
      for (let x = 0; x < width; x++) {
        const a = Math.min(bins - 1, Math.floor((x * bins) / width));
        const b = Math.max(a + 1, Math.min(bins, Math.floor(((x + 1) * bins) / width)));
        const [lo, md, hi] = maxPoolBands(low, mid, high, a, b);
        paintBandColumn(
          ctx,
          x,
          midY,
          (lo / bandPeak) * maxAmp,
          (md / bandPeak) * maxAmp,
          (hi / bandPeak) * maxAmp,
          1,
          pal,
        );
      }
    }

    // Per-bar downbeat warp marker ticks along overview top & bottom
    if (grid && grid.warp_markers && grid.warp_markers.length > 0) {
      const stride = grid.warp_markers.length > 180 ? 4 : 1;
      for (let i = 0; i < grid.warp_markers.length; i += stride) {
        const m = grid.warp_markers[i];
        const x = (m.time / duration) * width;
        ctx.fillStyle =
          i % 4 === 0
            ? "rgba(248, 113, 113, 0.85)"
            : "rgba(251, 191, 36, 0.45)";
        ctx.fillRect(x, 0, 1, i % 4 === 0 ? 7 : 4);
        ctx.fillRect(x, height - (i % 4 === 0 ? 7 : 4), 1, i % 4 === 0 ? 7 : 4);
      }
    }

    if (loopRange) {
      const lx0 = Math.max(0, (loopRange[0] / duration) * width);
      const lx1 = Math.min(width, (loopRange[1] / duration) * width);
      ctx.fillStyle = "rgba(250, 204, 21, 0.18)";
      ctx.fillRect(lx0, 0, lx1 - lx0, height);
    }

    const vx0 = Math.max(0, (viewStart / duration) * width);
    const vx1 = Math.min(width, (viewEnd / duration) * width);
    ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
    ctx.fillRect(vx0, 0, Math.max(2, vx1 - vx0), height);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx0 + 0.5, 0.5, Math.max(2, vx1 - vx0 - 1), height - 1);

    const px = Math.max(0, Math.min(width, (currentTime / duration) * width));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(px - 1, 0, 2, height);
  }, [
    waveform,
    grid,
    duration,
    currentTime,
    viewStart,
    viewEnd,
    canvasWidth,
    loopRange,
    paletteName,
  ]);

  // --- Render Zoomed Detail Waveform + Per-Bar Downbeat Warp Markers ---
  useEffect(() => {
    const canvas = detailRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvasWidth;
    const height = 262;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const waveTop = RULER_H;
    const waveH = height - RULER_H;
    const midY = waveTop + waveH / 2;

    ctx.fillStyle = "#080a0f";
    ctx.fillRect(0, 0, width, height);

    // Top bar-warp ruler
    ctx.fillStyle = "#111621";
    ctx.fillRect(0, 0, width, RULER_H);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(width, RULER_H + 0.5);
    ctx.stroke();

    const timeToX = (t: number) => ((t - viewStart) / zoomSeconds) * width;

    if (loopRange) {
      const lx0 = Math.max(0, timeToX(loopRange[0]));
      const lx1 = Math.min(width, timeToX(loopRange[1]));
      if (lx1 > lx0) {
        ctx.fillStyle = "rgba(250, 204, 21, 0.09)";
        ctx.fillRect(lx0, waveTop, lx1 - lx0, waveH);
        ctx.fillStyle = "rgba(250, 204, 21, 0.65)";
        ctx.fillRect(lx0, waveTop, lx1 - lx0, 2);
      }
    }

    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // 3-Band Detail Waveform (PWV7 mirrored, CDJ-3000 mask / Beat Link overlap)
    if (waveform && duration > 0) {
      const det = waveform.detail;
      const { low, mid, high, bins } = det;
      const bandPeak = Math.max(1, det.band_peak ?? 127);
      const maxAmp = waveH * 0.44;
      const pal = WAVE_PALETTES[paletteName];
      ctx.imageSmoothingEnabled = false;

      const binWidthPx = (duration / bins / zoomSeconds) * width;
      if (binWidthPx >= 1.2) {
        // Zoomed in: draw each PWV7 point as a crisp mirrored 3-band column
        const startBin = Math.max(
          0,
          Math.floor((viewStart / duration) * bins) - 1,
        );
        const endBin = Math.min(
          bins - 1,
          Math.ceil((viewEnd / duration) * bins) + 1,
        );
        const colW = Math.max(1, Math.ceil(binWidthPx));
        for (let i = startBin; i <= endBin; i++) {
          const binTime = (i / bins) * duration;
          const x = Math.round(timeToX(binTime));
          paintBandColumn(
            ctx,
            x,
            midY,
            (low[i] / bandPeak) * maxAmp,
            (mid[i] / bandPeak) * maxAmp,
            (high[i] / bandPeak) * maxAmp,
            colW,
            pal,
          );
        }
      } else {
        // Zoomed out: max-pool per screen pixel column so transients never drop out
        for (let x = 0; x < width; x++) {
          const t0 = viewStart + (x / width) * zoomSeconds;
          const t1 = viewStart + ((x + 1) / width) * zoomSeconds;
          if (t1 < 0 || t0 > duration) continue;
          const a = Math.max(
            0,
            Math.min(bins - 1, Math.floor((t0 / duration) * bins)),
          );
          const b = Math.max(
            a + 1,
            Math.min(bins, Math.ceil((t1 / duration) * bins)),
          );
          const [lo, md, hi] = maxPoolBands(low, mid, high, a, b);
          paintBandColumn(
            ctx,
            x,
            midY,
            (lo / bandPeak) * maxAmp,
            (md / bandPeak) * maxAmp,
            (hi / bandPeak) * maxAmp,
            1,
            pal,
          );
        }
      }

      // Optional ML BLSTM Activation Curves
      if (showActivations && waveform.activations) {
        const { fps, beat, downbeat } = waveform.activations;
        const aStart = Math.max(0, Math.floor(viewStart * fps));
        const aEnd = Math.min(beat.length - 1, Math.ceil(viewEnd * fps));

        ctx.beginPath();
        ctx.moveTo(timeToX(aStart / fps), height);
        for (let i = aStart; i <= aEnd; i++) {
          const x = timeToX(i / fps);
          const y = height - (beat[i] / 255) * 58;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(timeToX(aEnd / fps), height);
        ctx.closePath();
        ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
        ctx.fill();

        ctx.beginPath();
        for (let i = aStart; i <= aEnd; i++) {
          const x = timeToX(i / fps);
          const y = height - (downbeat[i] / 255) * 64;
          if (i === aStart) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "rgba(248, 113, 113, 0.9)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Optional Raw HMM Detected Beats
    if (showRawBeats && detectedBeats && detectedBeats.length > 0) {
      for (const [t, bNum] of detectedBeats) {
        if (t < viewStart || t > viewEnd) continue;
        const x = timeToX(t);
        ctx.strokeStyle =
          bNum === 1 ? "rgba(251, 191, 36, 0.7)" : "rgba(148, 163, 184, 0.45)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, waveTop);
        ctx.lineTo(x, height);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Active Beatgrid Lines + Per-Bar Downbeat Warp Pins
    if (grid && grid.beats.length > 0) {
      for (let i = 0; i < grid.beats.length; i++) {
        const beat = grid.beats[i];
        if (beat.time < viewStart - 0.1) continue;
        if (beat.time > viewEnd + 0.1) break;

        const x = Math.round(timeToX(beat.time)) + 0.5;
        const isDownbeat = beat.bar === 1;

        if (isDownbeat) {
          const barIdx =
            (beat.bar_number || Math.floor(i / grid.beats_per_bar) + 1) - 1;
          const isHovered = hoveredWarpIdx === barIdx;

          // Bold red downbeat warp grid line
          ctx.strokeStyle = isHovered ? "#fbbf24" : "#ef4444";
          ctx.lineWidth = isHovered ? 2.5 : 2;
          ctx.beginPath();
          ctx.moveTo(x, waveTop);
          ctx.lineTo(x, height);
          ctx.stroke();

          // Draggable Warp Marker diamond pin on the downbeat line
          ctx.fillStyle = isHovered ? "#fbbf24" : "#f59e0b";
          ctx.beginPath();
          ctx.moveTo(x, waveTop - 2);
          ctx.lineTo(x + 5, waveTop + 4);
          ctx.lineTo(x, waveTop + 10);
          ctx.lineTo(x - 5, waveTop + 4);
          ctx.closePath();
          ctx.fill();

          // Bar number + per-bar measured BPM pill in ruler
          const barNum =
            beat.bar_number || Math.floor(i / grid.beats_per_bar) + 1;
          const barBpm = (beat.bpm / 100).toFixed(1);
          const label =
            zoomSeconds <= 18 ? `${barNum} · ${barBpm}` : `${barNum}`;

          ctx.font =
            "600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
          const tw = ctx.measureText(label).width;
          const pillW = Math.max(20, tw + 10);
          ctx.fillStyle = isHovered ? "#d97706" : "#dc2626";
          ctx.beginPath();
          ctx.roundRect(x - 1, 5, pillW, 18, 3);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.fillText(label, x + 4, 17.5);
        } else {
          ctx.strokeStyle = "rgba(226, 232, 240, 0.34)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, waveTop);
          ctx.lineTo(x, height);
          ctx.stroke();

          ctx.fillStyle = "rgba(148, 163, 184, 0.65)";
          ctx.fillRect(x - 0.5, RULER_H - 7, 1, 7);
          if (zoomSeconds <= 10) {
            ctx.font =
              "500 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
            ctx.fillStyle = "rgba(148, 163, 184, 0.72)";
            ctx.fillText(`.${beat.bar}`, x + 3, 20);
          }
        }
      }
    }

    // Center Playhead Marker
    const centerX = Math.round(width / 2) + 0.5;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX, 0);
    ctx.lineTo(centerX, height);
    ctx.stroke();

    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.moveTo(centerX - 6, 0);
    ctx.lineTo(centerX + 6, 0);
    ctx.lineTo(centerX, 8);
    ctx.closePath();
    ctx.fill();

    if (hoverTime !== null && hoverTime >= 0 && hoverTime <= duration) {
      const hx = timeToX(hoverTime);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, waveTop);
      ctx.lineTo(hx, height);
      ctx.stroke();
    }
  }, [
    waveform,
    grid,
    detectedBeats,
    duration,
    currentTime,
    viewStart,
    viewEnd,
    zoomSeconds,
    canvasWidth,
    showActivations,
    showRawBeats,
    loopRange,
    hoverTime,
    hoveredWarpIdx,
    paletteName,
  ]);

  // --- Mouse Interactions ---
  const handleOverviewPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode: "overview",
      startX: e.clientX,
      lastX: e.clientX,
      accumDeltaMs: 0,
      warpBarIdx: -1,
      lastWarpTime: 0,
    };
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width),
    );
    onSeek(ratio * duration);
  };

  const handleOverviewPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    if (dragStateRef.current.mode !== "overview" || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width),
    );
    onSeek(ratio * duration);
  };

  const handleDetailPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    // 1. Check if user grabbed an individual bar's downbeat Warp Marker in the top ruler!
    const warpIdx = findWarpMarkerNearCursor(localX, localY, rect.width);
    if (warpIdx !== null && grid?.warp_markers[warpIdx]) {
      dragStateRef.current = {
        mode: "warp",
        startX: e.clientX,
        lastX: e.clientX,
        accumDeltaMs: 0,
        warpBarIdx: warpIdx,
        lastWarpTime: grid.warp_markers[warpIdx].time,
      };
      return;
    }

    // 2. Otherwise either slip entire grid (Drag Grid mode / Shift+Drag) or seek/scrub
    const shiftGrid = dragGridMode || e.shiftKey;
    dragStateRef.current = {
      mode: shiftGrid ? "grid" : "seek",
      startX: e.clientX,
      lastX: e.clientX,
      accumDeltaMs: 0,
      warpBarIdx: -1,
      lastWarpTime: 0,
    };
    if (!shiftGrid) {
      const ratio = localX / rect.width;
      const targetTime = Math.max(
        0,
        Math.min(duration, viewStart + ratio * zoomSeconds),
      );
      onSeek(targetTime);
    }
  };

  const handleDetailPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const ratio = localX / rect.width;
    const cursorTime = viewStart + ratio * zoomSeconds;
    setHoverTime(cursorTime);

    const ds = dragStateRef.current;
    if (ds.mode === "none") {
      setHoveredWarpIdx(findWarpMarkerNearCursor(localX, localY, rect.width));
      return;
    }

    if (ds.mode === "warp" && ds.warpBarIdx >= 0) {
      const clampedTime = Math.max(0, Math.min(duration, cursorTime));
      ds.lastWarpTime = clampedTime;
      onMoveWarpMarkerLive(ds.warpBarIdx, clampedTime, false);
    } else if (ds.mode === "grid") {
      const dx = e.clientX - ds.lastX;
      ds.lastX = e.clientX;
      const deltaMs = (dx / rect.width) * zoomSeconds * 1000;
      ds.accumDeltaMs += deltaMs;
      onNudgePhaseLive(deltaMs, false);
    } else if (ds.mode === "seek") {
      const dx = e.clientX - ds.lastX;
      ds.lastX = e.clientX;
      const deltaSec = -(dx / rect.width) * zoomSeconds;
      onSeek(Math.max(0, Math.min(duration, currentTime + deltaSec)));
    }
  };

  const handlePointerUp = () => {
    const ds = dragStateRef.current;
    if (ds.mode === "grid" && Math.abs(ds.accumDeltaMs) > 0.01) {
      onNudgePhaseLive(0, true);
    } else if (ds.mode === "warp" && ds.warpBarIdx >= 0) {
      onMoveWarpMarkerLive(ds.warpBarIdx, ds.lastWarpTime, true);
    }
    ds.mode = "none";
    ds.warpBarIdx = -1;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.18 : 0.84;
    const next = Math.max(2, Math.min(45, zoomSeconds * factor));
    onZoomChange(Number(next.toFixed(2)));
  };

  return (
    <div className="waveform-wrap" ref={containerRef}>
      <div className="waveform-overview-box">
        <div className="waveform-overview-label">
          <span>OVERVIEW · 3-BAND · BAR WARP MARKERS</span>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              onClick={() =>
                setPaletteName((prev) =>
                  prev === "cdj3000" ? "beatlink" : "cdj3000",
                )
              }
              title="Toggle 3-Band waveform palette (CDJ-3000 mask vs Beat Link overlap)"
              style={{
                background: "rgba(15, 23, 42, 0.75)",
                border: "1px solid rgba(148, 163, 184, 0.28)",
                borderRadius: 4,
                color: "#cbd5e1",
                fontSize: 10,
                padding: "1px 6px",
                cursor: "pointer",
                letterSpacing: "0.04em",
              }}
            >
              PALETTE: {WAVE_PALETTES[paletteName].label.toUpperCase()}
            </button>
            {hoverTime !== null && hoverTime >= 0 && hoverTime <= duration && (
              <span className="mono">{formatTimecode(hoverTime)}</span>
            )}
          </div>
        </div>
        <canvas
          ref={overviewRef}
          className="waveform-canvas waveform-canvas--overview"
          onPointerDown={handleOverviewPointerDown}
          onPointerMove={handleOverviewPointerMove}
          onPointerUp={handlePointerUp}
        />
      </div>

      <div className="waveform-detail-box">
        <div className="waveform-detail-hint">
          {hoveredWarpIdx !== null
            ? `Drag Bar ${hoveredWarpIdx + 1} Downbeat Warp Marker to warp adjacent bars`
            : dragGridMode
              ? "Drag Grid Mode Active — drag waveform horizontally to slip all downbeat warp markers"
              : "Drag any Bar # Warp Pin in ruler to warp bar · Shift+Drag to slip grid · Scroll to zoom"}
        </div>
        <canvas
          ref={detailRef}
          className={`waveform-canvas waveform-canvas--detail ${
            hoveredWarpIdx !== null || dragGridMode
              ? "cursor-ew-resize"
              : "cursor-crosshair"
          }`}
          onPointerDown={handleDetailPointerDown}
          onPointerMove={handleDetailPointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            setHoverTime(null);
            setHoveredWarpIdx(null);
            handlePointerUp();
          }}
          onWheel={handleWheel}
        />
      </div>
    </div>
  );
};
