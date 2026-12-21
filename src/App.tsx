import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  FolderPlus,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { engineClient } from "./api/client";
import { AudioMetronomeEngine } from "./audio/audioEngine";
import { ExportModal } from "./components/ExportModal";
import { GridEditorPanel } from "./components/GridEditorPanel";
import { TitleBar } from "./components/TitleBar";
import { TrackSidebar } from "./components/TrackSidebar";
import { TransportControls } from "./components/TransportControls";
import { WaveformCanvas } from "./components/WaveformCanvas";
import {
  AnalysisSettings,
  BackendHealth,
  BackendState,
  BeatGrid,
  GridMode,
  LatticeUnit,
  TrackAnalysis,
  TrackItem,
} from "./types";
import {
  adjustGridBpm,
  buildBarWarpGridClient,
  buildConstantGridClient,
  changeGridUnit,
  cycleBarPhase,
  findNearestBeat,
  getDownbeatTimes,
  moveWarpMarker,
  nudgeGridPhase,
  scaleGridTempo,
  setDownbeatAtTime,
  warpNearestDownbeatToTime,
} from "./utils/gridMath";

const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|aac|ogg|aif|aiff|opus|wma)$/i;

const DEFAULT_SETTINGS: AnalysisSettings = {
  model: "model8",
  chunk_seconds: 60,
  min_bpm: 70,
  max_bpm: 180,
  beats_per_bar: 4,
  unit: 44100,
};

function basename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const App: React.FC = () => {
  const isWindows =
    window.beatgridAPI?.platform === "win32" ||
    navigator.userAgent.toLowerCase().includes("windows");

  const [backendState, setBackendState] = useState<BackendState>({
    baseUrl: "http://127.0.0.1:18421",
    port: 18421,
    status: window.beatgridAPI ? "starting" : "ready",
    logs: [],
  });
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [settings, setSettings] = useState<AnalysisSettings>(DEFAULT_SETTINGS);

  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Playback & visual state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [zoomSeconds, setZoomSeconds] = useState(12);
  const [metronomeEnabled, setMetronomeEnabled] = useState(true);
  const [clickVolume, setClickVolume] = useState(0.65);
  const [musicVolume, setMusicVolume] = useState(0.85);
  const [loopRange, setLoopRange] = useState<[number, number] | null>(null);
  const [showActivations, setShowActivations] = useState(true);
  const [showRawBeats, setShowRawBeats] = useState(false);
  const [dragGridMode, setDragGridMode] = useState(false);

  const engineRef = useRef<AudioMetronomeEngine | null>(null);
  const activeGridRef = useRef<BeatGrid | undefined>(undefined);
  const rafRef = useRef<number | null>(null);
  const liveDragSnapshotRef = useRef<BeatGrid | null>(null);

  const activeTrack = useMemo(
    () => tracks.find((t) => t.id === activeTrackId) || null,
    [tracks, activeTrackId],
  );

  const readyTracks = useMemo(
    () => tracks.filter((t) => t.status === "ready"),
    [tracks],
  );

  const activeGrid = activeTrack?.activeGrid;
  const activeDuration = activeTrack?.analysis?.duration ?? 0;

  useEffect(() => {
    activeGridRef.current = activeGrid;
    if (engineRef.current && isPlaying) {
      engineRef.current.syncBeatCursor(engineRef.current.getCurrentTime());
    }
  }, [activeGrid, isPlaying]);

  // Initialize Web Audio + Metronome engine once
  useEffect(() => {
    const engine = new AudioMetronomeEngine();
    engine.setBeatsProvider(() => activeGridRef.current?.beats ?? []);
    engine.setMetronomeEnabled(true);
    engine.setClickVolume(0.65);
    engine.setMusicVolume(0.85);
    const offEnded = engine.onEnded(() => setIsPlaying(false));
    engineRef.current = engine;

    return () => {
      offEnded();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Poll health from local Python sidecar
  const fetchHealth = useCallback(async (url?: string) => {
    if (url) engineClient.setBaseUrl(url);
    try {
      const h = await engineClient.health();
      setHealth(h);
      setBackendState((prev) => ({
        ...prev,
        status: "ready",
        error: undefined,
      }));
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    const desktop = window.beatgridAPI;
    if (!desktop) {
      void fetchHealth("http://127.0.0.1:18421");
      return;
    }

    let unsub: (() => void) | undefined;
    desktop.getBackendState().then((st) => {
      setBackendState(st);
      engineClient.setBaseUrl(st.baseUrl);
      if (st.status === "ready") void fetchHealth(st.baseUrl);
    });

    unsub = desktop.onBackendStateChanged((st) => {
      setBackendState(st);
      engineClient.setBaseUrl(st.baseUrl);
      if (st.status === "ready") void fetchHealth(st.baseUrl);
    });

    return () => {
      if (unsub) unsub();
    };
  }, [fetchHealth]);

  // Load audio stream when active track changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setLoopRange(null);
    engine.setLoopRange(null);

    if (activeTrack && backendState.status === "ready") {
      const streamUrl = engineClient.getAudioStreamUrl(activeTrack.file_path);
      engine.loadTrack(streamUrl);
      setIsPlaying(false);
      setCurrentTime(0);
    } else {
      engine.unload();
      setIsPlaying(false);
      setCurrentTime(0);
    }
  }, [activeTrack?.id, activeTrack?.file_path, backendState.status]);

  // 60fps playhead animation loop while playing
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const engine = engineRef.current;
      if (engine) {
        setCurrentTime(engine.getCurrentTime());
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  // --- Track Queue Management ---
  const applyAnalysisToTrack = useCallback(
    (trackId: string, analysis: TrackAnalysis) => {
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                status: "ready",
                progress: 1,
                stage: "Complete",
                error: undefined,
                analysis,
                activeGrid: analysis.grid,
                originalGrid: analysis.grid,
                history: [analysis.grid],
                historyIndex: 0,
                dirty: false,
              }
            : t,
        ),
      );
    },
    [],
  );

  const analyzeSingleTrack = useCallback(
    async (
      trackId: string,
      overrideSettings?: AnalysisSettings,
      filePathOverride?: string,
    ) => {
      const existing = tracks.find((t) => t.id === trackId);
      const filePath = filePathOverride || existing?.file_path;
      if (!filePath) return;

      const runSettings = overrideSettings || settings;
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                status: "analyzing",
                progress: 0.02,
                stage: "Starting",
                error: undefined,
              }
            : t,
        ),
      );

      try {
        const { job_id } = await engineClient.startAnalyze(
          filePath,
          runSettings,
        );
        const poll = async () => {
          while (true) {
            const job = await engineClient.getJob(job_id);
            if (job.status === "completed" && job.result) {
              applyAnalysisToTrack(trackId, job.result);
              return;
            }
            if (job.status === "failed") {
              setTracks((prev) =>
                prev.map((t) =>
                  t.id === trackId
                    ? {
                        ...t,
                        status: "error",
                        stage: "Error",
                        error: job.error || "Analysis failed",
                      }
                    : t,
                ),
              );
              return;
            }
            setTracks((prev) =>
              prev.map((t) =>
                t.id === trackId
                  ? {
                      ...t,
                      status: "analyzing",
                      progress: job.progress,
                      stage: job.stage,
                    }
                  : t,
              ),
            );
            await new Promise((r) => setTimeout(r, 260));
          }
        };
        await poll();
      } catch (err) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  status: "error",
                  stage: "Error",
                  error: err instanceof Error ? err.message : String(err),
                }
              : t,
          ),
        );
      }
    },
    [tracks, settings, applyAnalysisToTrack],
  );

  const addFilePaths = useCallback(
    async (paths: string[], autoAnalyzeSingle = true) => {
      if (paths.length === 0) return;

      // Expand any dropped directories via backend /api/scan-folder
      const resolvedFiles: string[] = [];
      for (const p of paths) {
        if (AUDIO_EXT_RE.test(p)) {
          resolvedFiles.push(p);
        } else {
          try {
            const scanned = await engineClient.scanFolder(p, true);
            resolvedFiles.push(...scanned.files);
          } catch {
            // If not a folder, still allow attempting to add
            resolvedFiles.push(p);
          }
        }
      }

      if (resolvedFiles.length === 0) return;

      const existingSet = new Set(tracks.map((t) => t.file_path));
      const newItems: TrackItem[] = [];
      for (const fp of resolvedFiles) {
        if (existingSet.has(fp)) continue;
        existingSet.add(fp);
        newItems.push({
          id: makeId(),
          file_path: fp,
          filename: basename(fp),
          status: "idle",
          progress: 0,
          stage: "Ready",
          history: [],
          historyIndex: -1,
          dirty: false,
        });
      }

      if (newItems.length === 0) return;

      setTracks((prev) => [...prev, ...newItems]);
      if (!activeTrackId) {
        setActiveTrackId(newItems[0].id);
      }

      // Auto-analyze immediately if a single file was added and engine is ready
      if (
        autoAnalyzeSingle &&
        newItems.length === 1 &&
        backendState.status === "ready"
      ) {
        void analyzeSingleTrack(
          newItems[0].id,
          settings,
          newItems[0].file_path,
        );
      }
    },
    [tracks, activeTrackId, backendState.status, analyzeSingleTrack, settings],
  );

  const handleAddFilesDialog = useCallback(async () => {
    const desktop = window.beatgridAPI;
    if (desktop) {
      const files = await desktop.openAudioFiles();
      if (files.length > 0) await addFilePaths(files);
    }
  }, [addFilePaths]);

  const handleAddFolderDialog = useCallback(async () => {
    const desktop = window.beatgridAPI;
    if (desktop) {
      const folder = await desktop.openFolder();
      if (folder) {
        try {
          const scanned = await engineClient.scanFolder(folder, true);
          await addFilePaths(scanned.files, false);
        } catch (err) {
          console.error("Folder scan failed:", err);
        }
      }
    }
  }, [addFilePaths]);

  const handleAnalyzeAll = useCallback(async () => {
    const pending = tracks.filter(
      (t) => t.status === "idle" || t.status === "error",
    );
    if (pending.length === 0) return;

    const pathToId = new Map(pending.map((t) => [t.file_path, t.id]));
    setTracks((prev) =>
      prev.map((t) =>
        pathToId.has(t.file_path)
          ? {
              ...t,
              status: "queued",
              progress: 0,
              stage: "Queued",
              error: undefined,
            }
          : t,
      ),
    );

    try {
      const { batch_id } = await engineClient.startBatch(
        pending.map((t) => t.file_path),
        settings,
      );
      setActiveBatchId(batch_id);

      while (true) {
        const batch = await engineClient.getBatch(batch_id);
        setTracks((prev) =>
          prev.map((t) => {
            const bItem = batch.items.find(
              (it) => it.file_path === t.file_path,
            );
            if (!bItem) return t;
            if (
              bItem.status === "completed" &&
              bItem.result &&
              t.status !== "ready"
            ) {
              return {
                ...t,
                status: "ready",
                progress: 1,
                stage: "Complete",
                error: undefined,
                analysis: bItem.result,
                activeGrid: bItem.result.grid,
                originalGrid: bItem.result.grid,
                history: [bItem.result.grid],
                historyIndex: 0,
                dirty: false,
              };
            }
            if (bItem.status === "failed") {
              return {
                ...t,
                status: "error",
                stage: "Error",
                error: bItem.error || "Analysis failed",
              };
            }
            if (bItem.status === "cancelled") {
              return { ...t, status: "idle", progress: 0, stage: "Cancelled" };
            }
            if (bItem.status === "running" || bItem.status === "queued") {
              return {
                ...t,
                status: bItem.status === "running" ? "analyzing" : "queued",
                progress: bItem.progress,
                stage: bItem.stage,
              };
            }
            return t;
          }),
        );

        if (batch.status === "completed" || batch.status === "cancelled") {
          setActiveBatchId(null);
          return;
        }
        await new Promise((r) => setTimeout(r, 320));
      }
    } catch (err) {
      setActiveBatchId(null);
      console.error("Batch analysis error:", err);
    }
  }, [tracks, settings]);

  const handleCancelBatch = useCallback(async () => {
    if (!activeBatchId) return;
    try {
      await engineClient.cancelBatch(activeBatchId);
    } catch {
      // Ignore
    }
  }, [activeBatchId]);

  const handleRemoveTrack = useCallback(
    (id: string) => {
      setTracks((prev) => {
        const next = prev.filter((t) => t.id !== id);
        if (activeTrackId === id) {
          setActiveTrackId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [activeTrackId],
  );

  const handleClearTracks = useCallback(() => {
    setTracks([]);
    setActiveTrackId(null);
  }, []);

  // --- Grid Editing & Undo/Redo Stack ---
  const commitGridEdit = useCallback(
    (nextGrid: BeatGrid) => {
      if (!activeTrackId) return;
      setTracks((prev) =>
        prev.map((t) => {
          if (t.id !== activeTrackId) return t;
          const baseHistory = t.history.slice(0, t.historyIndex + 1);
          const nextHistory = [...baseHistory, nextGrid].slice(-60);
          return {
            ...t,
            activeGrid: nextGrid,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
            dirty: true,
          };
        }),
      );
    },
    [activeTrackId],
  );

  const previewGridEdit = useCallback(
    (nextGrid: BeatGrid) => {
      if (!activeTrackId) return;
      setTracks((prev) =>
        prev.map((t) =>
          t.id === activeTrackId
            ? { ...t, activeGrid: nextGrid, dirty: true }
            : t,
        ),
      );
    },
    [activeTrackId],
  );

  const handleUndo = useCallback(() => {
    if (!activeTrackId) return;
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== activeTrackId || t.historyIndex <= 0) return t;
        const nextIdx = t.historyIndex - 1;
        return {
          ...t,
          historyIndex: nextIdx,
          activeGrid: t.history[nextIdx],
          dirty: nextIdx > 0,
        };
      }),
    );
  }, [activeTrackId]);

  const handleRedo = useCallback(() => {
    if (!activeTrackId) return;
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== activeTrackId || t.historyIndex >= t.history.length - 1)
          return t;
        const nextIdx = t.historyIndex + 1;
        return {
          ...t,
          historyIndex: nextIdx,
          activeGrid: t.history[nextIdx],
          dirty: nextIdx > 0,
        };
      }),
    );
  }, [activeTrackId]);

  const handleResetGrid = useCallback(() => {
    if (!activeTrack?.originalGrid) return;
    commitGridEdit(activeTrack.originalGrid);
    setTracks((prev) =>
      prev.map((t) => (t.id === activeTrack.id ? { ...t, dirty: false } : t)),
    );
  }, [activeTrack, commitGridEdit]);

  const handleBpmChange = useCallback(
    (newBpm: number, anchorAtPlayhead = true) => {
      if (!activeGrid || activeDuration <= 0) return;
      const next = adjustGridBpm(
        activeGrid,
        activeDuration,
        newBpm,
        anchorAtPlayhead ? currentTime : undefined,
      );
      commitGridEdit(next);
    },
    [activeGrid, activeDuration, currentTime, commitGridEdit],
  );

  const handleScaleTempo = useCallback(
    (factor: 0.5 | 2) => {
      if (!activeGrid || activeDuration <= 0) return;
      commitGridEdit(scaleGridTempo(activeGrid, activeDuration, factor));
    },
    [activeGrid, activeDuration, commitGridEdit],
  );

  const handleNudgePhase = useCallback(
    (deltaMs: number) => {
      if (!activeGrid || activeDuration <= 0) return;
      commitGridEdit(nudgeGridPhase(activeGrid, activeDuration, deltaMs));
    },
    [activeGrid, activeDuration, commitGridEdit],
  );

  const handleNudgePhaseLive = useCallback(
    (deltaMs: number, commit: boolean) => {
      if (!activeGrid || activeDuration <= 0) return;
      if (commit) {
        liveDragSnapshotRef.current = null;
        commitGridEdit(activeGrid);
        return;
      }
      if (!liveDragSnapshotRef.current) {
        liveDragSnapshotRef.current = activeGrid;
      }
      previewGridEdit(nudgeGridPhase(activeGrid, activeDuration, deltaMs));
    },
    [activeGrid, activeDuration, commitGridEdit, previewGridEdit],
  );

  const handleMoveWarpMarkerLive = useCallback(
    (barIndex: number, newTimeSec: number, commit: boolean) => {
      if (!activeGrid || activeDuration <= 0) return;
      const next = moveWarpMarker(
        activeGrid,
        activeDuration,
        barIndex,
        newTimeSec,
      );
      if (commit) {
        liveDragSnapshotRef.current = null;
        commitGridEdit(next);
      } else {
        if (!liveDragSnapshotRef.current) {
          liveDragSnapshotRef.current = activeGrid;
        }
        previewGridEdit(next);
      }
    },
    [activeGrid, activeDuration, commitGridEdit, previewGridEdit],
  );

  const handleSetDownbeat = useCallback(
    (snapPhase: boolean) => {
      if (!activeGrid || activeDuration <= 0) return;
      commitGridEdit(
        setDownbeatAtTime(activeGrid, activeDuration, currentTime, snapPhase),
      );
    },
    [activeGrid, activeDuration, currentTime, commitGridEdit],
  );

  const handleWarpNearestDownbeat = useCallback(() => {
    if (!activeGrid || activeDuration <= 0) return;
    commitGridEdit(
      warpNearestDownbeatToTime(activeGrid, activeDuration, currentTime),
    );
  }, [activeGrid, activeDuration, currentTime, commitGridEdit]);

  const handleCycleBarPhase = useCallback(
    (delta: number) => {
      if (!activeGrid || activeDuration <= 0) return;
      commitGridEdit(cycleBarPhase(activeGrid, activeDuration, delta));
    },
    [activeGrid, activeDuration, commitGridEdit],
  );

  const handleModeChange = useCallback(
    (mode: GridMode) => {
      if (!activeTrack?.analysis || !activeGrid) return;
      if (mode === "warp") {
        if (activeTrack.analysis.warp_grid && activeGrid.mode === "constant") {
          commitGridEdit(activeTrack.analysis.warp_grid);
        } else {
          commitGridEdit(
            buildBarWarpGridClient({
              downbeatTimes: getDownbeatTimes(activeGrid),
              duration: activeDuration,
              beats_per_bar: activeGrid.beats_per_bar,
              unit: activeGrid.unit,
              fallbackBpm: activeGrid.bpm,
            }),
          );
        }
      } else {
        commitGridEdit(
          buildConstantGridClient({
            duration: activeDuration,
            bpm: activeGrid.bpm,
            phase: activeGrid.phase,
            beats_per_bar: activeGrid.beats_per_bar,
            downbeat_offset: 0,
            unit: activeGrid.unit,
          }),
        );
      }
    },
    [activeTrack, activeGrid, activeDuration, commitGridEdit],
  );

  const handleUnitChange = useCallback(
    (unit: LatticeUnit) => {
      if (!activeGrid || activeDuration <= 0) return;
      commitGridEdit(changeGridUnit(activeGrid, activeDuration, unit));
    },
    [activeGrid, activeDuration, commitGridEdit],
  );

  // --- Transport Controls ---
  const handleSeek = useCallback((timeSec: number) => {
    engineRef.current?.seek(timeSec);
    setCurrentTime(timeSec);
  }, []);

  const handleTogglePlay = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !activeTrack) return;
    if (engine.isPlaying()) {
      engine.pause();
      setIsPlaying(false);
    } else {
      try {
        await engine.play();
        setIsPlaying(true);
      } catch (err) {
        console.error("Audio playback failed:", err);
      }
    }
  }, [activeTrack]);

  const handleJumpBeat = useCallback(
    (delta: number) => {
      if (!activeGrid || activeGrid.beats.length === 0) return;
      const nearest = findNearestBeat(activeGrid.beats, currentTime);
      const idx = nearest ? nearest.index : 0;
      const target = Math.max(
        0,
        Math.min(activeGrid.beats.length - 1, idx + delta),
      );
      handleSeek(activeGrid.beats[target].time);
    },
    [activeGrid, currentTime, handleSeek],
  );

  const handleJumpBar = useCallback(
    (delta: number) => {
      if (!activeGrid || activeGrid.warp_markers.length === 0) return;
      const markers = activeGrid.warp_markers;
      let curIdx = 0;
      for (let i = 0; i < markers.length; i++) {
        if (markers[i].time <= currentTime + 0.04) curIdx = i;
        else break;
      }
      const nextIdx = Math.max(0, Math.min(markers.length - 1, curIdx + delta));
      handleSeek(markers[nextIdx].time);
    },
    [activeGrid, currentTime, handleSeek],
  );

  const handleJumpFirstDownbeat = useCallback(() => {
    const first = activeGrid?.warp_markers[0] ?? activeGrid?.beats[0];
    handleSeek(first ? first.time : 0);
  }, [activeGrid, handleSeek]);

  const handleToggleLoop = useCallback(() => {
    if (loopRange) {
      setLoopRange(null);
      engineRef.current?.setLoopRange(null);
      return;
    }
    if (!activeGrid || activeGrid.warp_markers.length < 2) return;
    const markers = activeGrid.warp_markers;
    let barIdx = 0;
    for (let i = 0; i < markers.length; i++) {
      if (markers[i].time <= currentTime + 0.05) barIdx = i;
      else break;
    }
    const endIdx = Math.min(markers.length - 1, barIdx + 4);
    const start = markers[barIdx].time;
    const end =
      endIdx > barIdx
        ? markers[endIdx].time
        : Math.min(
            activeDuration,
            start + (60 / activeGrid.bpm) * activeGrid.beats_per_bar * 4,
          );
    const range: [number, number] = [start, end];
    setLoopRange(range);
    engineRef.current?.setLoopRange(range);
  }, [loopRange, activeGrid, currentTime, activeDuration]);

  const handleToggleMetronome = useCallback(() => {
    setMetronomeEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setMetronomeEnabled(next);
      return next;
    });
  }, []);

  const handleClickVolume = useCallback((v: number) => {
    setClickVolume(v);
    engineRef.current?.setClickVolume(v);
  }, []);

  const handleMusicVolume = useCallback((v: number) => {
    setMusicVolume(v);
    engineRef.current?.setMusicVolume(v);
  }, []);

  // --- Global Keyboard Shortcuts ---
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA")
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey) {
        handleToggleMetronome();
      } else if (e.key.toLowerCase() === "l" && !e.ctrlKey && !e.metaKey) {
        handleToggleLoop();
      } else if (e.key.toLowerCase() === "w" && !e.ctrlKey && !e.metaKey) {
        handleWarpNearestDownbeat();
      } else if (e.key === "Home") {
        handleJumpFirstDownbeat();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (e.altKey) handleNudgePhase(-10);
        else if (e.shiftKey) handleJumpBar(-1);
        else handleJumpBeat(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (e.altKey) handleNudgePhase(10);
        else if (e.shiftKey) handleJumpBar(1);
        else handleJumpBeat(1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void handleAddFilesDialog();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
        e.preventDefault();
        if (readyTracks.length > 0) setExportOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleTogglePlay,
    handleToggleMetronome,
    handleToggleLoop,
    handleWarpNearestDownbeat,
    handleJumpFirstDownbeat,
    handleNudgePhase,
    handleJumpBar,
    handleJumpBeat,
    handleUndo,
    handleRedo,
    handleAddFilesDialog,
    readyTracks.length,
  ]);

  const handleRestartBackend = useCallback(async () => {
    const desktop = window.beatgridAPI;
    if (desktop) {
      const st = await desktop.restartBackend();
      setBackendState(st);
      if (st.status === "ready") void fetchHealth(st.baseUrl);
    } else {
      void fetchHealth();
    }
  }, [fetchHealth]);

  return (
    <div className="app-shell">
      <TitleBar
        backendState={backendState}
        health={health}
        readyTrackCount={readyTracks.length}
        hasActiveTrack={activeTrack?.status === "ready"}
        isWindows={isWindows}
        onAddFiles={handleAddFilesDialog}
        onAddFolder={handleAddFolderDialog}
        onOpenExport={() => setExportOpen(true)}
        onRestartBackend={handleRestartBackend}
      />

      {/* Engine diagnostics banner if backend has missing dependencies */}
      {(backendState.status === "error" ||
        (health && (!health.numpy || !health.ffmpeg))) && (
        <div className="setup-banner">
          <AlertTriangle size={15} />
          {backendState.status === "error" ? (
            <span>
              <strong>Python engine error:</strong> {backendState.error}
            </span>
          ) : !health?.numpy ? (
            <span>
              <strong>NumPy not installed in Python backend.</strong> Run{" "}
              <code>pip install -r backend/requirements.txt</code> then restart
              the engine.
            </span>
          ) : (
            <span>
              <strong>ffmpeg not found on PATH:</strong> WAV files work
              natively; install ffmpeg (<code>winget install Gyan.FFmpeg</code>)
              for MP3/FLAC/M4A/AAC decoding.
            </span>
          )}
          <button
            className="btn btn--surface btn--xs"
            onClick={handleRestartBackend}
          >
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}

      <div className="workspace">
        <TrackSidebar
          tracks={tracks}
          activeTrackId={activeTrackId}
          batchRunning={activeBatchId !== null}
          onSelectTrack={setActiveTrackId}
          onRemoveTrack={handleRemoveTrack}
          onClearTracks={handleClearTracks}
          onAddFiles={handleAddFilesDialog}
          onAddFolder={handleAddFolderDialog}
          onDropFiles={(paths) => void addFilePaths(paths)}
          onAnalyzeSingle={(id) => void analyzeSingleTrack(id)}
          onAnalyzeAll={() => void handleAnalyzeAll()}
          onCancelBatch={() => void handleCancelBatch()}
        />

        <main className="deck">
          {!activeTrack ? (
            <div className="empty-deck">
              <div className="empty-deck__icon">
                <Music2 size={36} />
              </div>
              <h1>Beatgrid Studio</h1>
              <p className="empty-deck__desc">
                High-precision rekordbox 7 BLSTM + HMM beat &amp; downbeat
                analysis with per-bar downbeat warp markers, RGB waveform
                scrubbing, live metronome auditioning, and Rekordbox XML / ANLZ
                export.
              </p>
              <div className="empty-deck__actions">
                <button
                  className="btn btn--primary"
                  onClick={handleAddFilesDialog}
                >
                  <Plus size={16} />
                  <span>Open Audio Track(s)</span>
                </button>
                <button
                  className="btn btn--surface"
                  onClick={handleAddFolderDialog}
                >
                  <FolderPlus size={16} />
                  <span>Batch Analyze Folder</span>
                </button>
              </div>
              <div className="shortcut-grid">
                <div>
                  <kbd>Space</kbd> Play / Pause
                </div>
                <div>
                  <kbd>M</kbd> Metronome Click
                </div>
                <div>
                  <kbd>L</kbd> 4-Bar Loop
                </div>
                <div>
                  <kbd>W</kbd> Warp Nearest Bar 1
                </div>
                <div>
                  <kbd>← / →</kbd> Prev / Next Beat
                </div>
                <div>
                  <kbd>Shift + ←/→</kbd> Prev / Next Bar
                </div>
                <div>
                  <kbd>Alt + ←/→</kbd> Slip Grid ±10ms
                </div>
                <div>
                  <kbd>Ctrl+Z / Y</kbd> Undo / Redo
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Active Track Header */}
              <div className="deck-header">
                <div className="deck-header__info">
                  <h2>
                    {activeTrack.analysis?.metadata.title ||
                      activeTrack.filename}
                  </h2>
                  <span className="deck-header__sub">
                    {activeTrack.analysis?.metadata.artist
                      ? `${activeTrack.analysis.metadata.artist} · `
                      : ""}
                    {activeTrack.file_path}
                  </span>
                </div>
                <div className="deck-header__badges">
                  {activeTrack.analysis?.metadata.format && (
                    <span className="meta-pill">
                      {activeTrack.analysis.metadata.format}
                    </span>
                  )}
                  {activeTrack.analysis?.metadata.sample_rate && (
                    <span className="meta-pill mono">
                      {(
                        activeTrack.analysis.metadata.sample_rate / 1000
                      ).toFixed(1)}{" "}
                      kHz
                    </span>
                  )}
                  {activeGrid && (
                    <span className="meta-pill meta-pill--amber mono">
                      {activeGrid.warp_markers.length} Bar Warps · Downbeat 1
                    </span>
                  )}
                  {activeTrack.status !== "ready" &&
                    activeTrack.status !== "analyzing" && (
                      <button
                        className="btn btn--accent btn--sm"
                        onClick={() => void analyzeSingleTrack(activeTrack.id)}
                      >
                        <Sparkles size={13} />
                        <span>Analyze Track</span>
                      </button>
                    )}
                </div>
              </div>

              {/* Waveform or Analysis Progress Overlay */}
              <div className="waveform-stage">
                <WaveformCanvas
                  waveform={activeTrack.analysis?.waveform}
                  grid={activeGrid}
                  detectedBeats={activeTrack.analysis?.detected_beats}
                  duration={activeDuration}
                  currentTime={currentTime}
                  zoomSeconds={zoomSeconds}
                  showActivations={showActivations}
                  showRawBeats={showRawBeats}
                  dragGridMode={dragGridMode}
                  loopRange={loopRange}
                  onSeek={handleSeek}
                  onZoomChange={setZoomSeconds}
                  onNudgePhaseLive={handleNudgePhaseLive}
                  onMoveWarpMarkerLive={handleMoveWarpMarkerLive}
                />

                {activeTrack.status === "analyzing" && (
                  <div className="waveform-overlay">
                    <Loader2 size={28} className="spin text-accent" />
                    <div className="waveform-overlay__title">
                      {activeTrack.stage || "Analyzing audio..."}
                    </div>
                    <div className="progress-track progress-track--lg">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.round(activeTrack.progress * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="mono text-muted">
                      {Math.round(activeTrack.progress * 100)}%
                    </span>
                  </div>
                )}
              </div>

              <TransportControls
                isPlaying={isPlaying}
                currentTime={currentTime}
                duration={activeDuration}
                grid={activeGrid}
                metronomeEnabled={metronomeEnabled}
                clickVolume={clickVolume}
                musicVolume={musicVolume}
                zoomSeconds={zoomSeconds}
                loopEnabled={loopRange !== null}
                showActivations={showActivations}
                showRawBeats={showRawBeats}
                dragGridMode={dragGridMode}
                disabled={activeTrack.status !== "ready"}
                onTogglePlay={() => void handleTogglePlay()}
                onJumpBeat={handleJumpBeat}
                onJumpBar={handleJumpBar}
                onJumpFirstDownbeat={handleJumpFirstDownbeat}
                onToggleLoop={handleToggleLoop}
                onToggleMetronome={handleToggleMetronome}
                onClickVolumeChange={handleClickVolume}
                onMusicVolumeChange={handleMusicVolume}
                onZoomChange={setZoomSeconds}
                onToggleActivations={() => setShowActivations((v) => !v)}
                onToggleRawBeats={() => setShowRawBeats((v) => !v)}
                onToggleDragGridMode={() => setDragGridMode((v) => !v)}
              />

              <GridEditorPanel
                grid={activeGrid}
                duration={activeDuration}
                currentTime={currentTime}
                settings={settings}
                analysisSeconds={activeTrack.analysis?.analysis_seconds}
                canUndo={activeTrack.historyIndex > 0}
                canRedo={
                  activeTrack.historyIndex < activeTrack.history.length - 1
                }
                dirty={activeTrack.dirty}
                analyzing={activeTrack.status === "analyzing"}
                onBpmChange={handleBpmChange}
                onScaleTempo={handleScaleTempo}
                onNudgePhase={handleNudgePhase}
                onSetDownbeat={handleSetDownbeat}
                onWarpNearestDownbeat={handleWarpNearestDownbeat}
                onCycleBarPhase={handleCycleBarPhase}
                onModeChange={handleModeChange}
                onUnitChange={handleUnitChange}
                onSettingsChange={setSettings}
                onReanalyze={() =>
                  void analyzeSingleTrack(activeTrack.id, settings)
                }
                onUndo={handleUndo}
                onRedo={handleRedo}
                onReset={handleResetGrid}
              />
            </>
          )}
        </main>
      </div>

      <ExportModal
        open={exportOpen}
        activeTrack={activeTrack}
        readyTracks={readyTracks}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
};
