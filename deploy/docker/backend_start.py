"""Initialize a new SQLite database; require explicit upgrades for existing data."""
import os
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine


def main():
    os.umask(0o077)
    if len(os.environ.get("AUTH_CODE_SECRET", "").encode()) < 32:
        raise SystemExit("AUTH_CODE_SECRET must be at least 32 bytes.")
    if os.environ.get("DATABASE_URL"):
        raise SystemExit("The Docker setup currently supports its configured SQLite database only.")

    database = Path(os.environ["SQLITE_DATABASE_PATH"])
    database.parent.mkdir(parents=True, exist_ok=True)
    config = Config("/app/backend/alembic.ini")
    if not database.exists():
        command.upgrade(config, "head")
    else:
        engine = create_engine(f"sqlite:///{database.as_posix()}")
        try:
            with engine.connect() as connection:
                current = set(MigrationContext.configure(connection).get_current_heads())
            expected = set(ScriptDirectory.from_config(config).get_heads())
        finally:
            engine.dispose()
        if current != expected:
            raise SystemExit("Database migration required. Back up the database, then run the migration command in the Docker guide.")

    host = os.environ.get("WOUNDSPLAT_BACKEND_HOST", "0.0.0.0")
    os.execvp("uvicorn", ["uvicorn", "main:app", "--host", host, "--port", "8000"])


if __name__ == "__main__":
    main()
