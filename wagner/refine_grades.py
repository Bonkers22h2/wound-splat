"""Compare wound-region features and a focused Grade 2/3 training loss offline."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import time

import numpy as np
from PIL import Image, ImageOps
import torch
from torch import nn
from torch.nn.functional import adaptive_avg_pool2d, cross_entropy

from tissue.lib.data import IMAGE_SIZE
from tissue.lib.inference import MIN_WOUND_FRACTION
from tissue.segment_image import load_model

from .compare_features import archived_folds
from .data import load_manifest, sha256, write_json
from .model import build_model, image_transform
from .train import default_config, score_predictions, seed_everything


def wound_region(image, mask):
    """Use the detected region with surrounding skin. Keep the full image as fallback."""
    y, x = np.nonzero(mask)
    if len(x) < MIN_WOUND_FRACTION * mask.size:
        return image
    left, right = np.quantile(x, (0.05, 0.95))
    top, bottom = np.quantile(y, (0.05, 0.95))
    side = max(1, right - left, bottom - top) * 1.5
    center_x, center_y = (left + right) / 2, (top + bottom) / 2
    width, height = image.size
    mask_height, mask_width = mask.shape
    box = (
        max(0, int((center_x - side / 2) * width / mask_width)),
        max(0, int((center_y - side / 2) * height / mask_height)),
        min(width, int(np.ceil((center_x + side / 2 + 1) * width / mask_width))),
        min(height, int(np.ceil((center_y + side / 2 + 1) * height / mask_height))),
    )
    return image.crop(box)


@torch.inference_mode()
def extract_regions(records, root, checkpoint, device, batch_size):
    photo_model = build_model().features.to(device).eval()
    tissue_model = load_model(checkpoint, device)
    stats = tissue_model.tissue_normalization
    mean = np.asarray(stats["mean"], dtype=np.float32)
    std = np.asarray(stats["std"], dtype=np.float32)
    transform = image_transform()
    batches = []
    for start in range(0, len(records), batch_size):
        images = []
        for record in records[start:start + batch_size]:
            with Image.open(root / record["path"]) as source:
                images.append(ImageOps.exif_transpose(source).convert("RGB"))
        pixels = np.stack([np.asarray(image.resize((IMAGE_SIZE, IMAGE_SIZE), Image.Resampling.BILINEAR),
                                     dtype=np.float32) for image in images])
        inputs = ((pixels / 255.0 - mean) / std).transpose(0, 3, 1, 2)
        masks = tissue_model(torch.from_numpy(inputs).to(device)).argmax(dim=1).cpu().numpy()
        crops = [transform(wound_region(image, mask)) for image, mask in zip(images, masks, strict=True)]
        features = photo_model(torch.stack(crops).to(device))
        batches.append(adaptive_avg_pool2d(features, 1).flatten(1).cpu().numpy())
        done = start + len(images)
        if done % 1024 == 0 or done == len(records):
            print(f"Extracted wound-region features for {done}/{len(records)} images.", flush=True)
    return np.concatenate(batches)


def focused_loss(logits, grades, weight):
    loss = cross_entropy(logits, grades, label_smoothing=0.05)
    if weight:
        middle = (grades == 1) | (grades == 2)
        if middle.any():
            loss = loss + weight * cross_entropy(logits[middle, 1:3], grades[middle] - 1)
    return loss


def fit(features, labels, records, train, test, seed, pair_weight):
    seed_everything(seed)
    random = np.random.default_rng(seed)
    groups = defaultdict(list)
    for index in train:
        groups[records[index]["image_group"]].append(index)
    groups = [groups[key] for key in sorted(groups)]
    mean = features[train].mean(axis=0)
    scale = features[train].std(axis=0)
    scale = np.where(scale > 1e-6, scale, 1.0)
    x = torch.from_numpy((features - mean) / scale)
    y = torch.from_numpy(labels)
    model = nn.Sequential(nn.Dropout(0.25), nn.Linear(features.shape[1], 128),
                          nn.GELU(), nn.Dropout(0.35), nn.Linear(128, 4))
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.0005, weight_decay=0.02)
    history = []
    for _ in range(25):
        model.train()
        indices = random.permutation([random.choice(group) for group in groups])
        loss_sum = 0.0
        for start in range(0, len(indices), 32):
            batch = indices[start:start + 32]
            optimizer.zero_grad(set_to_none=True)
            loss = focused_loss(model(x[batch]), y[batch], pair_weight)
            if not torch.isfinite(loss):
                raise ValueError("Training encountered nonfinite loss.")
            loss.backward()
            optimizer.step()
            loss_sum += loss.item() * len(batch)
        history.append(loss_sum / len(indices))
    model.eval()
    with torch.inference_mode():
        scores = model(x[test]).softmax(dim=1).tolist()
    return scores, history, {
        "state_dict": model.state_dict(), "mean": torch.from_numpy(mean),
        "scale": torch.from_numpy(scale), "pair_weight": pair_weight,
    }


def group_metrics(scored):
    metrics = scored["image_groups"]
    matrix = metrics["confusion_matrix"]
    metrics["grade_2_3_mean_recall"] = np.mean([metrics["per_grade"][grade]["recall"] for grade in ("2", "3")]).item()
    metrics["grade_2_as_3"] = matrix[1][2]
    metrics["grade_3_as_2"] = matrix[2][1]
    metrics["grade_3_as_1_or_2"] = matrix[2][0] + matrix[2][1]
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("baseline", "manifest", "folds", "checkpoint", "output"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    parser.add_argument("--device", default="cuda")
    parser.add_argument("--batch-size", type=int, default=8)
    args = parser.parse_args()
    if args.batch_size < 1:
        parser.error("--batch-size must be positive")
    started = time.monotonic()
    torch.set_num_threads(2)
    read = lambda path: json.loads(path.read_text(encoding="utf-8"))
    old = read(args.baseline / "run.json")
    recorded_hashes = {key: sha256(getattr(args, key)) for key in ("manifest", "folds", "checkpoint")}
    if old["status"] != "completed" or any(old["input_sha256"][key] != value
                                            for key, value in recorded_hashes.items()):
        raise ValueError("Inputs do not match the completed comparison.")
    manifest = load_manifest(args.manifest)
    records = manifest["records"]
    folds = list(archived_folds(records, read(args.folds)))
    blocked = set(read(args.baseline / "overlap_audit.json")["excluded_split_groups"])
    included = np.array([row["split_group"] not in blocked for row in records])
    labels = np.array([row["grade"] - 1 for row in records], dtype=np.int64)
    with np.load(args.baseline / "features.npz", allow_pickle=False) as cached:
        photo, tissue = cached["photo"], cached["tissue"]
    if photo.shape != (len(records), 1280) or tissue.shape != (len(records), 5):
        raise ValueError("Cached feature shapes do not match the annotated images.")
    args.output.mkdir(parents=True, exist_ok=False)
    regions = extract_regions(records, Path(manifest["root"]), args.checkpoint,
                              torch.device(args.device), args.batch_size)
    np.save(args.output / "region_features.npy", regions, allow_pickle=False)
    whole = np.concatenate((photo, tissue), axis=1)
    both = np.concatenate((photo, regions, tissue), axis=1)
    variants = {
        "nonlinear_whole_photo_and_tissue": (whole, 0.0),
        "whole_and_region_photo_and_tissue": (both, 0.0),
        "whole_and_region_with_grade_2_3_loss": (both, 0.35),
    }
    predictions = {name: [] for name in variants}
    fold_metrics = []
    for fold, held_out in enumerate(folds, start=1):
        train = np.flatnonzero(included & ~held_out)
        test = np.flatnonzero(included & held_out)
        summary = {"fold": fold}
        for name, (features, pair_weight) in variants.items():
            scores, history, checkpoint = fit(features, labels, records, train, test,
                                              default_config()["seed"] + fold, pair_weight)
            rows = [{**records[i], "scores": score, "fold": fold}
                    for i, score in zip(test, scores, strict=True)]
            predictions[name].extend(rows)
            summary[name] = group_metrics(score_predictions(rows))
            summary[name]["training_loss"] = history
            torch.save(checkpoint, args.output / f"fold-{fold}-{name}.pt")
        fold_metrics.append(summary)
        write_json(args.output / "fold_metrics.json", fold_metrics)
        print(f"Completed refinement fold {fold}/5.", flush=True)
    expected_group_ids = {row["image_group"] for row, include in zip(records, included, strict=True) if include}
    previous = read(args.baseline / "overlap-screened" / "photo_and_tissue-group-predictions.json")
    if {row["image_group"] for row in previous} != expected_group_ids:
        raise ValueError("Baseline predictions do not match the screened group set.")
    baseline = read(args.baseline / "overlap-screened" / "results.json")["photo_and_tissue"]
    results = {"baseline_linear_photo_and_tissue": group_metrics(baseline)}
    for name, rows in predictions.items():
        if len(rows) != included.sum() or len({row["path"] for row in rows}) != len(rows):
            raise ValueError("Incomplete or duplicated held-out coverage.")
        scored = score_predictions(rows)
        if {row["image_group"] for row in scored["group_predictions"]} != expected_group_ids:
            raise ValueError("Candidate did not evaluate the baseline groups.")
        write_json(args.output / f"{name}-group-predictions.json", scored["group_predictions"])
        results[name] = group_metrics(scored)
    write_json(args.output / "results.json", {
        "status": "complete_exploratory", "inputs_sha256": recorded_hashes,
        "source_sha256": sha256(Path(__file__)), "seconds": time.monotonic() - started,
        "evaluated_groups": len(expected_group_ids), "variants": results,
    })


if __name__ == "__main__":
    main()
