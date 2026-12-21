"""Audio decoding, metadata probing, and 314-dim madmom/rekordbox feature extraction."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import wave
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from .paths import (
    find_ffmpeg,
    find_ffprobe,
    resolve_models_dir,
    subprocess_kwargs as _subprocess_kwargs,
)

SAMPLE_RATE = 44100
FPS = 100
HOP = SAMPLE_RATE // FPS  # 441
FRAME_SIZES = (1024, 2048, 4096)
DIFF_FRAMES = {1024: 1, 2048: 1, 4096: 2}


def _load_wav_fallback(path: Path, target_sr: int = SAMPLE_RATE) -> np.ndarray:
    """Pure-Python PCM WAV fallback if ffmpeg is unavailable."""
    with wave.open(str(path), "rb") as wf:
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sr = wf.getframerate()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if sampwidth == 1:
        samples = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sampwidth == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        ints = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        ints = np.where(ints >= 0x800000, ints - 0x1000000, ints)
        samples = ints.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        samples = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if n_channels > 1:
        samples = samples.reshape(-1, n_channels).mean(axis=1)

    if sr != target_sr and len(samples) > 1:
        new_len = int(round(len(samples) * target_sr / sr))
        x_old = np.linspace(0.0, 1.0, len(samples), endpoint=False)
        x_new = np.linspace(0.0, 1.0, new_len, endpoint=False)
        samples = np.interp(x_new, x_old, samples).astype(np.float32)

    return samples.astype(np.float32)


def _load_av_fallback(path: Path, target_sr: int = SAMPLE_RATE) -> np.ndarray | None:
    """Optional PyAV fallback if ffmpeg binary is unavailable."""
    try:
        import av  # type: ignore[import-not-found]
    except ImportError:
        return None

    chunks: list[np.ndarray] = []
    with av.open(str(path)) as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise RuntimeError(f"No audio stream found in '{path.name}'")
        resampler = av.AudioResampler(format="flt", layout="mono", rate=target_sr)
        for frame in container.decode(stream):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray()
                chunks.append(arr.reshape(-1).astype(np.float32))
        for out_frame in resampler.resample(None):
            arr = out_frame.to_ndarray()
            chunks.append(arr.reshape(-1).astype(np.float32))

    if not chunks:
        return np.empty(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32)


def load_audio(path: str | Path, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Decode any audio file ffmpeg understands to mono float32 at 44.1 kHz."""
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"Audio file not found: {p}")

    ffmpeg = find_ffmpeg()
    if ffmpeg:
        cmd = [
            ffmpeg,
            "-v",
            "error",
            "-i",
            str(p),
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "f32le",
            "-",
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            **_subprocess_kwargs(),
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"ffmpeg failed to decode '{p.name}': {err}")
        return np.frombuffer(proc.stdout, dtype="<f4").astype(np.float32).copy()

    av_signal = _load_av_fallback(p, sample_rate)
    if av_signal is not None:
        return av_signal

    if p.suffix.lower() == ".wav":
        return _load_wav_fallback(p, sample_rate)

    raise RuntimeError(
        "ffmpeg was not found on PATH. Install ffmpeg (e.g. `winget install Gyan.FFmpeg` "
        "on Windows) or place ffmpeg.exe in the backend/bin folder to decode non-WAV audio."
    )


def probe_metadata(path: str | Path) -> dict[str, Any]:
    """Read track tags and audio stream metadata via ffprobe (best effort)."""
    p = Path(path)
    info: dict[str, Any] = {
        "filename": p.name,
        "title": p.stem,
        "artist": "",
        "album": "",
        "sample_rate": SAMPLE_RATE,
        "channels": 2,
        "bitrate": None,
        "duration": None,
        "size_bytes": p.stat().st_size if p.is_file() else 0,
        "format": p.suffix.lstrip(".").upper() or "AUDIO",
    }

    ffprobe = find_ffprobe()
    if ffprobe and p.is_file():
        cmd = [
            ffprobe,
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(p),
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                timeout=10,
                **_subprocess_kwargs(),
            )
            if proc.returncode == 0:
                data = json.loads(proc.stdout.decode("utf-8", errors="replace"))
                fmt = data.get("format", {})
                tags = {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}
                if tags.get("title"):
                    info["title"] = str(tags["title"])
                if tags.get("artist"):
                    info["artist"] = str(tags["artist"])
                if tags.get("album"):
                    info["album"] = str(tags["album"])
                if fmt.get("duration"):
                    info["duration"] = float(fmt["duration"])
                if fmt.get("bit_rate"):
                    info["bitrate"] = int(float(fmt["bit_rate"]) // 1000)
                for stream in data.get("streams", []):
                    if stream.get("codec_type") == "audio":
                        if stream.get("sample_rate"):
                            info["sample_rate"] = int(stream["sample_rate"])
                        if stream.get("channels"):
                            info["channels"] = int(stream["channels"])
                        break
        except Exception:
            pass
    elif p.suffix.lower() == ".wav" and p.is_file():
        try:
            with wave.open(str(p), "rb") as wf:
                info["sample_rate"] = wf.getframerate()
                info["channels"] = wf.getnchannels()
                info["duration"] = wf.getnframes() / float(wf.getframerate())
        except Exception:
            pass

    return info


def stft_magnitude(signal: np.ndarray, frame_size: int) -> np.ndarray:
    """STFT magnitude matching madmom/rekordbox framing (Nyquist dropped)."""
    half = frame_size // 2
    centred = np.zeros(len(signal) + 2 * half, dtype=np.float32)
    centred[half : half + len(signal)] = signal
    count = int(np.ceil((len(centred) - frame_size) / HOP)) + 1
    padded = np.zeros((count - 1) * HOP + frame_size, dtype=np.float32)
    padded[: len(centred)] = centred
    frames = np.lib.stride_tricks.as_strided(
        padded,
        shape=(count, frame_size),
        strides=(HOP * padded.itemsize, padded.itemsize),
        writeable=False,
    )
    window = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(frame_size) / frame_size)
    spectrum = np.fft.rfft(frames * window, axis=1)
    return np.abs(spectrum[:, : frame_size // 2]).astype(np.float32)


def spec_diff(spec: np.ndarray, diff_frames: int) -> np.ndarray:
    """Log spectrogram stacked with its positive temporal first difference."""
    diff = np.zeros_like(spec)
    diff[diff_frames:] = spec[diff_frames:] - spec[:-diff_frames]
    np.maximum(diff, 0, out=diff)
    return np.hstack((spec, diff))


def features(signal: np.ndarray, filterbanks: dict[str, np.ndarray]) -> np.ndarray:
    """Return the (num_frames, 314) input of the beat/downbeat network."""
    parts = []
    for frame_size in FRAME_SIZES:
        magnitude = stft_magnitude(signal, frame_size)
        filtered = magnitude @ filterbanks[f"fb{frame_size}"]
        log_spec = np.log10(filtered + 1.0).astype(np.float32)
        parts.append(spec_diff(log_spec, DIFF_FRAMES[frame_size]))
    return np.hstack(parts)


@lru_cache(maxsize=2)
def _load_filterbanks_cached(path_str: str) -> dict[str, np.ndarray]:
    data = np.load(path_str)
    return {key: data[key] for key in data.files}


def load_filterbanks(path: str | Path | None = None) -> dict[str, np.ndarray]:
    if path is None:
        path = resolve_models_dir() / "filterbanks.npz"
    return _load_filterbanks_cached(str(Path(path).resolve()))
