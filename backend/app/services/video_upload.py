"""Validate video containers before they are queued for expensive processing."""
import json
import os
import shutil
import subprocess
from pathlib import Path

from fastapi import HTTPException, UploadFile
from app.upload_limits import MAX_VIDEO_BYTES

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v"}


def validate_video_header(file: UploadFile) -> str:
    name = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    extension = Path(name).suffix.lower()
    if extension not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(status_code=422, detail="Choose an MP4 or MOV video.")
    file.file.seek(0, os.SEEK_END)
    size = file.file.tell()
    file.file.seek(0)
    if size <= 0 or size > MAX_VIDEO_BYTES:
        raise HTTPException(status_code=413, detail="Video must be smaller than 100 MB.")
    header = file.file.read(12)
    file.file.seek(0)
    if len(header) < 12 or header[4:8] not in ({b"ftyp", b"moov", b"mdat", b"wide", b"free"} if extension == ".mov" else {b"ftyp"}):
        raise HTTPException(status_code=422, detail="The file is not a supported video.")
    return extension


def probe_video(path: str) -> None:
    """Require a real video stream; disallow network protocols and bound probe time."""
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "v:0",
             "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", path],
            capture_output=True, text=True, timeout=15, check=True,
        )
        data = json.loads(result.stdout)
        streams = data.get("streams", [])
        stream = streams[0] if len(streams) == 1 else {}
        width, height = int(stream.get("width", 0)), int(stream.get("height", 0))
        duration = float(data.get("format", {}).get("duration", 0))
        if stream.get("codec_type") != "video" or width < 1 or height < 1 or width * height > 7680 * 4320 or not 0 < duration <= 600:
            raise ValueError("Invalid video dimensions or duration")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail="Video validation is temporarily unavailable.") from exc
    except (subprocess.SubprocessError, OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=422, detail="The video could not be validated. Use a video under 10 minutes.") from exc


def save_validated_video(file: UploadFile, path: str) -> None:
    created = False
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        created = True
        with os.fdopen(descriptor, "wb") as destination:
            shutil.copyfileobj(file.file, destination, length=1024 * 1024)
        probe_video(path)
    except Exception:
        if created:
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass
        raise
