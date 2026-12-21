"""Rekordbox grid writer: position lattice -> ANLZ timestamps.

Exact sample-lattice timestamp encoding from rekordbox-beatgrid-reconstruction:
    us = pos * 1_000_000 // unit   (floor truncation, integer arithmetic)
    PQTZ milliseconds = us // 1000
    PQT2 fraction     = us %  1000
"""

from __future__ import annotations

import numpy as np

SAMPLE_RATE = 44100
ANALYSIS_UNIT = SAMPLE_RATE // 4


def encode_timestamps(positions: np.ndarray, unit: int = SAMPLE_RATE) -> np.ndarray:
    """Map integer lattice positions to microsecond timestamps via truncation."""
    pos = np.asarray(positions, dtype=np.int64)
    return pos * 1_000_000 // int(unit)


def split_microseconds(us: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Split microsecond timestamps into (milliseconds, fraction)."""
    us = np.asarray(us, dtype=np.int64)
    return us // 1000, us % 1000


def lattice_positions(
    start: float,
    step: float,
    count: int,
    unit: int = SAMPLE_RATE,
) -> np.ndarray:
    """Integer beat positions of a constant-BPM lattice (round-half-up)."""
    del unit
    k = np.arange(int(count), dtype=np.float64)
    return np.floor(float(start) + k * float(step) + 0.5).astype(np.int64)
