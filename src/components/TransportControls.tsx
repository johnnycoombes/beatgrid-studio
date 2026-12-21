import React from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GitCompare,
  MoveHorizontal,
  Pause,
  Play,
  Repeat,
  SkipBack,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { BeatGrid } from "../types";
import { formatTimecode, getBeatAtTime } from "../utils/gridMath";

interface TransportControlsProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  grid: BeatGrid | undefined;
  metronomeEnabled: boolean;
  clickVolume: number;
  musicVolume: number;
  zoomSeconds: number;
  loopEnabled: boolean;
  showActivations: boolean;
  showRawBeats: boolean;
  dragGridMode: boolean;
  disabled: boolean;
  onTogglePlay: () => void;
  onJumpBeat: (delta: number) => void;
  onJumpBar: (delta: number) => void;
  onJumpFirstDownbeat: () => void;
  onToggleLoop: () => void;
  onToggleMetronome: () => void;
  onClickVolumeChange: (val: number) => void;
  onMusicVolumeChange: (val: number) => void;
  onZoomChange: (val: number) => void;
  onToggleActivations: () => void;
  onToggleRawBeats: () => void;
  onToggleDragGridMode: () => void;
}

export const TransportControls: React.FC<TransportControlsProps> = ({
  isPlaying,
  currentTime,
  duration,
  grid,
  metronomeEnabled,
  clickVolume,
  musicVolume,
  zoomSeconds,
  loopEnabled,
  showActivations,
  showRawBeats,
  dragGridMode,
  disabled,
  onTogglePlay,
  onJumpBeat,
  onJumpBar,
  onJumpFirstDownbeat,
  onToggleLoop,
  onToggleMetronome,
  onClickVolumeChange,
  onMusicVolumeChange,
  onZoomChange,
  onToggleActivations,
  onToggleRawBeats,
  onToggleDragGridMode,
}) => {
  const beatInfo = getBeatAtTime(grid, currentTime);
  const bpb = grid?.beats_per_bar ?? 4;

  return (
    <div className="transport">
      {/* Left: Transport Buttons & Bar.Beat LED */}
      <div className="transport__group">
        <button
          className="icon-btn"
          onClick={onJumpFirstDownbeat}
          disabled={disabled}
          title="Jump to Bar 1.1 (Home)"
        >
          <SkipBack size={15} />
        </button>
        <button
          className="icon-btn"
          onClick={() => onJumpBar(-1)}
          disabled={disabled}
          title="Previous Bar (Shift+Left)"
        >
          <ChevronsLeft size={15} />
        </button>
        <button
          className="icon-btn"
          onClick={() => onJumpBeat(-1)}
          disabled={disabled}
          title="Previous Beat (Left Arrow)"
        >
          <ChevronLeft size={15} />
        </button>

        <button
          className={`play-btn ${isPlaying ? "play-btn--playing" : ""}`}
          onClick={onTogglePlay}
          disabled={disabled}
          title="Play / Pause (Space)"
        >
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>

        <button
          className="icon-btn"
          onClick={() => onJumpBeat(1)}
          disabled={disabled}
          title="Next Beat (Right Arrow)"
        >
          <ChevronRight size={15} />
        </button>
        <button
          className="icon-btn"
          onClick={() => onJumpBar(1)}
          disabled={disabled}
          title="Next Bar (Shift+Right)"
        >
          <ChevronsRight size={15} />
        </button>

        <button
          className={`toggle-chip ${loopEnabled ? "toggle-chip--amber" : ""}`}
          onClick={onToggleLoop}
          disabled={disabled}
          title="4-Bar Audition Loop (L)"
        >
          <Repeat size={13} />
          <span>4 Bar Loop</span>
        </button>
      </div>

      {/* Center: Timecode & Beat LEDs */}
      <div className="transport__readout">
        <div className="timecode mono">
          <span className="timecode__cur">{formatTimecode(currentTime)}</span>
          <span className="timecode__sep">/</span>
          <span className="timecode__dur">{formatTimecode(duration)}</span>
        </div>

        <div className="beat-meter" title="Current Bar.Beat">
          <span className="beat-meter__label mono">
            {String(beatInfo.barNumber).padStart(3, "0")}.{beatInfo.beatInBar}
          </span>
          <div className="beat-leds">
            {Array.from({ length: Math.min(bpb, 8) }, (_, i) => {
              const beatNum = i + 1;
              const active = beatInfo.beatInBar === beatNum;
              const isDown = beatNum === 1;
              return (
                <span
                  key={beatNum}
                  className={`beat-led ${
                    active ? (isDown ? "beat-led--down" : "beat-led--on") : ""
                  }`}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Right: Metronome, Volumes, Overlays & Zoom */}
      <div className="transport__group transport__group--right">
        <button
          className={`toggle-chip ${metronomeEnabled ? "toggle-chip--red" : ""}`}
          onClick={onToggleMetronome}
          disabled={disabled}
          title="Toggle Metronome Click Audition (M)"
        >
          {metronomeEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
          <span>Click</span>
        </button>

        <label className="mini-slider" title="Metronome Click Volume">
          <span>Click</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={clickVolume}
            onChange={(e) => onClickVolumeChange(Number(e.target.value))}
          />
        </label>

        <label className="mini-slider" title="Track Audio Volume">
          <span>Track</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={musicVolume}
            onChange={(e) => onMusicVolumeChange(Number(e.target.value))}
          />
        </label>

        <div className="transport__divider" />

        <button
          className={`icon-toggle ${dragGridMode ? "icon-toggle--active" : ""}`}
          onClick={onToggleDragGridMode}
          disabled={disabled}
          title="Drag Grid Mode (slip beatgrid directly on waveform)"
        >
          <MoveHorizontal size={14} />
        </button>

        <button
          className={`icon-toggle ${showActivations ? "icon-toggle--active" : ""}`}
          onClick={onToggleActivations}
          disabled={disabled}
          title="Overlay BLSTM Beat/Downbeat Probability Activations"
        >
          <Activity size={14} />
        </button>

        <button
          className={`icon-toggle ${showRawBeats ? "icon-toggle--active" : ""}`}
          onClick={onToggleRawBeats}
          disabled={disabled}
          title="Overlay Raw HMM Detected Beats"
        >
          <GitCompare size={14} />
        </button>

        <div className="zoom-control" title="Waveform Zoom Window">
          <button
            className="icon-btn"
            onClick={() =>
              onZoomChange(Math.max(2, Number((zoomSeconds * 0.75).toFixed(1))))
            }
            disabled={disabled}
          >
            <ZoomIn size={13} />
          </button>
          <input
            type="range"
            min={2}
            max={32}
            step={0.5}
            value={Math.min(32, zoomSeconds)}
            onChange={(e) => onZoomChange(Number(e.target.value))}
          />
          <button
            className="icon-btn"
            onClick={() =>
              onZoomChange(
                Math.min(45, Number((zoomSeconds * 1.33).toFixed(1))),
              )
            }
            disabled={disabled}
          >
            <ZoomOut size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
