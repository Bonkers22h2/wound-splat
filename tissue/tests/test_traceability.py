import hashlib

import pytest

from tissue.lib.traceability import checkpoint_trace


def test_checkpoint_trace_uses_basename_and_sha256(tmp_path):
    checkpoint = tmp_path / "model.pt"
    checkpoint.write_bytes(b"known checkpoint bytes")

    trace = checkpoint_trace(checkpoint)

    assert trace["checkpoint_filename"] == "model.pt"
    assert trace["checkpoint_sha256"] == hashlib.sha256(
        checkpoint.read_bytes()
    ).hexdigest()
    assert trace["contract_version"] == "tissue-segmentation-v1"


def test_checkpoint_trace_raises_when_checkpoint_is_missing(tmp_path):
    with pytest.raises(OSError):
        checkpoint_trace(tmp_path / "missing-model.pt")