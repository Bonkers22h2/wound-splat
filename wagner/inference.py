"""Offline photo-based Wagner estimate using a locally provisioned checkpoint."""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps
import torch
from torch import nn
from torch.nn.functional import adaptive_avg_pool2d

from tissue.lib.data import IMAGE_SIZE
from tissue.lib.inference import EXTENDED_CLASS_NAMES, MIN_WOUND_FRACTION, tissue_percentages
from tissue.lib.traceability import checkpoint_trace
from tissue.segment_image import load_model

from . import GRADES
from .model import build_model, image_transform


MODEL_ID = "adpm-batch3-focused-v1"
FEATURE_COUNT = 2565


def build_head(feature_count):
    return nn.Sequential(nn.Dropout(0.25), nn.Linear(feature_count, 128),
                         nn.GELU(), nn.Dropout(0.35), nn.Linear(128, len(GRADES)))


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
def predict(image_path, checkpoint, tissue_checkpoint):
    bundle = torch.load(checkpoint, map_location="cpu", weights_only=True)
    if bundle["model_id"] != MODEL_ID or bundle["grades"] != list(GRADES):
        raise ValueError("Unsupported Wagner model bundle.")
    if checkpoint_trace(tissue_checkpoint)["checkpoint_sha256"] != bundle["tissue_sha256"]:
        raise ValueError("Wagner model requires its matching tissue checkpoint.")
    tissue_model = load_model(tissue_checkpoint, "cpu")
    with Image.open(image_path) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
    stats = tissue_model.tissue_normalization
    mean = np.asarray(stats["mean"], dtype=np.float32)
    std = np.asarray(stats["std"], dtype=np.float32)
    pixels = np.asarray(image.resize((IMAGE_SIZE, IMAGE_SIZE), Image.Resampling.BILINEAR),
                        dtype=np.float32)
    inputs = torch.from_numpy(((pixels / 255.0 - mean) / std).transpose(2, 0, 1)[None])
    mask = tissue_model(inputs).argmax(dim=1)[0].numpy()
    percentages = tissue_percentages(mask, num_classes=5)
    if percentages is None:
        return {"grade": None, "model": MODEL_ID, "necrosis_eschar_percent": None}

    features_model = build_model(pretrained=False).features.eval()
    features_model.load_state_dict(bundle["photo_backbone"])
    transform = image_transform()
    photos = torch.stack([transform(image), transform(wound_region(image, mask))])
    embedding = adaptive_avg_pool2d(features_model(photos), 1).flatten()
    tissue = torch.tensor([*(percentages[name] / 100.0
                             for name in EXTENDED_CLASS_NAMES.values()), 1.0])
    features = torch.cat((embedding, tissue))
    head = build_head(FEATURE_COUNT).eval()
    head.load_state_dict(bundle["state_dict"])
    logits = head((features - bundle["mean"]) / bundle["scale"])
    if not torch.isfinite(logits).all():
        raise ValueError("Wagner model returned invalid scores.")
    return {
        "grade": GRADES[logits.argmax().item()],
        "model": MODEL_ID,
        "necrosis_eschar_percent": percentages["necrosis_eschar"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("image", "checkpoint", "tissue-checkpoint"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()
    torch.set_num_threads(2)
    print(json.dumps(predict(args.image, args.checkpoint, args.tissue_checkpoint)))


if __name__ == "__main__":
    main()
