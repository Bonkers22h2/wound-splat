from __future__ import annotations

import hashlib
from pathlib import Path


CONTRACT_VERSION = "tissue-segmentation-v1"
CHUNK_SIZE = 1024 * 1024


def checkpoint_trace(checkpoint_path: str | Path) -> dict[str, str]:
    checkpoint = Path(checkpoint_path)
    digest = hashlib.sha256()

    with checkpoint.open("rb") as checkpoint_file:
        for chunk in iter(lambda: checkpoint_file.read(CHUNK_SIZE), b""):
            digest.update(chunk)

    return {
        "checkpoint_filename": checkpoint.name,
        "checkpoint_sha256": digest.hexdigest(),
        "contract_version": CONTRACT_VERSION,
    }