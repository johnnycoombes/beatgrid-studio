"""End-to-end beat/downbeat detection and bar-warped / constant beatgrid construction.

Preserves the exact rekordbox 7 / madmom BLSTM + DBN/HMM pipeline from
rekordbox-beatgrid-reconstruction, ensuring grid/warp markers always fall on
a downbeat (bar = 1) and are measured every bar.
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np

from . import hmm, writer
from .features import HOP, SAMPLE_RATE, features, load_filterbanks
from .network import activations

FOCUS_OFFSET = 0.05110  # half of the 4096-sample STFT window + filter delay
GRID_UNIT = SAMPLE_RATE

ProgressCallback = Callable[[float, str], None]


def detect_activations(
    signal: np.ndarray,
    model: str = "model8",
    chunk_seconds: float = 60.0,
    overlap_seconds: float = 30.0,
    progress_cb: ProgressCallback | None = None,
) -> np.ndarray:
    """Run the BLSTM network, optionally in rekordbox's overlapping chunks."""
    filterbanks = load_filterbanks()
    rate = SAMPLE_RATE
    total_frames = int(np.ceil(len(signal) / HOP)) + 1

    if chunk_seconds <= 0 or len(signal) <= chunk_seconds * rate:
        if progress_cb:
            progress_cb(0.2, "Extracting 314-dim spectral features")
        feats = features(signal, filterbanks)
        if progress_cb:
            progress_cb(0.45, f"Running BLSTM network ({model})")
        probs = activations(feats, model)
        if progress_cb:
            progress_cb(0.8, "Network inference complete")
        return probs[:, 1:3]

    chunk = int(chunk_seconds * rate)
    step = int((chunk_seconds - overlap_seconds) * rate)
    accum = np.zeros((total_frames, 2), dtype=np.float64)
    weight = np.zeros(total_frames, dtype=np.float64)

    ranges: list[tuple[int, int]] = []
    start = 0
    while start < len(signal):
        stop = min(len(signal), start + chunk)
        if stop - start < chunk and start > 0:
            start = max(0, stop - chunk)
        ranges.append((start, stop))
        if stop >= len(signal):
            break
        start += step

    total_chunks = max(len(ranges), 1)
    for idx, (c_start, c_stop) in enumerate(ranges):
        if progress_cb:
            frac = 0.15 + 0.65 * (idx / total_chunks)
            progress_cb(frac, f"Analyzing chunk {idx + 1}/{total_chunks} ({model})")
        piece = signal[c_start:c_stop]
        act = activations(features(piece, filterbanks), model)[:, 1:3]
        frame = int(round(c_start / HOP))
        end = min(total_frames, frame + len(act))
        accum[frame:end] += act[: end - frame]
        weight[frame:end] += 1.0

    weight[weight == 0] = 1.0
    if progress_cb:
        progress_cb(0.82, "Blending overlapping chunks")
    return (accum / weight[:, None]).astype(np.float32)


def detect(
    signal: np.ndarray,
    model: str = "model8",
    chunk_seconds: float = 60.0,
    min_bpm: float = hmm.MIN_BPM,
    max_bpm: float = hmm.MAX_BPM,
    beats_per_bar: int = hmm.BEATS_PER_BAR,
    progress_cb: ProgressCallback | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Run full BLSTM + DBN/HMM pipeline.

    Returns (beats_array[N, 2], activations[frames, 2]).
    """
    act = detect_activations(
        signal,
        model=model,
        chunk_seconds=chunk_seconds,
        progress_cb=progress_cb,
    )
    if progress_cb:
        progress_cb(0.86, "Decoding beat & downbeat HMM (Viterbi)")
    beats = hmm.downbeat_tracking(
        act,
        beats_per_bar=beats_per_bar,
        min_bpm=min_bpm,
        max_bpm=max_bpm,
    )
    if progress_cb:
        progress_cb(0.95, "Building per-bar downbeat warp grid")
    return beats, act


def _fit_tempo(times: np.ndarray) -> tuple[float, float]:
    """Robust linear fit of beat index -> time (seconds)."""
    if len(times) < 2:
        return 0.5, float(times[0]) if len(times) else 0.0
    index = np.arange(len(times), dtype=float)
    keep = np.ones(len(times), dtype=bool)
    for _ in range(5):
        if keep.sum() < 2:
            break
        slope, intercept = np.polyfit(index[keep], times[keep], 1)
        residual = times - (intercept + slope * index)
        updated = np.abs(residual - np.median(residual[keep])) < 0.05
        if updated.sum() == keep.sum() or updated.sum() < 2:
            break
        keep = updated
    slope, intercept = np.polyfit(index[keep], times[keep], 1)
    return float(slope), float(intercept)


def _infer_downbeat_offset(
    beats: np.ndarray,
    phase: float,
    period: float,
    beats_per_bar: int = 4,
) -> int:
    """Infer bar index (0..beats_per_bar-1) of grid beat 0 from HMM downbeats."""
    if len(beats) == 0 or period <= 0:
        return 0
    downbeats = beats[beats[:, 1] == 1, 0]
    if len(downbeats) == 0:
        return 0
    grid_indices = np.round((downbeats - phase) / period).astype(int)
    votes = np.bincount((-grid_indices) % beats_per_bar, minlength=beats_per_bar)
    return int(np.argmax(votes))


def build_bar_warp_grid_from_downbeats(
    downbeat_times: list[float] | np.ndarray,
    duration: float,
    beats_per_bar: int = 4,
    unit: int = GRID_UNIT,
    fallback_bpm: float = 120.0,
) -> dict[str, Any]:
    """Construct a warped beatgrid with a Warp Marker on EVERY downbeat, measured every bar.

    Invariants guaranteed:
    - Every warp marker falls strictly on a downbeat (`bar == 1`).
    - Each bar's BPM is measured directly from consecutive downbeats:
        bar_bpm = 60.0 * beats_per_bar / (downbeat[k+1] - downbeat[k])
    - Beats 2..beats_per_bar inside bar k are warped evenly across [downbeat[k], downbeat[k+1]]
      and quantized onto rekordbox's integer sample lattice (`us = pos * 1_000_000 // unit`).
    """
    bpb = max(1, int(beats_per_bar))
    unit_int = int(unit)
    clean_downbeats = sorted(
        float(t) for t in downbeat_times if np.isfinite(t) and 0.0 <= float(t) <= max(duration, 0.0) + 0.05
    )

    # Deduplicate markers closer than 150 ms
    deduped: list[float] = []
    for t in clean_downbeats:
        if not deduped or (t - deduped[-1]) >= 0.15:
            deduped.append(t)

    if len(deduped) == 0:
        bar_dur = (60.0 / max(20.0, float(fallback_bpm))) * bpb
        t = 0.0
        while t <= duration + 0.03:
            deduped.append(t)
            t += bar_dur

    # Compute typical bar duration for extrapolating the tail (or if only 1 downbeat exists)
    if len(deduped) >= 2:
        bar_spans = np.diff(np.asarray(deduped, dtype=np.float64))
        median_bar_dur = float(np.median(bar_spans))
    else:
        median_bar_dur = (60.0 / max(20.0, float(fallback_bpm))) * bpb
    median_bar_dur = max(0.25, median_bar_dur)

    # Back-fill leading downbeats if the first detected downbeat is >= 1 full bar into the track
    first_span = (deduped[1] - deduped[0]) if len(deduped) >= 2 else median_bar_dur
    first_span = max(0.25, min(first_span, median_bar_dur * 1.5))
    while deduped[0] - first_span >= 0.0:
        deduped.insert(0, deduped[0] - first_span)

    # Forward-fill trailing downbeats to cover the rest of the audio duration
    last_span = (deduped[-1] - deduped[-2]) if len(deduped) >= 2 else median_bar_dur
    last_span = max(0.25, min(last_span, median_bar_dur * 1.5))
    while deduped[-1] + last_span <= duration + 0.03:
        deduped.append(deduped[-1] + last_span)

    beat_entries: list[dict[str, Any]] = []
    warp_markers: list[dict[str, Any]] = []
    bar_bpms: list[float] = []

    num_bars = len(deduped)
    beat_idx = 0

    for bar_idx in range(num_bars):
        bar_start = deduped[bar_idx]
        has_next = bar_idx + 1 < num_bars
        if has_next:
            bar_dur = max(0.1, deduped[bar_idx + 1] - bar_start)
        elif bar_idx > 0:
            bar_dur = max(0.1, bar_start - deduped[bar_idx - 1])
        else:
            bar_dur = median_bar_dur

        bar_bpm = float(np.clip(60.0 * bpb / bar_dur, 20.0, 300.0))
        bpm_x100 = int(round(bar_bpm * 100))
        if has_next or num_bars == 1:
            bar_bpms.append(bar_bpm)

        # Quantize the bar downbeat on the sample lattice
        down_pos = int(np.floor(bar_start * unit_int + 0.5))
        down_us = int(writer.encode_timestamps(np.array([down_pos]), unit_int)[0])
        down_time = float(down_us / 1e6)

        warp_markers.append(
            {
                "bar_number": bar_idx + 1,
                "beat_index": beat_idx,
                "time": down_time,
                "us": down_us,
                "bpm": round(bar_bpm, 4),
                "bpm_x100": bpm_x100,
                "bar": 1,
            }
        )

        # Emit beat 1 (downbeat warp marker) and beats 2..bpb warped across this bar
        beat_step = bar_dur / bpb
        for sub in range(bpb):
            t_beat = bar_start + sub * beat_step
            if sub > 0 and t_beat > duration + 0.03:
                break
            pos = int(np.floor(t_beat * unit_int + 0.5))
            us = int(writer.encode_timestamps(np.array([pos]), unit_int)[0])
            beat_entries.append(
                {
                    "index": beat_idx,
                    "bar": sub + 1,
                    "bar_number": bar_idx + 1,
                    "bpm": bpm_x100,
                    "us": us,
                    "time": float(us / 1e6),
                    "is_warp_marker": sub == 0,
                }
            )
            beat_idx += 1

    avg_bpm = float(np.median(bar_bpms)) if bar_bpms else float(fallback_bpm)
    first_time = beat_entries[0]["time"] if beat_entries else 0.0

    return {
        "mode": "warp",
        "bpm": round(avg_bpm, 4),
        "bpm_x100": int(round(avg_bpm * 100)),
        "phase": first_time,
        "beats_per_bar": bpb,
        "downbeat_offset": 0,
        "unit": unit_int,
        "count": len(beat_entries),
        "first": first_time,
        "warp_markers": warp_markers,
        "beats": beat_entries,
    }


def build_bar_warp_grid(
    beats: np.ndarray,
    duration: float,
    beats_per_bar: int = 4,
    unit: int = GRID_UNIT,
) -> dict[str, Any]:
    """Extract HMM downbeats (bar == 1) and build a bar-by-bar warped beatgrid."""
    if len(beats) == 0:
        return build_bar_warp_grid_from_downbeats(
            [], duration=duration, beats_per_bar=beats_per_bar, unit=unit
        )

    times = beats[:, 0].astype(np.float64) + FOCUS_OFFSET
    bars = beats[:, 1].astype(np.int64)
    period_fit, _ = _fit_tempo(times)
    est_bpm = float(np.clip(60.0 / max(period_fit, 1e-3), 20.0, 300.0))

    downbeat_times = times[bars == 1]
    if len(downbeat_times) == 0:
        # Fallback if HMM produced no bar=1 labels: take every beats_per_bar-th beat
        downbeat_times = times[:: max(1, int(beats_per_bar))]

    return build_bar_warp_grid_from_downbeats(
        downbeat_times.tolist(),
        duration=duration,
        beats_per_bar=beats_per_bar,
        unit=unit,
        fallback_bpm=est_bpm,
    )


def build_constant_grid(
    duration: float,
    bpm: float,
    phase: float,
    beats_per_bar: int = 4,
    downbeat_offset: int = 0,
    unit: int = GRID_UNIT,
    exact_period: float | None = None,
) -> dict[str, Any]:
    """Generate a constant-BPM beatgrid whose warp markers fall on every downbeat (bar == 1)."""
    bpm = max(20.0, min(300.0, float(bpm)))
    period = float(exact_period) if exact_period and exact_period > 0 else (60.0 / bpm)
    bpb = max(1, int(beats_per_bar))
    offset = int(downbeat_offset) % bpb

    phase = float(phase % period)
    if phase < 0:
        phase += period

    # Shift start forward to the first downbeat so beat 0 is ALWAYS a downbeat (bar == 1)
    beats_to_first_downbeat = (-offset) % bpb
    downbeat_phase = phase + beats_to_first_downbeat * period
    bar_period = period * bpb
    downbeat_phase = float(downbeat_phase % bar_period)

    count = max(1, int(np.floor((max(duration, 0.0) + 0.03 - downbeat_phase) / period)) + 1)

    pos = writer.lattice_positions(downbeat_phase * unit, period * unit, count, unit)
    us = writer.encode_timestamps(pos, unit)
    bpm_x100 = int(round(bpm * 100))

    beat_entries: list[dict[str, Any]] = []
    warp_markers: list[dict[str, Any]] = []

    for i, u in enumerate(us):
        beat_in_bar = (i % bpb) + 1
        bar_num = (i // bpb) + 1
        t_sec = float(u / 1e6)
        is_down = beat_in_bar == 1
        beat_entries.append(
            {
                "index": i,
                "bar": beat_in_bar,
                "bar_number": bar_num,
                "bpm": bpm_x100,
                "us": int(u),
                "time": t_sec,
                "is_warp_marker": is_down,
            }
        )
        if is_down:
            warp_markers.append(
                {
                    "bar_number": bar_num,
                    "beat_index": i,
                    "time": t_sec,
                    "us": int(u),
                    "bpm": round(bpm, 4),
                    "bpm_x100": bpm_x100,
                    "bar": 1,
                }
            )

    return {
        "mode": "constant",
        "bpm": round(bpm, 4),
        "bpm_x100": bpm_x100,
        "phase": float(us[0] / 1e6) if len(us) else downbeat_phase,
        "beats_per_bar": bpb,
        "downbeat_offset": 0,
        "unit": int(unit),
        "count": int(len(us)),
        "first": float(us[0] / 1e6) if len(us) else downbeat_phase,
        "warp_markers": warp_markers,
        "beats": beat_entries,
    }


def constant_grid(
    beats: np.ndarray,
    duration: float,
    bpm: float | None = None,
    phase: float | None = None,
    beats_per_bar: int = 4,
    unit: int = GRID_UNIT,
) -> dict[str, Any]:
    """Fit a constant-BPM grid from detected HMM beats with downbeat warp markers every bar."""
    if len(beats) < 2:
        fallback_bpm = float(bpm) if bpm else 120.0
        fallback_phase = float(phase) if phase is not None else 0.0
        return build_constant_grid(
            duration=duration,
            bpm=fallback_bpm,
            phase=fallback_phase,
            beats_per_bar=beats_per_bar,
            downbeat_offset=0,
            unit=unit,
        )

    times = beats[:, 0]
    if bpm is None:
        period_fit, intercept = _fit_tempo(times)
        fitted_bpm = 60.0 / period_fit
        bpm_val = float(np.round(fitted_bpm))
    else:
        bpm_val = float(bpm)
        period_fit = 60.0 / bpm_val
        intercept = float(times[0])

    if phase is None:
        phase_val = intercept + FOCUS_OFFSET
    else:
        phase_val = float(phase)
    phase_val = float(phase_val % period_fit)

    offset = _infer_downbeat_offset(beats, phase_val, period_fit, beats_per_bar)
    return build_constant_grid(
        duration=duration,
        bpm=bpm_val,
        phase=phase_val,
        beats_per_bar=beats_per_bar,
        downbeat_offset=offset,
        unit=unit,
        exact_period=period_fit,
    )


# Backwards-compatible alias
build_dynamic_grid = build_bar_warp_grid
