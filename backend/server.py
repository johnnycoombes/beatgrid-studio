"""Local FastAPI sidecar server for Beatgrid Studio.

Exposes audio decoding, BLSTM+HMM beat/downbeat detection, RGB waveform extraction,
batch analysis queue, sample-lattice grid recalculation, audio range streaming,
and multi-format export (JSON, CSV, Rekordbox XML, Rekordbox ANLZ .DAT/.EXT).
"""

from __future__ import annotations

import argparse
import base64
import mimetypes
import os
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Literal

import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from beatgrid_engine.exporters import (
    export_csv,
    export_json,
    export_rekordbox_anlz,
    export_rekordbox_xml,
)
from beatgrid_engine.paths import find_ffmpeg, resolve_models_dir

AUDIO_EXTENSIONS = {
    ".mp3",
    ".wav",
    ".flac",
    ".m4a",
    ".aac",
    ".ogg",
    ".aif",
    ".aiff",
    ".opus",
    ".wma",
}

app = FastAPI(title="Beatgrid Studio Engine", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Single-worker or 2-worker executor so CPU-bound BLSTM inference stays predictable
_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="beatgrid-worker")
_LOCK = threading.Lock()
_JOBS: dict[str, dict[str, Any]] = {}
_BATCHES: dict[str, dict[str, Any]] = {}


class AnalyzeRequest(BaseModel):
    file_path: str
    model: Literal["model7", "model8"] = "model8"
    chunk_seconds: float = Field(default=60.0, ge=0.0, le=600.0)
    min_bpm: float = Field(default=70.0, ge=30.0, le=200.0)
    max_bpm: float = Field(default=180.0, ge=60.0, le=300.0)
    beats_per_bar: int = Field(default=4, ge=1, le=12)
    unit: Literal[44100, 11025] = 44100


class BatchAnalyzeRequest(BaseModel):
    file_paths: list[str]
    model: Literal["model7", "model8"] = "model8"
    chunk_seconds: float = Field(default=60.0, ge=0.0, le=600.0)
    min_bpm: float = Field(default=70.0, ge=30.0, le=200.0)
    max_bpm: float = Field(default=180.0, ge=60.0, le=300.0)
    beats_per_bar: int = Field(default=4, ge=1, le=12)
    unit: Literal[44100, 11025] = 44100


class RecalculateGridRequest(BaseModel):
    mode: Literal["warp", "constant"] = "warp"
    duration: float = Field(gt=0.0)
    bpm: float = Field(ge=20.0, le=300.0)
    phase: float = 0.0
    beats_per_bar: int = Field(default=4, ge=1, le=12)
    downbeat_offset: int = 0
    unit: Literal[44100, 11025] = 44100
    downbeat_times: list[float] | None = None
    detected_beats: list[list[float]] | None = None


class ScanFolderRequest(BaseModel):
    folder_path: str
    recursive: bool = True


class ExportRequest(BaseModel):
    format: Literal["json", "csv", "rekordbox_xml", "anlz"]
    tracks: list[dict[str, Any]]
    output_path: str | None = None
    output_dir: str | None = None


def _run_track_analysis(
    req: AnalyzeRequest,
    progress_cb=None,
) -> dict[str, Any]:
    """Execute full audio decode -> BLSTM -> HMM -> per-bar downbeat warp grid -> RGB waveform."""
    from beatgrid_engine.detect import build_bar_warp_grid, constant_grid, detect
    from beatgrid_engine.features import SAMPLE_RATE, load_audio, probe_metadata
    from beatgrid_engine.waveform import compute_waveform

    path = Path(req.file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Audio file not found: {path}")

    t0 = time.perf_counter()
    if progress_cb:
        progress_cb(0.05, f"Decoding {path.name}")

    metadata = probe_metadata(path)
    signal = load_audio(path, sample_rate=SAMPLE_RATE)
    if len(signal) == 0:
        raise RuntimeError(f"Decoded audio is empty: {path.name}")

    duration = len(signal) / float(SAMPLE_RATE)
    metadata["duration"] = duration

    beats, act = detect(
        signal,
        model=req.model,
        chunk_seconds=req.chunk_seconds,
        min_bpm=req.min_bpm,
        max_bpm=req.max_bpm,
        beats_per_bar=req.beats_per_bar,
        progress_cb=progress_cb,
    )

    warp_grid = build_bar_warp_grid(
        beats,
        duration=duration,
        beats_per_bar=req.beats_per_bar,
        unit=req.unit,
    )
    const_grid = constant_grid(
        beats,
        duration=duration,
        beats_per_bar=req.beats_per_bar,
        unit=req.unit,
    )

    if progress_cb:
        progress_cb(0.97, "Rendering 3-band RGB waveform peaks")

    waveform = compute_waveform(signal, sample_rate=SAMPLE_RATE, activations=act)
    elapsed = round(time.perf_counter() - t0, 3)

    detected_list = [[round(float(t), 4), int(b)] for t, b in beats] if len(beats) else []

    return {
        "file_path": str(path),
        "filename": path.name,
        "metadata": metadata,
        "model": req.model,
        "duration": duration,
        "analysis_seconds": elapsed,
        "detected_beats": detected_list,
        "grid": warp_grid,
        "warp_grid": warp_grid,
        "constant_grid": const_grid,
        "waveform": waveform,
        "settings": {
            "model": req.model,
            "chunk_seconds": req.chunk_seconds,
            "min_bpm": req.min_bpm,
            "max_bpm": req.max_bpm,
            "beats_per_bar": req.beats_per_bar,
            "unit": req.unit,
        },
    }


def _update_job(job_id: str, **updates: Any) -> None:
    with _LOCK:
        if job_id in _JOBS:
            _JOBS[job_id].update(updates)


def _job_worker(job_id: str, req: AnalyzeRequest) -> None:
    _update_job(job_id, status="running", progress=0.02, stage="Starting analysis")

    def on_progress(frac: float, stage: str) -> None:
        _update_job(job_id, progress=round(float(frac), 3), stage=stage)

    try:
        result = _run_track_analysis(req, progress_cb=on_progress)
        _update_job(
            job_id,
            status="completed",
            progress=1.0,
            stage="Complete",
            result=result,
        )
    except Exception as exc:
        _update_job(
            job_id,
            status="failed",
            stage="Error",
            error=str(exc),
        )


def _batch_worker(batch_id: str, req: BatchAnalyzeRequest) -> None:
    with _LOCK:
        batch = _BATCHES[batch_id]
        batch["status"] = "running"

    for idx, file_path in enumerate(req.file_paths):
        with _LOCK:
            if _BATCHES[batch_id]["cancelled"]:
                for rem in _BATCHES[batch_id]["items"][idx:]:
                    if rem["status"] == "queued":
                        rem["status"] = "cancelled"
                break
            _BATCHES[batch_id]["items"][idx]["status"] = "running"
            _BATCHES[batch_id]["items"][idx]["stage"] = "Starting"

        item_req = AnalyzeRequest(
            file_path=file_path,
            model=req.model,
            chunk_seconds=req.chunk_seconds,
            min_bpm=req.min_bpm,
            max_bpm=req.max_bpm,
            beats_per_bar=req.beats_per_bar,
            unit=req.unit,
        )

        def on_progress(frac: float, stage: str, item_idx: int = idx) -> None:
            with _LOCK:
                item = _BATCHES[batch_id]["items"][item_idx]
                item["progress"] = round(float(frac), 3)
                item["stage"] = stage

        try:
            res = _run_track_analysis(item_req, progress_cb=on_progress)
            with _LOCK:
                item = _BATCHES[batch_id]["items"][idx]
                item["status"] = "completed"
                item["progress"] = 1.0
                item["stage"] = "Complete"
                item["result"] = res
                _BATCHES[batch_id]["completed"] += 1
        except Exception as exc:
            with _LOCK:
                item = _BATCHES[batch_id]["items"][idx]
                item["status"] = "failed"
                item["stage"] = "Error"
                item["error"] = str(exc)
                _BATCHES[batch_id]["failed"] += 1

    with _LOCK:
        b = _BATCHES[batch_id]
        b["status"] = "cancelled" if b["cancelled"] else "completed"


@app.get("/api/health")
def health() -> dict[str, Any]:
    models_dir = resolve_models_dir()
    available_models = [
        m
        for m in ("model8", "model7")
        if (models_dir / f"{m}_weights.npz").is_file()
    ]
    ffmpeg_path = find_ffmpeg()
    has_numpy = False
    try:
        import numpy  # noqa: F401

        has_numpy = True
    except ImportError:
        pass
    return {
        "status": "ok",
        "version": "1.0.0",
        "python": sys.version.split()[0],
        "platform": sys.platform,
        "ffmpeg": ffmpeg_path,
        "numpy": has_numpy,
        "models_dir": str(models_dir),
        "models": available_models,
    }


@app.post("/api/analyze")
def start_analyze(req: AnalyzeRequest) -> dict[str, Any]:
    job_id = str(uuid.uuid4())
    with _LOCK:
        _JOBS[job_id] = {
            "job_id": job_id,
            "file_path": req.file_path,
            "status": "queued",
            "progress": 0.0,
            "stage": "Queued",
            "result": None,
            "error": None,
        }
    _EXECUTOR.submit(_job_worker, job_id, req)
    return {"job_id": job_id}


@app.post("/api/analyze/sync")
def analyze_sync(req: AnalyzeRequest) -> dict[str, Any]:
    try:
        return _run_track_analysis(req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return dict(job)


@app.post("/api/batch")
def start_batch(req: BatchAnalyzeRequest) -> dict[str, Any]:
    if not req.file_paths:
        raise HTTPException(status_code=400, detail="file_paths must not be empty")
    batch_id = str(uuid.uuid4())
    items = [
        {
            "file_path": fp,
            "filename": Path(fp).name,
            "status": "queued",
            "progress": 0.0,
            "stage": "Queued",
            "result": None,
            "error": None,
        }
        for fp in req.file_paths
    ]
    with _LOCK:
        _BATCHES[batch_id] = {
            "batch_id": batch_id,
            "status": "queued",
            "total": len(items),
            "completed": 0,
            "failed": 0,
            "cancelled": False,
            "items": items,
        }
    _EXECUTOR.submit(_batch_worker, batch_id, req)
    return {"batch_id": batch_id, "total": len(items)}


@app.get("/api/batch/{batch_id}")
def get_batch(batch_id: str) -> dict[str, Any]:
    with _LOCK:
        batch = _BATCHES.get(batch_id)
        if not batch:
            raise HTTPException(status_code=404, detail="Batch not found")
        return {
            **batch,
            "items": [dict(item) for item in batch["items"]],
        }


@app.post("/api/batch/{batch_id}/cancel")
def cancel_batch(batch_id: str) -> dict[str, Any]:
    with _LOCK:
        batch = _BATCHES.get(batch_id)
        if not batch:
            raise HTTPException(status_code=404, detail="Batch not found")
        batch["cancelled"] = True
    return {"batch_id": batch_id, "cancelled": True}


@app.post("/api/grid/recalculate")
def recalculate_grid(req: RecalculateGridRequest) -> dict[str, Any]:
    import numpy as np

    from beatgrid_engine.detect import (
        build_bar_warp_grid,
        build_bar_warp_grid_from_downbeats,
        build_constant_grid,
    )

    if req.mode == "warp":
        if req.downbeat_times:
            return build_bar_warp_grid_from_downbeats(
                req.downbeat_times,
                duration=req.duration,
                beats_per_bar=req.beats_per_bar,
                unit=req.unit,
                fallback_bpm=req.bpm,
            )
        if req.detected_beats:
            beats_arr = np.asarray(req.detected_beats, dtype=np.float64)
            return build_bar_warp_grid(
                beats_arr,
                duration=req.duration,
                beats_per_bar=req.beats_per_bar,
                unit=req.unit,
            )

    return build_constant_grid(
        duration=req.duration,
        bpm=req.bpm,
        phase=req.phase,
        beats_per_bar=req.beats_per_bar,
        downbeat_offset=req.downbeat_offset,
        unit=req.unit,
    )


@app.post("/api/scan-folder")
def scan_folder(req: ScanFolderRequest) -> dict[str, Any]:
    folder = Path(req.folder_path)
    if not folder.is_dir():
        raise HTTPException(status_code=404, detail=f"Folder not found: {folder}")
    iterator = folder.rglob("*") if req.recursive else folder.glob("*")
    files = sorted(
        str(p)
        for p in iterator
        if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS
    )
    return {"folder_path": str(folder), "files": files, "count": len(files)}


@app.get("/api/audio")
def stream_audio(path: str = Query(..., description="Absolute path to audio file")):
    p = Path(path)
    if not p.is_file():
        raise HTTPException(status_code=404, detail=f"Audio file not found: {p}")
    mime, _ = mimetypes.guess_type(str(p))
    return FileResponse(
        path=str(p),
        media_type=mime or "application/octet-stream",
        filename=p.name,
    )


@app.post("/api/export")
def export_tracks(req: ExportRequest) -> JSONResponse:
    if not req.tracks:
        raise HTTPException(status_code=400, detail="No tracks provided for export")

    written_files: list[str] = []

    if req.format == "rekordbox_xml":
        xml_text = export_rekordbox_xml(req.tracks)
        if req.output_path:
            out = Path(req.output_path)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(xml_text, encoding="utf-8")
            written_files.append(str(out))
        elif req.output_dir:
            out = Path(req.output_dir) / "rekordbox_beatgrids.xml"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(xml_text, encoding="utf-8")
            written_files.append(str(out))
        return JSONResponse(
            {
                "format": req.format,
                "written_files": written_files,
                "content": None if written_files else xml_text,
                "filename": "rekordbox_beatgrids.xml",
            }
        )

    if req.format in ("json", "csv"):
        ext = req.format
        if len(req.tracks) == 1:
            t = req.tracks[0]
            content = export_json(t) if ext == "json" else export_csv(t)
            stem = Path(str(t.get("filename") or "track")).stem
            default_name = f"{stem}.beatgrid.{ext}"
            if req.output_path:
                out = Path(req.output_path)
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(content, encoding="utf-8")
                written_files.append(str(out))
            elif req.output_dir:
                out = Path(req.output_dir) / default_name
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(content, encoding="utf-8")
                written_files.append(str(out))
            return JSONResponse(
                {
                    "format": req.format,
                    "written_files": written_files,
                    "content": None if written_files else content,
                    "filename": default_name,
                }
            )

        # Batch JSON / CSV into output_dir
        if not req.output_dir:
            raise HTTPException(
                status_code=400,
                detail="output_dir is required for batch JSON/CSV export",
            )
        out_dir = Path(req.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        for idx, t in enumerate(req.tracks, start=1):
            content = export_json(t) if ext == "json" else export_csv(t)
            stem = Path(str(t.get("filename") or f"track_{idx}")).stem
            out = out_dir / f"{stem}.beatgrid.{ext}"
            out.write_text(content, encoding="utf-8")
            written_files.append(str(out))
        return JSONResponse({"format": req.format, "written_files": written_files})

    if req.format == "anlz":
        if len(req.tracks) == 1 and not req.output_dir and not req.output_path:
            dat_bytes, ext_bytes = export_rekordbox_anlz(req.tracks[0])
            return JSONResponse(
                {
                    "format": "anlz",
                    "written_files": [],
                    "files": [
                        {
                            "filename": "ANLZ0000.DAT",
                            "base64": base64.b64encode(dat_bytes).decode("ascii"),
                        },
                        {
                            "filename": "ANLZ0000.EXT",
                            "base64": base64.b64encode(ext_bytes).decode("ascii"),
                        },
                    ],
                }
            )

        base_dir = Path(req.output_dir or Path(req.output_path or ".").parent)
        base_dir.mkdir(parents=True, exist_ok=True)
        for idx, t in enumerate(req.tracks, start=1):
            dat_bytes, ext_bytes = export_rekordbox_anlz(t)
            if len(req.tracks) == 1:
                target_dir = base_dir
            else:
                stem = Path(str(t.get("filename") or f"track_{idx}")).stem
                target_dir = base_dir / stem
                target_dir.mkdir(parents=True, exist_ok=True)
            dat_path = target_dir / "ANLZ0000.DAT"
            ext_path = target_dir / "ANLZ0000.EXT"
            dat_path.write_bytes(dat_bytes)
            ext_path.write_bytes(ext_bytes)
            written_files.extend([str(dat_path), str(ext_path)])

        return JSONResponse({"format": "anlz", "written_files": written_files})

    raise HTTPException(status_code=400, detail=f"Unsupported export format: {req.format}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Beatgrid Studio local engine server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("BEATGRID_PORT", "18421")))
    args = parser.parse_args()

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level="info",
    )


if __name__ == "__main__":
    main()
