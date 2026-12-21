import {
  AnalysisSettings,
  BackendHealth,
  BeatGrid,
  ExportFormat,
  TrackAnalysis,
} from "../types";

export interface JobStatus {
  job_id: string;
  file_path: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  stage: string;
  result: TrackAnalysis | null;
  error: string | null;
}

export interface BatchItemStatus {
  file_path: string;
  filename: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;
  stage: string;
  result: TrackAnalysis | null;
  error: string | null;
}

export interface BatchStatus {
  batch_id: string;
  status: "queued" | "running" | "completed" | "cancelled";
  total: number;
  completed: number;
  failed: number;
  cancelled: boolean;
  items: BatchItemStatus[];
}

export interface ExportResult {
  format: ExportFormat;
  written_files: string[];
  content?: string | null;
  filename?: string;
  files?: { filename: string; base64: string }[];
}

export class EngineClient {
  private baseUrl: string;

  constructor(baseUrl = "http://127.0.0.1:18421") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  public setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/+$/, "");
  }

  public getAudioStreamUrl(filePath: string): string {
    return `${this.baseUrl}/api/audio?path=${encodeURIComponent(filePath)}`;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body?.detail) detail = String(body.detail);
      } catch {
        // Ignore parse error
      }
      throw new Error(detail);
    }
    return res.json() as Promise<T>;
  }

  public health(): Promise<BackendHealth> {
    return this.request<BackendHealth>("/api/health");
  }

  public startAnalyze(
    filePath: string,
    settings: AnalysisSettings,
  ): Promise<{ job_id: string }> {
    return this.request<{ job_id: string }>("/api/analyze", {
      method: "POST",
      body: JSON.stringify({ file_path: filePath, ...settings }),
    });
  }

  public getJob(jobId: string): Promise<JobStatus> {
    return this.request<JobStatus>(`/api/jobs/${encodeURIComponent(jobId)}`);
  }

  public startBatch(
    filePaths: string[],
    settings: AnalysisSettings,
  ): Promise<{ batch_id: string; total: number }> {
    return this.request<{ batch_id: string; total: number }>("/api/batch", {
      method: "POST",
      body: JSON.stringify({ file_paths: filePaths, ...settings }),
    });
  }

  public getBatch(batchId: string): Promise<BatchStatus> {
    return this.request<BatchStatus>(
      `/api/batch/${encodeURIComponent(batchId)}`,
    );
  }

  public cancelBatch(
    batchId: string,
  ): Promise<{ batch_id: string; cancelled: boolean }> {
    return this.request<{ batch_id: string; cancelled: boolean }>(
      `/api/batch/${encodeURIComponent(batchId)}/cancel`,
      { method: "POST" },
    );
  }

  public scanFolder(
    folderPath: string,
    recursive = true,
  ): Promise<{ folder_path: string; files: string[]; count: number }> {
    return this.request<{
      folder_path: string;
      files: string[];
      count: number;
    }>("/api/scan-folder", {
      method: "POST",
      body: JSON.stringify({ folder_path: folderPath, recursive }),
    });
  }

  public recalculateGrid(params: {
    mode: "warp" | "constant";
    duration: number;
    bpm: number;
    phase: number;
    beats_per_bar: number;
    downbeat_offset: number;
    unit: 44100 | 11025;
    downbeat_times?: number[];
    detected_beats?: [number, number][];
  }): Promise<BeatGrid> {
    return this.request<BeatGrid>("/api/grid/recalculate", {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  public exportTracks(params: {
    format: ExportFormat;
    tracks: Record<string, unknown>[];
    output_path?: string | null;
    output_dir?: string | null;
  }): Promise<ExportResult> {
    return this.request<ExportResult>("/api/export", {
      method: "POST",
      body: JSON.stringify(params),
    });
  }
}

export const engineClient = new EngineClient();
