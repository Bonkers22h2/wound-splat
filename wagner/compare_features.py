"""Local, paired Wagner comparison on the archived ADPM folds."""
import argparse
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
import time

import numpy as np
from PIL import Image, ImageOps
import torch
from torch import nn
from torch.nn.functional import adaptive_avg_pool2d

from tissue.lib.data import IMAGE_SIZE
from tissue.lib.inference import EXTENDED_CLASS_NAMES, tissue_percentages
from tissue.segment_image import load_model

from . import GRADES
from .data import image_hashes, load_manifest, sha256, write_json
from .model import build_model, image_transform
from .train import default_config, environment, score_predictions, seed_everything


ROOT = Path(__file__).resolve().parents[1]
TISSUE_FEATURES = [*EXTENDED_CLASS_NAMES.values(), "wound_detected"]
VARIANTS = ("photo_only", "tissue_only", "photo_and_tissue")


def archived_folds(records, archive):
    """Load the recorded group assignments. Never derive new outer splits."""
    all_groups = {row["split_group"] for row in records}
    seen = set()
    if [fold["fold"] for fold in archive] != list(range(1, 6)):
        raise ValueError("Expected the five archived folds in order.")
    for fold in archive:
        test = set(fold["test_groups"])
        if not test or test & seen or not test <= all_groups:
            raise ValueError("Archived test groups are incomplete, repeated, or unknown.")
        if set(fold["train_groups"]) != all_groups - test:
            raise ValueError("Archived training groups are not the complement of test groups.")
        mask = np.array([row["split_group"] in test for row in records])
        if int(mask.sum()) != fold["test_files"] or int((~mask).sum()) != fold["train_files"]:
            raise ValueError("Archived file counts do not match the manifest.")
        seen.update(test)
        yield mask
    if seen != all_groups:
        raise ValueError("Archived folds omit groups.")


def overlap_audit(records, tissue_manifest, tissue_fold, checkpoint):
    """Screen ADPM against the exact training inventory of the fixed tissue checkpoint."""
    if sha256(checkpoint) != tissue_fold["sha256"]["checkpoint.pt"]:
        raise ValueError("Tissue checkpoint does not match the supplied fold.")
    training_names = set(tissue_fold["training_names"])
    training = [row for row in tissue_manifest["entries"] if row["name"] in training_names]
    if len(training) != len(training_names) or {row["name"] for row in training} != training_names:
        raise ValueError("Tissue inventory doesn't cover the full training fold.")
    hashes = []
    for row in training:
        path = ROOT / row["image"]
        if sha256(path) != row["image_sha256"]:
            raise ValueError("A tissue training image differs from its manifest.")
        with Image.open(path) as image:
            rgb = ImageOps.exif_transpose(image).convert("RGB")
            invariant, perceptual = image_hashes(rgb)
            resized, _ = image_hashes(rgb.resize((224, 224), Image.Resampling.BILINEAR))
        hashes.append((row["image_sha256"], {invariant, resized}, perceptual))
    matches = []
    for row in records:
        perceptual = int(row["perceptual_hash"], 16)
        exact = any(row["file_sha256"] == file_hash or row["invariant_sha256"] in pixels
                    for file_hash, pixels, _ in hashes)
        distance = min((perceptual ^ reference).bit_count() for _, _, reference in hashes)
        if exact or distance <= 4:
            matches.append({
                "path": row["path"], "split_group": row["split_group"], "exact": exact,
                "minimum_dhash_distance": distance,
            })
    return {
        "tissue_training_files_verified": len(training),
        "exact_adpm_matches": sum(row["exact"] for row in matches),
        "possible_adpm_matches": sum(not row["exact"] for row in matches),
        "excluded_split_groups": sorted({row["split_group"] for row in matches}),
        "matches": matches,
        "limitation": "Hashes can miss cropped or transformed matches and do not establish patient independence.",
    }


@torch.inference_mode()
def extract_features(records, root, checkpoint, device, batch_size):
    photo_model = build_model().features.to(device).eval()
    tissue_model = load_model(checkpoint, device)
    if tissue_model.tissue_num_classes != 5:
        raise ValueError("Expected the five-class tissue checkpoint.")
    normalize = tissue_model.tissue_normalization
    mean = np.asarray(normalize["mean"], dtype=np.float32)
    std = np.asarray(normalize["std"], dtype=np.float32)
    transform = image_transform()
    photo_rows, tissue_rows = [], []
    for start in range(0, len(records), batch_size):
        photos, tissue_inputs = [], []
        for row in records[start:start + batch_size]:
            with Image.open(BytesIO((root / row["path"]).read_bytes())) as image:
                rgb = ImageOps.exif_transpose(image).convert("RGB")
            photos.append(transform(rgb))
            # ADPM has image-level grades only. Apply the segmenter to the full frame.
            pixels = np.asarray(rgb.resize((IMAGE_SIZE, IMAGE_SIZE), Image.Resampling.BILINEAR),
                                dtype=np.float32)
            tissue_inputs.append(((pixels / 255.0 - mean) / std).transpose(2, 0, 1))
        photo = photo_model(torch.stack(photos).to(device))
        photo_rows.append(adaptive_avg_pool2d(photo, 1).flatten(1).cpu().numpy())
        predictions = tissue_model(torch.from_numpy(np.stack(tissue_inputs)).to(device))
        for mask in predictions.argmax(dim=1).cpu().numpy():
            percentages = tissue_percentages(mask, num_classes=5)
            tissue_rows.append([
                *((percentages or {}).get(name, 0) / 100.0 for name in TISSUE_FEATURES[:-1]),
                float(percentages is not None),
            ])
        done = start + len(photos)
        if done % 512 == 0 or done == len(records):
            print(f"Extracted photo and tissue features for {done}/{len(records)} images.", flush=True)
    return np.concatenate(photo_rows), np.asarray(tissue_rows, dtype=np.float32)


def fit_head(features, labels, train_rows, test_rows, records, config, seed):
    seed_everything(seed)
    # Preserve the earlier baseline's one exported variant per source group per epoch.
    grouped = {}
    for index in train_rows:
        grouped.setdefault(records[index]["image_group"], []).append(index)
    groups = [grouped[key] for key in sorted(grouped)]
    rng = np.random.default_rng(seed)
    train_features = features[train_rows]
    mean, scale = train_features.mean(axis=0), train_features.std(axis=0)
    scale = np.where(scale > 1e-6, scale, 1.0)
    normalized = torch.from_numpy((features - mean) / scale)
    target = torch.from_numpy(labels)
    model = nn.Linear(features.shape[1], len(GRADES))
    optimizer = torch.optim.AdamW(model.parameters(), lr=config["learning_rate"],
                                 weight_decay=config["weight_decay"])
    losses = []
    for _ in range(config["epochs"]):
        chosen = rng.permutation([rng.choice(group) for group in groups])
        total = 0.0
        for start in range(0, len(chosen), config["batch_size"]):
            batch = chosen[start:start + config["batch_size"]]
            optimizer.zero_grad(set_to_none=True)
            loss = nn.functional.cross_entropy(model(normalized[batch]), target[batch])
            loss.backward()
            optimizer.step()
            total += loss.item() * len(batch)
        losses.append(total / len(chosen))
    with torch.inference_mode():
        scores = model(normalized[test_rows]).softmax(dim=1).tolist()
    checkpoint = {
        "state_dict": model.state_dict(), "mean": torch.from_numpy(mean),
        "scale": torch.from_numpy(scale), "grades": list(GRADES),
    }
    return scores, checkpoint, losses


def compare(records, folds, features, included, config, output):
    output.mkdir()
    labels = np.asarray([row["grade"] - 1 for row in records], dtype=np.int64)
    predictions = {variant: [] for variant in VARIANTS}
    fold_results = []
    for number, mask in enumerate(folds, start=1):
        train_rows = np.flatnonzero(included & ~mask)
        test_rows = np.flatnonzero(included & mask)
        if len(set(labels[train_rows])) != 4 or len(set(labels[test_rows])) != 4:
            raise ValueError(f"Fold {number} is missing a grade.")
        summary = {"fold": number, "train_files": len(train_rows), "test_files": len(test_rows),
                   "test_image_groups": len({records[i]["image_group"] for i in test_rows})}
        for variant, values in features.items():
            scores, checkpoint, losses = fit_head(values, labels, train_rows, test_rows,
                                                   records, config, config["seed"] + number)
            rows = [{**records[i], "scores": score, "fold": number}
                    for i, score in zip(test_rows, scores, strict=True)]
            predictions[variant].extend(rows)
            summary[variant] = score_predictions(rows)["image_groups"]
            summary[variant]["training_loss"] = losses
            torch.save(checkpoint, output / f"fold-{number}-{variant}.pt")
        fold_results.append(summary)
        write_json(output / "fold_metrics.json", fold_results)
        print(f"{output.name}: trained all three variants for fold {number}/5.", flush=True)
    results = {}
    for variant, rows in predictions.items():
        if len(rows) != included.sum() or len({row["path"] for row in rows}) != len(rows):
            raise ValueError("Incomplete or duplicated evaluation coverage.")
        scored = score_predictions(rows)
        results[variant] = {key: scored[key] for key in ("image_groups", "files")}
        write_json(output / f"{variant}-group-predictions.json", scored["group_predictions"])
    write_json(output / "results.json", results)
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("manifest", "folds", "checkpoint", "tissue-manifest", "tissue-fold", "output"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    parser.add_argument("--device", default="cuda")
    parser.add_argument("--feature-batch-size", type=int, default=8)
    args = parser.parse_args()
    if args.feature_batch_size < 1:
        parser.error("--feature-batch-size must be positive")
    torch.set_num_threads(2)
    started = time.monotonic()
    manifest = load_manifest(args.manifest)
    records = manifest["records"]
    folds = list(archived_folds(records, json.loads(args.folds.read_text(encoding="utf-8"))))
    output = args.output
    output.mkdir(parents=True, exist_ok=False)
    config = default_config()
    device = torch.device(args.device)
    metadata = {
        "status": "running", "dataset_fingerprint": manifest["fingerprint"],
        "input_sha256": {arg: sha256(getattr(args, arg)) for arg in (
            "manifest", "folds", "checkpoint", "tissue_manifest", "tissue_fold")},
        "environment": environment(device), "head_config": config, "tissue_features": TISSUE_FEATURES,
        "grade_counts": dict(Counter(row["grade"] for row in records)),
    }
    write_json(output / "run.json", metadata)
    audit = overlap_audit(records, json.loads(args.tissue_manifest.read_text(encoding="utf-8")),
                          json.loads(args.tissue_fold.read_text(encoding="utf-8")), args.checkpoint)
    write_json(output / "overlap_audit.json", audit)
    blocked = set(audit["excluded_split_groups"])
    print(f"Overlap screen flagged {len(blocked)} split groups.", flush=True)
    photo, tissue = extract_features(records, Path(manifest["root"]), args.checkpoint,
                                     device, args.feature_batch_size)
    np.savez_compressed(output / "features.npz", photo=photo, tissue=tissue)
    features = dict(zip(VARIANTS, (photo, tissue, np.concatenate((photo, tissue), axis=1)), strict=True))
    selected = np.array([row["split_group"] not in blocked for row in records])
    compare(records, folds, features, selected, config, output / "overlap-screened")
    if blocked:
        compare(records, folds, features, np.ones(len(records), dtype=bool), config, output / "all-adpm")
    metadata.update(status="completed", seconds=time.monotonic() - started,
                    images_with_no_tissue_detected=int((tissue[:, -1] == 0).sum()),
                    primary_files=int(selected.sum()), primary_image_groups=len({
                        row["image_group"] for row, include in zip(records, selected, strict=True) if include}))
    write_json(output / "run.json", metadata)


if __name__ == "__main__":
    main()
