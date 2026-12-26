"""Fast checks for the disposable Runpod entrypoint's volume safeguards."""
import importlib.util
from pathlib import Path, PurePosixPath
from unittest.mock import mock_open

import pytest


STARTUP = Path(__file__).resolve().parents[2] / "deploy" / "docker" / "runpod_start.py"
spec = importlib.util.spec_from_file_location("runpod_start", STARTUP)
runpod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runpod)


def test_mount_check_recognizes_bind_mounts(monkeypatch):
    entries = "10 1 0:3 / / rw - overlay overlay rw\n11 10 0:3 /data /workspace rw - ext4 /dev/x rw\n"
    monkeypatch.setattr("builtins.open", mock_open(read_data=entries))
    assert runpod._is_mountpoint(PurePosixPath("/workspace"))
    assert not runpod._is_mountpoint(PurePosixPath("/missing"))


def test_private_directory_rejects_existing_file(tmp_path):
    path = tmp_path / "existing"
    path.write_text("untouched", encoding="utf-8")
    with pytest.raises(RuntimeError, match="must be a directory"):
        runpod._private_dir(path)
    assert path.read_text(encoding="utf-8") == "untouched"


def test_frontend_does_not_receive_backend_or_runpod_secrets():
    backend, frontend = runpod._service_environments({
        "PATH": "/bin",
        "AUTH_CODE_SECRET": "test-auth-secret",
        "GMAIL_APP_PASSWORD": "test-mail-secret",
        "RUNPOD_SECRET_EXAMPLE": "test-pod-secret",
        "RUNPOD_API_KEY": "test-api-secret",
    })
    assert backend["AUTH_CODE_SECRET"] == "test-auth-secret"
    assert backend["GMAIL_APP_PASSWORD"] == "test-mail-secret"
    assert "RUNPOD_SECRET_EXAMPLE" not in backend
    assert "RUNPOD_API_KEY" not in backend
    assert not any("SECRET" in name or "PASSWORD" in name for name in frontend)
    assert frontend["BACKEND_ORIGIN"] == "http://127.0.0.1:8000"


def test_frontend_wait_stops_if_backend_already_failed():
    class Process:
        def __init__(self, status):
            self.status = status

        def poll(self):
            return self.status

    with pytest.raises(RuntimeError, match="exited"):
        runpod._wait_ready(Process(None), "http://127.0.0.1:3000", others=(Process(1),))
