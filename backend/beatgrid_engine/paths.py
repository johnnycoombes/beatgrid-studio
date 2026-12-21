"""Cross-platform path and binary discovery helpers (zero third-party dependencies)."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any


def resolve_models_dir() -> Path:
    """Locate the models/ directory in dev or PyInstaller frozen builds."""
    env_dir = os.environ.get("BEATGRID_MODELS_DIR")
    if env_dir:
        p = Path(env_dir)
        if p.exists():
            return p

    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidate = Path(meipass) / "models"
        if candidate.exists():
            return candidate

    local_models = Path(__file__).resolve().parents[1] / "models"
    if local_models.exists():
        return local_models

    exe_dir = Path(sys.executable).resolve().parent
    for rel in ("models", "../models", "../../models"):
        cand = (exe_dir / rel).resolve()
        if cand.exists():
            return cand

    return local_models


def subprocess_kwargs() -> dict[str, Any]:
    """Prevent console windows from flashing on Windows."""
    if sys.platform == "win32":
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)}
    return {}


def find_ffmpeg() -> str | None:
    """Locate ffmpeg executable on Windows, macOS, or Linux."""
    env_bin = os.environ.get("FFMPEG_PATH")
    if env_bin and Path(env_bin).is_file():
        return env_bin

    exe_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"

    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        cand = Path(meipass) / "bin" / exe_name
        if cand.is_file():
            return str(cand)

    backend_dir = Path(__file__).resolve().parents[1]
    for cand in (
        backend_dir / "bin" / exe_name,
        backend_dir.parent / "resources" / "bin" / exe_name,
        Path(sys.executable).resolve().parent / exe_name,
        Path(sys.executable).resolve().parent / "bin" / exe_name,
    ):
        if cand.is_file():
            return str(cand)

    found = shutil.which("ffmpeg")
    if found:
        return found

    if sys.platform == "win32":
        for win_path in (
            r"C:\ffmpeg\bin\ffmpeg.exe",
            r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe"),
        ):
            if Path(win_path).is_file():
                return win_path

    return None


def find_ffprobe() -> str | None:
    """Locate ffprobe executable alongside ffmpeg or on PATH."""
    ffmpeg = find_ffmpeg()
    if ffmpeg:
        probe_name = "ffprobe.exe" if sys.platform == "win32" else "ffprobe"
        sibling = Path(ffmpeg).with_name(probe_name)
        if sibling.is_file():
            return str(sibling)
    return shutil.which("ffprobe")
