"""Unit tests for Beatgrid Studio backend exporters, API, and detector engine."""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from beatgrid_engine.exporters import (  # noqa: E402
    _to_rekordbox_location,
    export_csv,
    export_json,
    export_rekordbox_anlz,
    export_rekordbox_xml,
)


def _sample_track() -> dict:
    # 128 BPM exact sample lattice starting at 0.050s (unit=44100)
    beats = []
    period_us = 468750  # 60 / 128 s = 468.75 ms exact
    for i in range(16):
        us = 50000 + i * period_us
        beats.append(
            {
                "index": i,
                "bar": (i % 4) + 1,
                "bpm": 12800,
                "us": us,
                "time": us / 1_000_000,
            }
        )
    return {
        "file_path": r"C:\Users\DJ\Music\Test Track 1.mp3",
        "filename": "Test Track 1.mp3",
        "model": "model8",
        "duration": 8.0,
        "metadata": {
            "title": "Test Track 1",
            "artist": "Studio Artist",
            "album": "Promo",
            "sample_rate": 44100,
            "bitrate": 320,
            "size_bytes": 1234567,
            "format": "MP3",
        },
        "detected_beats": [[b["time"], b["bar"]] for b in beats],
        "grid": {
            "mode": "constant",
            "bpm": 128.0,
            "bpm_x100": 12800,
            "phase": 0.05,
            "beats_per_bar": 4,
            "downbeat_offset": 0,
            "unit": 44100,
            "count": len(beats),
            "first": 0.05,
            "beats": beats,
        },
    }


def _parse_pmai_tags(data: bytes) -> dict[str, bytes]:
    """Exact tag reader from rekordbox-beatgrid-reconstruction/tests/verify_exact.py."""
    assert data[:4] == b"PMAI"
    at = struct.unpack(">I", data[4:8])[0]
    out: dict[str, bytes] = {}
    while at + 12 <= len(data):
        name = data[at : at + 4].decode("latin1")
        size = struct.unpack(">I", data[at + 8 : at + 12])[0]
        out[name] = data[at : at + size]
        at += size
    return out


class TestExporters(unittest.TestCase):
    def test_windows_rekordbox_location_encoding(self) -> None:
        uri = _to_rekordbox_location(r"C:\Users\Johnny\Music\My Track #1.mp3")
        self.assertEqual(
            uri, "file://localhost/C:/Users/Johnny/Music/My%20Track%20%231.mp3"
        )

    def test_json_export(self) -> None:
        track = _sample_track()
        parsed = json.loads(export_json(track))
        self.assertEqual(parsed["grid"]["bpm"], 128.0)
        self.assertEqual(len(parsed["grid"]["beats"]), 16)

    def test_csv_export(self) -> None:
        track = _sample_track()
        lines = export_csv(track).strip().splitlines()
        self.assertEqual(len(lines), 17)  # header + 16 beats
        self.assertTrue(
            lines[0].startswith("index,bar_number,beat_in_bar,is_warp_marker")
        )
        self.assertIn(",1,1,1,0.050000,50,50000,128.00", lines[1])
        self.assertIn(",1,2,0,", lines[2])

    def test_rekordbox_xml_export_per_bar_downbeat_warp(self) -> None:
        # 4 bars with slight tempo drift (128 BPM -> 125 BPM -> 130 BPM -> 130 BPM)
        downbeats = [0.05, 1.925, 3.845, 5.691154]
        beats = []
        idx = 0
        for b_idx, start in enumerate(downbeats):
            dur = (downbeats[b_idx + 1] - start) if b_idx + 1 < len(downbeats) else (downbeats[-1] - downbeats[-2])
            bpm = 60.0 * 4 / dur
            bpm_x100 = int(round(bpm * 100))
            for sub in range(4):
                t = start + sub * (dur / 4.0)
                us = int(round(t * 1_000_000))
                beats.append(
                    {
                        "index": idx,
                        "bar": sub + 1,
                        "bar_number": b_idx + 1,
                        "bpm": bpm_x100,
                        "us": us,
                        "time": us / 1_000_000,
                        "is_warp_marker": sub == 0,
                    }
                )
                idx += 1

        track = _sample_track()
        track["grid"]["mode"] = "warp"
        track["grid"]["beats"] = beats
        track["grid"]["count"] = len(beats)

        xml_text = export_rekordbox_xml([track])
        root = ET.fromstring(xml_text)
        self.assertEqual(root.tag, "DJ_PLAYLISTS")
        collection = root.find("COLLECTION")
        assert collection is not None
        tr = collection.find("TRACK")
        assert tr is not None
        self.assertEqual(
            tr.attrib["Location"],
            "file://localhost/C:/Users/DJ/Music/Test%20Track%201.mp3",
        )
        tempos = tr.findall("TEMPO")
        # Exactly 1 warp marker per bar (4 bars -> 4 TEMPO markers), ALL on downbeat Battito="1"
        self.assertEqual(len(tempos), 4)
        for tempo in tempos:
            self.assertEqual(tempo.attrib["Battito"], "1")
            self.assertEqual(tempo.attrib["Metro"], "4/4")
        self.assertEqual(tempos[0].attrib["Inizio"], "0.050")
        self.assertEqual(tempos[0].attrib["Bpm"], "128.00")
        self.assertEqual(tempos[1].attrib["Bpm"], "125.00")
        self.assertEqual(tempos[2].attrib["Bpm"], "130.00")

    def test_rekordbox_anlz_binary_roundtrip(self) -> None:
        """Verify ANLZ0000.DAT (PQTZ) and ANLZ0000.EXT (PQT2) against verify_exact layout."""
        track = _sample_track()
        dat, ext = export_rekordbox_anlz(track)

        dat_tags = _parse_pmai_tags(dat)
        self.assertIn("PQTZ", dat_tags)
        pqtz = dat_tags["PQTZ"]
        count = struct.unpack(">I", pqtz[20:24])[0]
        self.assertEqual(count, 16)

        ext_tags = _parse_pmai_tags(ext)
        self.assertIn("PQT2", ext_tags)
        pqt2 = ext_tags["PQT2"]
        pqt2_count = struct.unpack(">I", pqt2[40:44])[0]
        self.assertEqual(pqt2_count, 16)

        for i, expected in enumerate(track["grid"]["beats"]):
            bar, bpm_x100, ms = struct.unpack_from(">HHI", pqtz, 24 + i * 8)
            (frac,) = struct.unpack_from(">H", pqt2, 56 + i * 2)
            self.assertEqual(bar, expected["bar"])
            self.assertEqual(bpm_x100, expected["bpm"])
            self.assertEqual(ms * 1000 + frac, expected["us"])


class TestFastApiServer(unittest.TestCase):
    def test_health_and_export_endpoints(self) -> None:
        import socket
        import threading
        import time
        import urllib.request

        import uvicorn

        import server

        # Pick an ephemeral free localhost port
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]

        config = uvicorn.Config(server.app, host="127.0.0.1", port=port, log_level="error")
        uv_server = uvicorn.Server(config)
        thread = threading.Thread(target=uv_server.run, daemon=True)
        thread.start()

        base_url = f"http://127.0.0.1:{port}"
        try:
            # Wait for server to bind
            for _ in range(50):
                try:
                    with urllib.request.urlopen(f"{base_url}/api/health", timeout=1) as resp:
                        body = json.loads(resp.read().decode("utf-8"))
                        break
                except Exception:
                    time.sleep(0.05)
            else:
                self.fail("FastAPI server failed to start")

            self.assertEqual(body["status"], "ok")
            self.assertIn("model8", body["models"])
            self.assertIn("model7", body["models"])

            track = _sample_track()
            with tempfile.TemporaryDirectory() as tmp:
                req = urllib.request.Request(
                    f"{base_url}/api/export",
                    data=json.dumps(
                        {"format": "anlz", "tracks": [track], "output_dir": tmp}
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(data["written_files"]), 2)
                self.assertTrue((Path(tmp) / "ANLZ0000.DAT").is_file())
                self.assertTrue((Path(tmp) / "ANLZ0000.EXT").is_file())

                xml_req = urllib.request.Request(
                    f"{base_url}/api/export",
                    data=json.dumps(
                        {"format": "rekordbox_xml", "tracks": [track]}
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(xml_req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    xml_data = json.loads(resp.read().decode("utf-8"))
                self.assertIn("<DJ_PLAYLISTS", xml_data["content"])

                scan_req = urllib.request.Request(
                    f"{base_url}/api/scan-folder",
                    data=json.dumps({"folder_path": tmp, "recursive": True}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(scan_req, timeout=5) as resp:
                    scan_data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(scan_data["count"], 0)
        finally:
            uv_server.should_exit = True
            thread.join(timeout=3)


class TestDetectorIfNumpyPresent(unittest.TestCase):
    def test_writer_and_constant_grid(self) -> None:
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy not installed in offline VM")

        from beatgrid_engine import writer
        from beatgrid_engine.detect import build_constant_grid

        self.assertEqual(writer.encode_timestamps(np.array([22050]), 44100)[0], 500000)
        self.assertEqual(writer.encode_timestamps(np.array([1]), 44100)[0], 22)
        grid = build_constant_grid(duration=10.0, bpm=125.0, phase=0.05)
        self.assertEqual(grid["bpm"], 125.0)
        self.assertGreater(grid["count"], 18)

    def test_3band_waveform_pwv6_pwv7(self) -> None:
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy not installed in offline VM")

        from beatgrid_engine.waveform import compute_waveform

        sr = 44100
        # 3-second signal: 0-1s low (80 Hz), 1-2s mid (600 Hz), 2-3s high (5000 Hz)
        t = np.arange(sr, dtype=np.float32) / sr
        seg_low = 0.7 * np.sin(2.0 * np.pi * 80.0 * t)
        seg_mid = 0.7 * np.sin(2.0 * np.pi * 600.0 * t)
        seg_high = 0.7 * np.sin(2.0 * np.pi * 5000.0 * t)
        sig = np.concatenate([seg_low, seg_mid, seg_high]).astype(np.float32)

        wf = compute_waveform(sig, sample_rate=sr)
        ov = wf["overview"]
        det = wf["detail"]
        pwvc = wf["pwvc"]

        self.assertEqual(len(pwvc), 3)
        self.assertTrue(all(80 <= g <= 500 for g in pwvc))

        # PWV6 overview invariants (1200 stacked columns, sum <= 255)
        self.assertEqual(ov["bins"], 1200)
        self.assertTrue(ov["band_stacked"])
        self.assertEqual(ov["band_peak"], 255)
        for lo, md, hi in zip(ov["low"], ov["mid"], ov["high"]):
            self.assertLessEqual(lo + md + hi, 255)

        # PWV7 detail invariants (150 Hz, 0..127 per band)
        self.assertFalse(det["band_stacked"])
        self.assertEqual(det["bins"], 450)
        self.assertLessEqual(max(det["low"]), 127)
        self.assertLessEqual(max(det["mid"]), 127)
        self.assertLessEqual(max(det["high"]), 127)

        # Band separation: each 1-second slice must be dominated by its own band
        # Slice centers: ~0.5s (bin 75), ~1.5s (bin 225), ~2.5s (bin 375)
        self.assertGreater(det["low"][75], det["mid"][75])
        self.assertGreater(det["low"][75], det["high"][75])
        self.assertGreater(det["mid"][225], det["low"][225])
        self.assertGreater(det["mid"][225], det["high"][225])
        self.assertGreater(det["high"][375], det["low"][375])
        self.assertGreater(det["high"][375], det["mid"][375])


if __name__ == "__main__":
    unittest.main()
