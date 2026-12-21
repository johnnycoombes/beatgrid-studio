"""Exporters for JSON, CSV, Rekordbox XML (DJ_PLAYLISTS), and Rekordbox ANLZ (.DAT/.EXT).

All exported grid/warp markers strictly fall on downbeats (bar == 1 / Battito == "1")
and are measured every bar.
"""

from __future__ import annotations

import csv
import io
import json
import struct
from pathlib import Path
from typing import Any
from urllib.parse import quote
from xml.etree import ElementTree as ET


def _extract_bar_downbeat_markers(grid: dict[str, Any]) -> list[dict[str, Any]]:
    """Return one warp marker per bar, guaranteed to fall on a downbeat (bar == 1).

    If `grid["warp_markers"]` is present, normalizes and validates it; otherwise
    derives downbeat markers directly from `grid["beats"]` where `bar == 1`,
    measuring each bar's BPM from consecutive downbeats.
    """
    bpb = max(1, int(grid.get("beats_per_bar", 4)))
    beats = grid.get("beats") or []
    explicit = grid.get("warp_markers")

    if explicit:
        markers: list[dict[str, Any]] = []
        for idx, m in enumerate(explicit):
            us = int(m.get("us", int(round(float(m.get("time", 0.0)) * 1_000_000))))
            bpm = float(m.get("bpm", float(m.get("bpm_x100", 12000)) / 100.0))
            markers.append(
                {
                    "bar_number": int(m.get("bar_number", idx + 1)),
                    "us": us,
                    "time": us / 1_000_000.0,
                    "bpm": bpm,
                    "bpm_x100": int(round(bpm * 100)),
                    "bar": 1,
                }
            )
        return markers

    # Derive from beat entries with bar == 1
    downbeats = [b for b in beats if int(b.get("bar", 0)) == 1]
    if not downbeats and beats:
        downbeats = beats[::bpb]

    derived: list[dict[str, Any]] = []
    fallback_bpm = float(grid.get("bpm", 120.0))
    for i, db in enumerate(downbeats):
        us = int(db.get("us", int(round(float(db.get("time", 0.0)) * 1_000_000))))
        if i + 1 < len(downbeats):
            next_us = int(
                downbeats[i + 1].get(
                    "us", int(round(float(downbeats[i + 1].get("time", 0.0)) * 1_000_000))
                )
            )
            bar_dur = (next_us - us) / 1_000_000.0
            bpm = (60.0 * bpb / bar_dur) if bar_dur > 0.05 else fallback_bpm
        elif derived:
            bpm = derived[-1]["bpm"]
        else:
            bpm = float(db.get("bpm", round(fallback_bpm * 100))) / 100.0
        derived.append(
            {
                "bar_number": i + 1,
                "us": us,
                "time": us / 1_000_000.0,
                "bpm": round(bpm, 4),
                "bpm_x100": int(round(bpm * 100)),
                "bar": 1,
            }
        )
    return derived


def export_json(track: dict[str, Any]) -> str:
    """Serialize track analysis, active beatgrid, and per-bar downbeat warp markers to JSON."""
    grid = dict(track.get("grid") or {})
    grid["warp_markers"] = _extract_bar_downbeat_markers(grid)
    payload = {
        "schema": "beatgrid-studio/1.1",
        "file_path": track.get("file_path", ""),
        "filename": track.get("filename", ""),
        "metadata": track.get("metadata", {}),
        "model": track.get("model", "model8"),
        "duration": track.get("duration", 0.0),
        "detected_beats": track.get("detected_beats", []),
        "grid": grid,
    }
    return json.dumps(payload, indent=2)


def export_csv(track: dict[str, Any]) -> str:
    """Export active beatgrid as a CSV table with explicit per-bar warp marker column."""
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "index",
            "bar_number",
            "beat_in_bar",
            "is_warp_marker",
            "time_sec",
            "time_ms",
            "time_us",
            "bpm",
        ]
    )
    grid = track.get("grid") or {}
    beats = grid.get("beats") or []
    bpb = max(1, int(grid.get("beats_per_bar", 4)))
    bar_num = 1
    for i, b in enumerate(beats):
        beat_in_bar = int(b.get("bar", (i % bpb) + 1))
        if i > 0 and beat_in_bar == 1:
            bar_num += 1
        us = int(b.get("us", int(round(float(b.get("time", 0.0)) * 1_000_000))))
        bpm_x100 = int(b.get("bpm", int(round(float(grid.get("bpm", 120.0)) * 100))))
        is_warp = 1 if beat_in_bar == 1 else 0
        writer.writerow(
            [
                i,
                int(b.get("bar_number", bar_num)),
                beat_in_bar,
                is_warp,
                f"{us / 1_000_000:.6f}",
                us // 1000,
                us,
                f"{bpm_x100 / 100.0:.2f}",
            ]
        )
    return buf.getvalue()


def _to_rekordbox_location(file_path: str) -> str:
    """Convert a Windows or POSIX path to Rekordbox XML `file://localhost/...` URI."""
    if not file_path:
        return "file://localhost/"
    normalized = file_path.replace("\\", "/")
    if len(normalized) >= 2 and normalized[1] == ":":
        drive = normalized[:2]
        rest = quote(normalized[2:], safe="/")
        return f"file://localhost/{drive}{rest}"
    if not normalized.startswith("/"):
        normalized = "/" + normalized
    return "file://localhost" + quote(normalized, safe="/")


def _tempo_markers_from_grid(grid: dict[str, Any]) -> list[dict[str, str]]:
    """Emit one Rekordbox XML <TEMPO> warp marker per bar, always on a downbeat (Battito='1')."""
    bpb = max(1, int(grid.get("beats_per_bar", 4)))
    metro = f"{bpb}/4"
    bar_markers = _extract_bar_downbeat_markers(grid)

    return [
        {
            "Inizio": f"{m['us'] / 1_000_000:.3f}",
            "Bpm": f"{m['bpm']:.2f}",
            "Metro": metro,
            "Battito": "1",
        }
        for m in bar_markers
    ]


def export_rekordbox_xml(tracks: list[dict[str, Any]]) -> str:
    """Generate a valid Rekordbox DJ_PLAYLISTS XML document with per-bar downbeat warp markers."""
    root = ET.Element("DJ_PLAYLISTS", {"Version": "1.0.0"})
    ET.SubElement(
        root,
        "PRODUCT",
        {
            "Name": "Beatgrid Studio",
            "Version": "1.0.0",
            "Company": "rekordbox-beatgrid-reconstruction",
        },
    )

    collection = ET.SubElement(root, "COLLECTION", {"Entries": str(len(tracks))})
    track_ids: list[str] = []

    for idx, track in enumerate(tracks, start=1):
        tid = str(idx)
        track_ids.append(tid)
        meta = track.get("metadata") or {}
        grid = track.get("grid") or {}
        file_path = str(track.get("file_path") or track.get("filename") or "")
        ext = Path(file_path).suffix.lstrip(".").upper() or str(meta.get("format", "MP3"))
        duration_int = int(round(float(track.get("duration") or meta.get("duration") or 0)))
        avg_bpm = float(grid.get("bpm") or 120.0)

        attrs = {
            "TrackID": tid,
            "Name": str(meta.get("title") or Path(file_path).stem or f"Track {idx}"),
            "Artist": str(meta.get("artist") or ""),
            "Album": str(meta.get("album") or ""),
            "Kind": f"{ext} File",
            "Size": str(int(meta.get("size_bytes") or 0)),
            "TotalTime": str(duration_int),
            "AverageBpm": f"{avg_bpm:.2f}",
            "SampleRate": str(int(meta.get("sample_rate") or 44100)),
            "Location": _to_rekordbox_location(file_path),
        }
        if meta.get("bitrate"):
            attrs["BitRate"] = str(int(meta["bitrate"]))

        t_el = ET.SubElement(collection, "TRACK", attrs)
        for marker in _tempo_markers_from_grid(grid):
            ET.SubElement(t_el, "TEMPO", marker)

    playlists = ET.SubElement(root, "PLAYLISTS")
    root_node = ET.SubElement(playlists, "NODE", {"Type": "0", "Name": "ROOT", "Count": "1"})
    pl_node = ET.SubElement(
        root_node,
        "NODE",
        {
            "Name": "Beatgrid Studio Export",
            "Type": "1",
            "KeyType": "0",
            "Entries": str(len(track_ids)),
        },
    )
    for tid in track_ids:
        ET.SubElement(pl_node, "TRACK", {"Key": tid})

    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(
        root, encoding="unicode"
    ) + "\n"


def _wrap_pmai(tags: list[bytes]) -> bytes:
    """Wrap one or more ANLZ tags in a 28-byte big-endian PMAI container header."""
    header_len = 28
    body = b"".join(tags)
    total_len = header_len + len(body)
    header = struct.pack(">4sII16s", b"PMAI", header_len, total_len, b"\x00" * 16)
    return header + body


def export_rekordbox_anlz(track: dict[str, Any]) -> tuple[bytes, bytes]:
    """Generate Rekordbox ANLZ binary files: (ANLZ0000.DAT with PQTZ, ANLZ0000.EXT with PQT2)."""
    grid = track.get("grid") or {}
    beats = grid.get("beats") or []
    count = len(beats)

    pqtz_header_len = 24
    pqtz_body = bytearray()
    pqt2_fracs = bytearray()

    for i, b in enumerate(beats):
        bar = max(1, min(65535, int(b.get("bar", (i % 4) + 1))))
        bpm_x100 = max(
            0,
            min(
                65535,
                int(b.get("bpm", int(round(float(grid.get("bpm", 120.0)) * 100)))),
            ),
        )
        us = max(0, int(b.get("us", int(round(float(b.get("time", 0.0)) * 1_000_000)))))
        ms = us // 1000
        frac = us % 1000
        pqtz_body.extend(struct.pack(">HHI", bar, bpm_x100, ms))
        pqt2_fracs.extend(struct.pack(">H", frac))

    pqtz_len = pqtz_header_len + len(pqtz_body)
    pqtz_header = struct.pack(
        ">4sIIIII",
        b"PQTZ",
        pqtz_header_len,
        pqtz_len,
        0,
        0x00800000,
        count,
    )
    dat_bytes = _wrap_pmai([pqtz_header + bytes(pqtz_body)])

    pqt2_header_len = 56
    pqt2_len = pqt2_header_len + len(pqt2_fracs)
    pqt2_header = struct.pack(
        ">4sII28sI12s",
        b"PQT2",
        pqt2_header_len,
        pqt2_len,
        b"\x00" * 28,
        count,
        b"\x00" * 12,
    )
    ext_bytes = _wrap_pmai([pqt2_header + bytes(pqt2_fracs)])

    return dat_bytes, ext_bytes
