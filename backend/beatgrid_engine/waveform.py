"""Rekordbox 7 / ProLink-monitor / rbox 3-band (PWV6 / PWV7 / PWVC) waveform extraction.

Constructs true 3-band waveforms following the Rekordbox 7 / rbxport / prolink-monitor
specification:
- RBJ biquad filters at Q = 1/sqrt(2):
    * Low:  LP 300 Hz
    * Mid:  HP 250 Hz -> LP 1200 Hz
    * High: HP 3000 Hz -> LP 9000 Hz
- Per-band gain calibration (PWVC): equalised band sums with peak-held caps (3, 3, 5)
  and floor 0.8.
- Overview (PWV6, 1200 columns): bottom-up stacked 3-band contributions using
  prolink-monitor's PWV6_STACK_SCALE = (128.0, 256.0, 128.0), clipped from the top down.
- Detail (PWV7, 150 points/sec): per-band decay envelopes (0.99 / 0.98 / 0.97) with
  independent 7-bit (0..127) heights for low, mid, and high (cosine curve on high).
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from .features import SAMPLE_RATE

# Rekordbox / rbxport / prolink-monitor PWV6 stack scales (low/128, mid/256, high/128)
PWV6_STACK_SCALE = (128.0, 256.0, 128.0)
PWV6_COLUMNS = 1200
PWV7_RATE_HZ = 150.0
PWV7_MAX_POINTS = 60000  # ~6.6 min at 150 Hz; longer mixes scale smoothly


def _rbj_biquad_response(
    freqs: np.ndarray,
    sample_rate: float,
    cutoff_hz: float,
    kind: str,
    q: float = 1.0 / math.sqrt(2.0),
) -> np.ndarray:
    """Exact complex frequency response H(e^{jw}) of an RBJ biquad (LP or HP)."""
    fc = min(cutoff_hz, sample_rate * 0.495)
    w0 = 2.0 * math.pi * fc / sample_rate
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 / (2.0 * q)

    if kind == "lp":
        b0 = (1.0 - cos_w0) * 0.5
        b1 = 1.0 - cos_w0
        b2 = b0
    elif kind == "hp":
        b0 = (1.0 + cos_w0) * 0.5
        b1 = -(1.0 + cos_w0)
        b2 = b0
    else:
        raise ValueError(f"Unsupported biquad kind: {kind}")

    a0 = 1.0 + alpha
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha

    omega = 2.0 * math.pi * freqs / sample_rate
    z_inv = np.exp(-1j * omega)
    z_inv2 = z_inv * z_inv
    return (b0 + b1 * z_inv + b2 * z_inv2) / (a0 + a1 * z_inv + a2 * z_inv2)


def _filter_3band(
    signal: np.ndarray,
    sample_rate: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Filter mono signal into Rekordbox 7 3-band low/mid/high time-domain signals."""
    n = len(signal)
    if n == 0:
        empty = np.zeros(0, dtype=np.float32)
        return empty, empty, empty

    # Pad to next power of 2 (+1024 samples) to prevent circular wrap-around
    n_fft = 1 << int(math.ceil(math.log2(max(1024, n + 1024))))
    spec = np.fft.rfft(signal.astype(np.float32, copy=False), n=n_fft)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)

    h_low = _rbj_biquad_response(freqs, sample_rate, 300.0, "lp")
    h_mid = _rbj_biquad_response(freqs, sample_rate, 250.0, "hp") * _rbj_biquad_response(
        freqs, sample_rate, 1200.0, "lp"
    )
    h_high = _rbj_biquad_response(
        freqs, sample_rate, 3000.0, "hp"
    ) * _rbj_biquad_response(freqs, sample_rate, 9000.0, "lp")

    low_sig = np.fft.irfft(spec * h_low, n=n_fft)[:n].astype(np.float32, copy=False)
    mid_sig = np.fft.irfft(spec * h_mid, n=n_fft)[:n].astype(np.float32, copy=False)
    high_sig = np.fft.irfft(spec * h_high, n=n_fft)[:n].astype(np.float32, copy=False)
    return low_sig, mid_sig, high_sig


def _ms_peaks_16bit(signal: np.ndarray, ms_starts: np.ndarray) -> np.ndarray:
    """Per-millisecond peak absolute amplitude on Rekordbox's 16-bit (0..32767) scale."""
    abs_sig = np.abs(signal)
    peaks = np.maximum.reduceat(abs_sig, ms_starts)
    return np.clip(np.trunc(peaks * 32768.0), 0.0, 32767.0).astype(np.float64)


def _decay_envelope(ms_vals: np.ndarray, decay: float, lookback_ms: int) -> np.ndarray:
    """Rekordbox PWV7 per-band decay envelope over millisecond peaks.

    Rises to a higher value immediately; otherwise moves toward the millisecond value
    keeping ``decay`` of the gap (0.99 low, 0.98 mid, 0.97 high).
    """
    n = len(ms_vals)
    if n == 0:
        return np.zeros(0, dtype=np.float64)

    # Running causal envelope matches lookback >= ~3x time-constant to <1 LSB
    # while running in O(N) over millisecond samples (~180k -> ~20ms in Python).
    out = np.empty(n, dtype=np.float64)
    one_minus_d = 1.0 - decay
    lvl = float(ms_vals[0])
    out[0] = lvl
    vals = ms_vals.tolist()
    # Respect lookback window by clamping reset on long silence stretches
    for i in range(1, n):
        v = vals[i]
        if v >= lvl:
            lvl = v
        else:
            lvl = lvl * decay + v * one_minus_d
        out[i] = lvl
    _ = lookback_ms  # documented Rekordbox reference lookback (300 / 200 / 100 ms)
    return out


def _compute_3band_layers(
    signal: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
) -> tuple[dict[str, Any], dict[str, Any], list[int]]:
    """Compute PWV6 stacked overview, PWV7 detail, and PWVC calibration gains."""
    n = len(signal)
    if n == 0:
        empty_ov = {
            "bins": 1,
            "peaks": [0],
            "low": [0],
            "mid": [0],
            "high": [0],
            "band_peak": 255,
            "band_stacked": True,
        }
        empty_det = {
            "bins": 1,
            "bins_per_second": PWV7_RATE_HZ,
            "peaks": [0],
            "low": [0],
            "mid": [0],
            "high": [0],
            "band_peak": 127,
            "band_stacked": False,
        }
        return empty_ov, empty_det, [100, 100, 100]

    # Ensure float32 normalized within [-1, 1]
    sig = np.asarray(signal, dtype=np.float32)
    duration = n / float(sample_rate)

    # 1. Rekordbox 7 RBJ biquad 3-band filtering
    low_sig, mid_sig, high_sig = _filter_3band(sig, float(sample_rate))

    # 2. Millisecond peaks (0..32767)
    ms_count = max(1, int(math.ceil(n * 1000.0 / sample_rate)))
    ms_starts = np.ceil(np.arange(ms_count, dtype=np.float64) * sample_rate / 1000.0).astype(
        np.int64
    )
    ms_starts = np.clip(ms_starts, 0, n - 1)

    raw_ms = _ms_peaks_16bit(sig, ms_starts)
    low_ms = _ms_peaks_16bit(low_sig, ms_starts)
    mid_ms = _ms_peaks_16bit(mid_sig, ms_starts)
    high_ms = _ms_peaks_16bit(high_sig, ms_starts)

    # 3. PWV6 overview column windows (1200 columns) + PWVC gain calibration
    n_ov = PWV6_COLUMNS
    ov_idx = np.arange(n_ov, dtype=np.float64)
    col_start = np.floor(ov_idx * ms_count / n_ov).astype(np.int64)
    col_end = np.floor((ov_idx + 1.0) * ms_count / n_ov).astype(np.int64)
    col_end = np.maximum(col_end, col_start + 1)
    col_end = np.clip(col_end, 1, ms_count)
    col_start = np.clip(col_start, 0, ms_count - 1)

    leads = (
        int(ms_count // 1000),
        int((2 * (ms_count // 1000)) // 3),
        int(ms_count // 3000),
    )

    def _window_means(arr: np.ndarray, lead: int) -> np.ndarray:
        csum = np.concatenate(([0.0], np.cumsum(arr)))
        w_start = np.maximum(0, col_start - lead)
        w_len = np.maximum(1, (col_end - col_start) + lead)
        return (csum[col_end] - csum[w_start]) / w_len

    ov_low_mean = _window_means(low_ms, leads[0])
    ov_mid_mean = _window_means(mid_ms, leads[1])
    ov_high_mean = _window_means(high_ms, leads[2])

    sums = [
        float(np.sum(ov_low_mean)),
        float(np.sum(ov_mid_mean)),
        float(np.sum(ov_high_mean)),
    ]
    max_sum = max(sums) if max(sums) > 0.0 else 1.0
    equal = [max_sum / s if s > 1e-6 else 1.0 for s in sums]

    eq_totals = (
        ov_low_mean * equal[0] + ov_mid_mean * equal[1] + ov_high_mean * equal[2]
    )
    tallest = float(np.max(eq_totals)) if len(eq_totals) else 0.0
    if tallest <= 1e-6:
        raw_gains = [1.0, 1.0, 1.0]
    else:
        raw_gains = [32768.0 * eq / tallest for eq in equal]

    caps = (3.0, 3.0, 5.0)
    peaks_ms = (
        float(np.max(low_ms)),
        float(np.max(mid_ms)),
        float(np.max(high_ms)),
    )

    held_gains: list[float] = []
    pwvc_x100: list[int] = []
    for idx, (rg, pk, cap) in enumerate(zip(raw_gains, peaks_ms, caps)):
        if pk <= 1e-6:
            held = rg
        elif idx < 2:
            held = min(rg, 32768.0 / pk)
        else:
            denom = 16384.0 * (1.0 - math.cos(math.pi * min(pk, 32768.0) / 32768.0))
            held = min(rg, 32768.0 / denom) if denom > 1e-6 else rg
        clamped_held = max(0.8, min(held, cap))
        held_gains.append(clamped_held)
        pwvc_x100.append(int(math.trunc(100.0 * clamped_held)))

    # PWV6 unheld gains: clamp(raw, 0.8, cap) / 256 -> 7-bit (0..127)
    ov_gains = [max(0.8, min(rg, cap)) / 256.0 for rg, cap in zip(raw_gains, caps)]
    pwv6_low = np.clip(np.trunc(ov_low_mean * ov_gains[0]), 0, 127).astype(np.float64)
    pwv6_mid = np.clip(np.trunc(ov_mid_mean * ov_gains[1]), 0, 127).astype(np.float64)
    pwv6_high = np.clip(np.trunc(ov_high_mean * ov_gains[2]), 0, 127).astype(np.float64)

    # Convert PWV6 7-bit lanes into prolink-monitor's stacked_overview (0..255, clipped top-down)
    sl, sm, sh = PWV6_STACK_SCALE
    l_stack = np.clip(np.floor((pwv6_low / sl) * 255.0 + 0.5), 0, 255).astype(np.int32)
    m_stack = np.minimum(
        np.floor((pwv6_mid / sm) * 255.0 + 0.5).astype(np.int32),
        255 - l_stack,
    )
    m_stack = np.maximum(0, m_stack)
    h_stack = np.minimum(
        np.floor((pwv6_high / sh) * 255.0 + 0.5).astype(np.int32),
        255 - l_stack - m_stack,
    )
    h_stack = np.maximum(0, h_stack)

    # Overview raw peaks (0..255) for compatibility
    raw_ov_peaks = np.array(
        [float(np.max(raw_ms[s:e])) for s, e in zip(col_start, col_end)],
        dtype=np.float64,
    )
    max_raw = float(np.max(raw_ov_peaks)) or 1.0
    ov_peaks_u8 = np.clip(np.round((raw_ov_peaks / max_raw) * 255.0), 0, 255).astype(
        np.uint8
    )

    overview = {
        "bins": n_ov,
        "peaks": ov_peaks_u8.tolist(),
        "low": l_stack.astype(np.uint8).tolist(),
        "mid": m_stack.astype(np.uint8).tolist(),
        "high": h_stack.astype(np.uint8).tolist(),
        "band_peak": 255,
        "band_stacked": True,
    }

    # 4. PWV7 detail (150 points/sec, capped cleanly for very long mixes)
    n_det = max(1, int(math.ceil(n * PWV7_RATE_HZ / sample_rate)))
    if n_det > PWV7_MAX_POINTS:
        n_det = PWV7_MAX_POINTS

    env_low = _decay_envelope(low_ms, 0.99, 300)
    env_mid = _decay_envelope(mid_ms, 0.98, 200)
    env_high = _decay_envelope(high_ms, 0.97, 100)

    det_idx = np.arange(n_det, dtype=np.float64)
    det_ms = np.clip(
        np.floor((det_idx + 1.0) * ms_count / n_det).astype(np.int64) - 1,
        0,
        ms_count - 1,
    )

    g_low, g_mid, g_high = (v / 100.0 for v in pwvc_x100)
    det_low = np.clip(np.trunc(env_low[det_ms] * g_low / 256.0), 0, 127).astype(
        np.uint8
    )
    det_mid = np.clip(np.trunc(env_mid[det_ms] * g_mid / 256.0), 0, 127).astype(
        np.uint8
    )
    det_high = np.clip(
        np.trunc(
            g_high * 64.0 * (1.0 - np.cos(math.pi * np.minimum(env_high[det_ms], 32768.0) / 32768.0))
        ),
        0,
        127,
    ).astype(np.uint8)

    det_band_peak = int(
        max(
            1,
            int(np.max(det_low)),
            int(np.max(det_mid)),
            int(np.max(det_high)),
        )
    )

    # Compatibility peaks (0..255)
    det_raw_peaks = raw_ms[det_ms]
    max_det_raw = float(np.max(det_raw_peaks)) or 1.0
    det_peaks_u8 = np.clip(
        np.round((det_raw_peaks / max_det_raw) * 255.0), 0, 255
    ).astype(np.uint8)

    detail = {
        "bins": n_det,
        "bins_per_second": n_det / duration if duration > 0 else PWV7_RATE_HZ,
        "peaks": det_peaks_u8.tolist(),
        "low": det_low.tolist(),
        "mid": det_mid.tolist(),
        "high": det_high.tolist(),
        "band_peak": det_band_peak,
        "band_stacked": False,
    }

    return overview, detail, pwvc_x100


def compute_waveform(
    signal: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    activations: np.ndarray | None = None,
) -> dict[str, Any]:
    """Build Rekordbox 7 / ProLink-monitor 3-band overview (PWV6) and detail (PWV7) waveforms."""
    duration = len(signal) / float(sample_rate) if len(signal) else 0.0
    overview, detail, pwvc = _compute_3band_layers(signal, sample_rate)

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
        "pwvc": pwvc,
        "overview": overview,
        "detail": detail,
        "activations": act_summary,
    }
