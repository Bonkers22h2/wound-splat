"""Exercise the Docker database guard against disposable SQLite databases."""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

from alembic.config import Config
from alembic.script import ScriptDirectory


BACKEND = Path(__file__).resolve().parents[1]
STARTUP = BACKEND.parent / "deploy" / "docker" / "backend_start.py"
CONFIG = BACKEND / "alembic.ini"


def run_startup(database, secret="test-secret-only-not-for-production-123456", host=None):
    # Use a new interpreter so app.database reads only this test's database path.
    script = """
import importlib.util, os
from alembic.config import Config
spec = importlib.util.spec_from_file_location('docker_startup', os.environ['STARTUP_PATH'])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.Config = lambda _: Config(os.environ['TEST_ALEMBIC_CONFIG'])
module.os.execvp = lambda executable, args: print('SERVER_WOULD_START', ' '.join(args))
module.main()
"""
    env = os.environ.copy()
    env.pop("DATABASE_URL", None)
    env.pop("WOUNDSPLAT_BACKEND_HOST", None)
    env.update(
        SQLITE_DATABASE_PATH=str(database),
        AUTH_CODE_SECRET=secret,
        STARTUP_PATH=str(STARTUP),
        TEST_ALEMBIC_CONFIG=str(CONFIG),
    )
    if host is not None:
        env["WOUNDSPLAT_BACKEND_HOST"] = host
    return subprocess.run(
        [sys.executable, "-c", script], cwd=BACKEND, env=env,
        capture_output=True, text=True, timeout=30,
    )


def test_docker_initializes_a_fresh_database_and_reuses_it(tmp_path):
    database = tmp_path / "woundsplat.db"
    first = run_startup(database)
    assert first.returncode == 0, first.stderr
    assert "SERVER_WOULD_START" in first.stdout
    assert "--host 0.0.0.0" in first.stdout
    with sqlite3.connect(database) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        head = ScriptDirectory.from_config(Config(str(CONFIG))).get_current_head()
        assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (head,)
    second = run_startup(database)
    assert second.returncode == 0, second.stderr
    assert "SERVER_WOULD_START" in second.stdout


def test_docker_refuses_outdated_database_without_migrating(tmp_path):
    database = tmp_path / "woundsplat.db"
    assert run_startup(database).returncode == 0
    with sqlite3.connect(database) as connection:
        connection.execute("UPDATE alembic_version SET version_num='d44e22f974ab'")
    result = run_startup(database)
    assert result.returncode != 0
    assert "Database migration required" in result.stderr
    assert "SERVER_WOULD_START" not in result.stdout
    with sqlite3.connect(database) as connection:
        assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == ("d44e22f974ab",)


def test_docker_rejects_missing_auth_secret_before_creating_database(tmp_path):
    database = tmp_path / "woundsplat.db"
    result = run_startup(database, secret="")
    assert result.returncode != 0
    assert "AUTH_CODE_SECRET" in result.stderr
    assert not database.exists()


def test_backend_can_bind_to_loopback_for_runpod(tmp_path):
    result = run_startup(tmp_path / "woundsplat.db", host="127.0.0.1")
    assert result.returncode == 0, result.stderr
    assert "--host 127.0.0.1" in result.stdout
