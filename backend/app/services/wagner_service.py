"""Run the optional Wagner estimator in the existing tissue environment."""

import json
import os
from pathlib import Path
import subprocess

from app.paths import PROJECT_ROOT
from app.services.tissue_service import TIMEOUT_SECONDS, tissue_python


def model_paths():
    return (
        Path(os.getenv("WAGNER_CHECKPOINT") or PROJECT_ROOT / "data/wagner/adpm-grade23-v1/app-checkpoint.pt"),
        Path(os.getenv("WAGNER_TISSUE_CHECKPOINT") or PROJECT_ROOT /
             "experiments/tissue_necrosis_209_vs_batch03/expanded_fold5/checkpoint.pt"),
    )


def estimate_available():
    return tissue_python().is_file() and all(path.is_file() for path in model_paths())


def estimate(frame):
    checkpoint, tissue = model_paths()
    result = subprocess.run([
        str(tissue_python()), "-m", "wagner.inference", "--image", str(frame),
        "--checkpoint", str(checkpoint.resolve()), "--tissue-checkpoint", str(tissue.resolve()),
    ], cwd=PROJECT_ROOT, capture_output=True, text=True, timeout=TIMEOUT_SECONDS, check=True)
    payload = json.loads(result.stdout)
    if not isinstance(payload, dict):
        raise ValueError("Unexpected Wagner model output.")
    grade, model = payload["grade"], payload["model"]
    if grade is not None and (type(grade) is not int or not 1 <= grade <= 4):
        raise ValueError("Unexpected estimated Wagner grade.")
    if not isinstance(model, str) or not model or len(model) > 100:
        raise ValueError("Missing Wagner model identifier.")
    return grade, model
