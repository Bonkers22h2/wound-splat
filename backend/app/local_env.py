"""Load the repository's development settings before reading app configuration."""

import os
from pathlib import Path

from dotenv import load_dotenv


def load_local_env() -> None:
    if os.getenv("APP_ENV", "development").strip().lower() != "development":
        return
    env_file = Path(__file__).resolve().parents[2] / ".env"
    load_dotenv(env_file, override=False)
