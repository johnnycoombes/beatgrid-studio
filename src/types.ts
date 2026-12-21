export type ModelChoice = "model8" | "model7";
export type LatticeUnit = 44100 | 11025;
export type GridMode = "warp" | "constant";
export type ExportFormat = "rekordbox_xml" | "anlz" | "json" | "csv";

export interface WarpMarker {
  bar_number: number;
  beat_index: number;
  time: number;
  us: number;
  bpm: number;
  bpm_x100: number;
  bar: 1; // Warp markers ALWAYS fall on a downbeat (bar 1)
}

export interface BeatEntry {
  index: number;
  bar: number;
  bar_number: number;
  bpm: number; // BPM * 100 (Rekordbox PQTZ integer representation)
  us: number; // Truncated sample-lattice microseconds
  time: number; // Seconds (us / 1_000_000)
  is_warp_marker: boolean;
}

export interface BeatGrid {
  mode: GridMode;
  bpm: number;
  bpm_x100: number;
  phase: number;
  beats_per_bar: number;
  downbeat_offset: number;
  unit: LatticeUnit;
  count: number;
  first: number;
  warp_markers: WarpMarker[];
  beats: BeatEntry[];
}

export interface WaveformLayer {
  bins: number;
  bins_per_second?: number;
  peaks: number[];
  low: number[];
  mid: number[];
  high: number[];
  band_peak?: number;
  band_stacked?: boolean;
}

export interface ActivationCurve {
  fps: number;
  beat: number[];
  downbeat: number[];
}

export interface WaveformData {
  duration: number;
  pwvc?: [number, number, number];
  overview: WaveformLayer;
  detail: WaveformLayer;
  activations: ActivationCurve | null;
}

export interface TrackMetadata {
  filename: string;
  title: string;
  artist: string;
  album: string;
  sample_rate: number;
  channels: number;
  bitrate: number | null;
  duration: number | null;
  size_bytes: number;
  format: string;
}

export interface AnalysisSettings {
  model: ModelChoice;
  chunk_seconds: number;
  min_bpm: number;
  max_bpm: number;
  beats_per_bar: number;
  unit: LatticeUnit;
}

export interface TrackAnalysis {
  file_path: string;
  filename: string;
  metadata: TrackMetadata;
  model: ModelChoice;
  duration: number;
  analysis_seconds: number;
  detected_beats: [number, number][];
  grid: BeatGrid;
  warp_grid?: BeatGrid;
  constant_grid?: BeatGrid;
  waveform: WaveformData;
  settings: AnalysisSettings;
}

export type TrackStatus = "idle" | "queued" | "analyzing" | "ready" | "error";

export interface TrackItem {
  id: string;
  file_path: string;
  filename: string;
  status: TrackStatus;
  progress: number;
  stage: string;
  error?: string;
  analysis?: TrackAnalysis;
  activeGrid?: BeatGrid;
  originalGrid?: BeatGrid;
  history: BeatGrid[];
  historyIndex: number;
  dirty: boolean;
}

export interface BackendHealth {
  status: string;
  version: string;
  python: string;
  platform: string;
  ffmpeg: string | null;
  numpy: boolean;
  models_dir: string;
  models: string[];
}

export interface BackendState {
  baseUrl: string;
  port: number;
  status: "starting" | "ready" | "error";
  error?: string;
  logs: string[];
}

export interface BeatgridDesktopAPI {
  platform: string;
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

declare global {
  interface Window {
    beatgridAPI?: BeatgridDesktopAPI;
  }
}
