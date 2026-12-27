import numpy as np
from PIL import Image
import pytest
import torch

from wagner.refine_grades import focused_loss, wound_region


def test_region_keeps_context_and_falls_back_when_mask_has_too_little_tissue():
    image = Image.new("RGB", (224, 224))
    mask = np.zeros((256, 256), dtype=np.uint8)
    assert wound_region(image, mask) is image
    mask[90:160, 90:160] = 4
    crop = wound_region(image, mask)
    assert 70 < crop.width < image.width
    assert crop.width == crop.height


def test_focused_loss_adds_a_term_for_middle_grades_only():
    logits = torch.tensor([[0.0, 1.0, 2.0, 0.0], [2.0, 0.0, 0.0, 1.0]], requires_grad=True)
    grades = torch.tensor([1, 0])
    basic = focused_loss(logits, grades, 0.0)
    focused = focused_loss(logits, grades, 0.35)
    assert (focused - basic).item() == pytest.approx(
        0.35 * torch.nn.functional.cross_entropy(logits[:1, 1:3], torch.tensor([0])).item()
    )
    assert focused_loss(logits[1:], grades[1:], 0.35).item() == pytest.approx(
        focused_loss(logits[1:], grades[1:], 0.0).item()
    )
    focused.backward()
    assert torch.isfinite(logits.grad).all()
