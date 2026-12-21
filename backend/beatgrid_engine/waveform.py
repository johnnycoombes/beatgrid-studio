"""Rekordbox-style 3-band RGB waveform peak & activation curve extraction."""

from __future__ import annotations

from typing import Any

import numpy as np

from .features import SAMPLE_RATE


def _compute_rgb_peaks(
    signal: np.ndarray,
    num_bins: int,
    sample_rate: int = SAMPLE_RATE,
) -> dict[str, list[int]]:
    """Compute quantized (0..255) peak amplitude + RGB low/mid/high band energy.

    Low:  < 250 Hz   (kick / bass -> red/orange)
    Mid:  250-2500Hz (vocals / snare / synth -> amber/green)
    High: > 2500 Hz  (hi-hats / air -> cyan/blue)
    """
    n = len(signal)
    num_bins = max(1, min(int(num_bins), max(1, n // 16)))
    if n == 0:
        return {"peaks": [0], "low": [0], "mid": [0], "high": [0]}

    hop = n / num_bins
    fft_size = 512
    freqs = np.fft.rfftfreq(fft_size, d=1.0 / sample_rate)
    low_mask = freqs < 250.0
    mid_mask = (freqs >= 250.0) & (freqs < 2500.0)
    high_mask = freqs >= 2500.0
    window = np.hanning(fft_size).astype(np.float32)

    peaks = np.zeros(num_bins, dtype=np.float32)
    low_e = np.zeros(num_bins, dtype=np.float32)
    mid_e = np.zeros(num_bins, dtype=np.float32)
    high_e = np.zeros(num_bins, dtype=np.float32)

    # Vectorize peak computation via reshape when evenly divisible, else slice
    # Fast loop over bins using sliced FFT windows centered in each bin.
    half = fft_size // 2
    for i in range(num_bins):
        s0 = int(i * hop)
        s1 = max(s0 + 1, min(n, int((i + 1) * hop)))
        seg = signal[s0:s1]
        peaks[i] = float(np.max(np.abs(seg)))

        center = (s0 + s1) // 2
        w0 = center - half
        w1 = w0 + fft_size
        if w0 >= 0 and w1 <= n:
            frame = signal[w0:w1] * window
        else:
            frame = np.zeros(fft_size, dtype=np.float32)
            src0 = max(0, w0)
            src1 = min(n, w1)
            dst0 = src0 - w0
            frame[dst0 : dst0 + (src1 - src0)] = signal[src0:src1]
            frame *= window

        mag = np.abs(np.fft.rfft(frame))
        low_e[i] = float(np.sqrt(np.mean(mag[low_mask] ** 2)))
        mid_e[i] = float(np.sqrt(np.mean(mag[mid_mask] ** 2)))
        high_e[i] = float(np.sqrt(np.mean(mag[high_mask] ** 2)))

    # Normalize overall peaks and per-bin RGB color ratios
    max_peak = float(np.max(peaks)) or 1.0
    peaks_norm = np.clip(peaks / max_peak, 0.0, 1.0)

    # Balance band scaling so low/mid/high produce vivid DJ RGB separation
    low_s = low_e / (float(np.percentile(low_e, 98)) or 1.0)
    mid_s = mid_e / (float(np.percentile(mid_e, 98)) or 1.0)
    high_s = high_e / (float(np.percentile(high_e, 98)) or 1.0)

    rgb_max = np.maximum(np.maximum(low_s, mid_s), np.maximum(high_s, 1e-6))
    low_u8 = np.clip(np.round((low_s / rgb_max) * 255.0), 0, 255).astype(np.uint8)
    mid_u8 = np.clip(np.round((mid_s / rgb_max) * 255.0), 0, 255).astype(np.uint8)
    high_u8 = np.clip(np.round((high_s / rgb_max) * 255.0), 0, 255).astype(np.uint8)
    peaks_u8 = np.clip(np.round(peaks_norm * 255.0), 0, 255).astype(np.uint8)

    return {
        "peaks": peaks_u8.tolist(),
        "low": low_u8.tolist(),
        "mid": mid_u8.tolist(),
        "high": high_u8.tolist(),
    }


def compute_waveform(
    signal: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    activations: np.ndarray | None = None,
) -> dict[str, Any]:
    """Build overview (~1000 bins) and high-res detail (~80 bins/sec) RGB waveforms."""
    duration = len(signal) / float(sample_rate) if len(signal) else 0.0
    overview_bins = min(1000, max(200, int(duration * 6)))
    detail_bins = min(36000, max(600, int(duration * 80)))

    overview = _compute_rgb_peaks(signal, overview_bins, sample_rate)
    detail = _compute_rgb_peaks(signal, detail_bins, sample_rate)

    act_summary: dict[str, Any] | None = None
    if activations is not None and len(activations) > 0:
        # Downsample activation curve to ~25 fps for smooth, lightweight UI heatmap
        step = max(1, int(round(100 / 25)))
        n_out = len(activations) // step
        if n_out > 0:
            trimmed = activations[: n_out * step].reshape(n_out, step, 2)
            beat_act = np.max(trimmed[:, :, 0], axis=1)
            down_act = np.max(trimmed[:, :, 1], axis=1)
            act_summary = {
                "fps": 100.0 / step,
                "beat": np.clip(np.round(beat_act * 255.0), 0, 255)
                .astype(np.uint8)
                .tolist(),
                "downbeat": np.clip(np.round(down_act * 255.0), 0, 255)
                .astype(np.uint8)
                .tolist(),
            }

    return {
        "duration": duration,
        "overview": {
            "bins": len(overview["peaks"]),
            **overview,
        },
        "detail": {
            "bins": len(detail["peaks"]),
            "bins_per_second": len(detail["peaks"]) / duration if duration > 0 else 80.0,
            **detail,
        },
        "activations": act_summary,
    }
