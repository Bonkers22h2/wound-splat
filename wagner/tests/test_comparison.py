import numpy as np
import pytest
import torch

from wagner.compare_features import archived_folds, fit_head


def test_archived_groups_remain_intact_and_are_evaluated_once():
    groups = [f"group-{number}" for number in range(5)]
    records = [{"split_group": group} for group in groups for _ in range(2)]
    folds = [{"fold": number, "test_groups": [group],
              "train_groups": [other for other in groups if other != group],
              "test_files": 2, "train_files": 8}
             for number, group in enumerate(groups, start=1)]
    masks = list(archived_folds(records, folds))
    assert np.array_equal(np.sum(masks, axis=0), np.ones(10))
    for index, mask in enumerate(masks):
        assert np.flatnonzero(mask).tolist() == [2 * index, 2 * index + 1]
    folds[-1].update(test_groups=folds[0]["test_groups"], train_groups=folds[0]["train_groups"])
    with pytest.raises(ValueError, match="repeated"):
        list(archived_folds(records, folds))


def test_held_out_features_do_not_change_fitted_head_or_normalization():
    torch.set_num_threads(2)
    values = np.arange(12, dtype=np.float32).reshape(6, 2)
    labels = np.array([0, 1, 2, 3, 0, 1])
    records = [{"image_group": str(index)} for index in range(len(labels))]
    train, test = np.arange(4), np.arange(4, 6)
    config = {"batch_size": 2, "epochs": 2, "learning_rate": 0.001, "weight_decay": 0.0001}
    _, first, _ = fit_head(values, labels, train, test, records, config, 42)
    values[test] += 1000
    _, second, _ = fit_head(values, labels, train, test, records, config, 42)
    assert torch.equal(first["mean"], second["mean"])
    assert torch.equal(first["scale"], second["scale"])
    for key in first["state_dict"]:
        assert torch.equal(first["state_dict"][key], second["state_dict"][key])
