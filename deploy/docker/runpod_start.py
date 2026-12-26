"""Start a disposable Runpod test without exposing the backend directly."""
import os
import signal
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

UID = 10001
GID = 10001
WORKSPACE = Path("/workspace")
TEST_ROOT = WORKSPACE / "woundsplat-test"
STOP = threading.Event()


def _is_mountpoint(path):
    # Unlike os.path.ismount, mountinfo also detects bind mounts on the same FS.
    target = str(path)
    with open("/proc/self/mountinfo", encoding="utf-8") as entries:
        return any(line.split()[4] == target for line in entries)


def _private_dir(path, *, managed=False):
    """Runpod volume disks can report fixed root ownership and 0777 mode."""
    try:
        path.mkdir(mode=0o700)
    except FileExistsError:
        pass
    else:
        if not managed:
            os.chown(path, UID, GID, follow_symlinks=False)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode):
        raise RuntimeError(f"{path} must be a directory.")
    mode = stat.S_IMODE(info.st_mode)
    if managed:
        if not os.access(path, os.R_OK | os.W_OK | os.X_OK):
            raise RuntimeError(f"App user cannot access {path}.")
        return
    if info.st_uid != UID or info.st_gid != GID or mode != 0o700:
        raise RuntimeError(f"{path} needs private permissions and owner {UID}:{GID}.")


def prepare_workspace():
    if not WORKSPACE.is_dir() or not _is_mountpoint(WORKSPACE):
        raise RuntimeError("Mount a dedicated Pod volume at /workspace before starting.")
    info = WORKSPACE.stat()
    managed = bool(os.getenv("RUNPOD_POD_ID")) and stat.S_IMODE(info.st_mode) == 0o777
    if managed:
        print("Using Runpod shared volume permissions. Test data only.", flush=True)
        _drop_privileges()
    for path in (TEST_ROOT, *(TEST_ROOT / name for name in (
        "db", "app-data", "scan-data", "scan-output", "models",
    ))):
        _private_dir(path, managed=managed)
    if not managed:
        _drop_privileges()


def _drop_privileges():
    os.setgroups([])
    os.setgid(GID)
    os.setuid(UID)


def _wait_ready(process, url, timeout=90, others=()):
    deadline = time.monotonic() + timeout
    while not STOP.is_set() and time.monotonic() < deadline:
        if any(child.poll() is not None for child in (process, *others)):
            raise RuntimeError("An application process exited during startup.")
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            pass
        STOP.wait(0.5)
    raise RuntimeError("Application startup was interrupted or timed out.")


def _stop_process(process):
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()


def _service_environments(environ):
    backend = {
        key: value for key, value in environ.items()
        if not key.startswith("RUNPOD_SECRET_")
        and key not in {"RUNPOD_API_KEY", "GITHUB_TOKEN", "GH_TOKEN"}
    }
    frontend = {
        "PATH": environ["PATH"],
        "HOME": "/home/woundsplat",
        "NODE_ENV": "production",
        "NEXT_TELEMETRY_DISABLED": "1",
        "BACKEND_ORIGIN": "http://127.0.0.1:8000",
    }
    return backend, frontend


def main():
    os.umask(0o077)
    if os.geteuid() != 0:
        raise RuntimeError("The entrypoint must start as root to prepare its dedicated volume.")
    if len(os.environ.get("AUTH_CODE_SECRET", "").encode()) < 32:
        raise RuntimeError("Set AUTH_CODE_SECRET to a stable secret of at least 32 bytes.")
    if os.environ.get("DATABASE_URL"):
        raise RuntimeError("This temporary test supports its dedicated SQLite database only.")
    prepare_workspace()
    os.environ.update({
        "HOME": "/home/woundsplat",
        "APP_ENV": "production",
        "COOKIE_SECURE": "true",
        "SQLITE_DATABASE_PATH": str(TEST_ROOT / "db" / "woundsplat.db"),
        "BACKEND_DATA_DIR": str(TEST_ROOT / "app-data"),
        "GAUSSIAN_SPLATTING_DIR": "/app/gaussian-splatting",
        "WOUNDSPLAT_BACKEND_HOST": "127.0.0.1",
    })
    signal.signal(signal.SIGTERM, lambda *_: STOP.set())
    signal.signal(signal.SIGINT, lambda *_: STOP.set())
    backend_env, frontend_env = _service_environments(os.environ)
    processes = []
    try:
        backend = subprocess.Popen(
            ["python", "/app/backend_start.py"], cwd="/app/backend",
            env=backend_env, start_new_session=True,
        )
        processes.append(backend)
        _wait_ready(backend, "http://127.0.0.1:8000/health")
        frontend = subprocess.Popen(
            ["node", "/app/frontend/node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"],
            cwd="/app/frontend", env=frontend_env, start_new_session=True,
        )
        processes.append(frontend)
        _wait_ready(frontend, "http://127.0.0.1:3000/api/health", others=(backend,))
        print("Wound-Splat test is ready on port 3000.", flush=True)
        while not STOP.wait(0.5):
            if any(process.poll() is not None for process in processes):
                raise RuntimeError("An application process exited unexpectedly.")
    finally:
        for process in reversed(processes):
            _stop_process(process)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError) as exc:
        print(f"Runpod startup failed: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
