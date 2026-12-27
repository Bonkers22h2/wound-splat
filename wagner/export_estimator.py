"""Refit the selected research recipe on all screened ADPM groups for local inference."""
import argparse
import json
from pathlib import Path

import numpy as np
import torch

from . import GRADES
from .data import load_manifest, sha256
from .inference import FEATURE_COUNT, MODEL_ID
from .model import build_model
from .refine_grades import fit
from .train import default_config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "baseline", "refinement", "output"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Choose a new checkpoint output path.")
    torch.set_num_threads(2)
    manifest = load_manifest(args.manifest)
    records = manifest["records"]
    baseline = json.loads((args.baseline / "run.json").read_text(encoding="utf-8"))
    refinement = json.loads((args.refinement / "results.json").read_text(encoding="utf-8"))
    if (baseline["input_sha256"]["manifest"] != sha256(args.manifest)
            or refinement["status"] != "complete_exploratory"
            or any(baseline["input_sha256"][key] != digest
                   for key, digest in refinement["inputs_sha256"].items())):
        raise ValueError("Inputs do not match the completed comparison.")
    blocked = set(json.loads((args.baseline / "overlap_audit.json").read_text(
        encoding="utf-8"))["excluded_split_groups"])
    included = np.flatnonzero([row["split_group"] not in blocked for row in records])
    labels = np.asarray([row["grade"] - 1 for row in records], dtype=np.int64)
    with np.load(args.baseline / "features.npz", allow_pickle=False) as cache:
        regions = np.load(args.refinement / "region_features.npy", allow_pickle=False)
        features = np.concatenate((cache["photo"], regions, cache["tissue"]), axis=1)
    if features.shape != (len(records), FEATURE_COUNT) or not np.isfinite(features).all():
        raise ValueError("Invalid estimator inputs.")
    _, _, head = fit(features, labels, records, included, np.array([], dtype=int),
                     default_config()["seed"], pair_weight=0.35)
    torch.save({
        **head,
        "model_id": MODEL_ID,
        "grades": list(GRADES),
        "tissue_sha256": baseline["input_sha256"]["checkpoint"],
        "dataset_fingerprint": manifest["fingerprint"],
        "training_files": len(included),
        "photo_backbone": build_model().features.state_dict(),
    }, args.output)
    print(f"Exported {MODEL_ID}, sha256={sha256(args.output)}")


if __name__ == "__main__":
    main()
