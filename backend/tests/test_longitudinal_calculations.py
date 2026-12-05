"""Unit tests for pure longitudinal calculation, statistics, and trend logic.

Verifies exact arithmetic, calibration gating, missing/invalid measurement
handling, tissue shifts, and non-diagnostic wording invariants without needing
a database.
"""
from datetime import datetime, timedelta
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.longitudinal_service import (  # noqa: E402
    build_chart_series,
    build_tissue_history,
    classify_frame_registration,
    classify_geometric_trend,
    clean_non_negative,
    compare_assessments,
    compute_metric_delta,
    compute_metric_statistics,
    normalize_wound_fraction_percent,
)

# Forbidden clinical diagnosis / command / healing-prediction wording.
FORBIDDEN_WORDS = [
    "diagnosed",
    "infection detected",
    "predicted to heal",
    "will heal",
    "immediate referral",
    "strongly advised",
    "must ",
]


def _make_record(
    scan_id: str,
    visit_number: int,
    day_offset: int,
    *,
    area: float | None = 10.0,
    volume: float | None = 5.0,
    depth: float | None = 6.0,
    width: float | None = 4.0,
    height: float | None = 3.0,
    calibrated: bool = True,
    alignment: str = "aligned",
    complete: bool = True,
    tissue: dict | None = None,
):
    base = datetime(2026, 10, 14, 9, 0, 0)
    dt = base + timedelta(days=day_offset)
    measurements = None
    if any(v is not None for v in (area, volume, depth, width, height)):
        measurements = {
            "surface_area_cm2": area,
            "volume_cm3": volume,
            "max_depth_mm": depth,
            "width_cm": width,
            "height_cm": height,
        }
    return {
        "scan_id": scan_id,
        "wound_id": "w-1",
        "patient_id": "p-1",
        "visit_number": visit_number,
        "visit_label": f"Visit {visit_number}",
        "offset_label": "Baseline" if visit_number == 1 else f"+{day_offset} Days",
        "days_since_baseline": float(day_offset),
        "assessment_date": dt.isoformat() + "+00:00",
        "status": "rendered" if complete else "processing",
        "scale_calibrated": calibrated,
        "calibration_status": "calibrated" if calibrated else "uncalibrated",
        "alignment_status": alignment,
        "measurement_mode": "geometry",
        "is_complete": complete,
        "has_measurements": measurements is not None,
        "has_tissue": bool(tissue and tissue.get("usable", True)),
        "measurements": measurements,
        "tissue": tissue,
    }


def test_clean_non_negative_rejects_missing_negative_bool_and_non_finite():
    assert clean_non_negative(None) is None
    assert clean_non_negative(-0.1) is None
    assert clean_non_negative(float("nan")) is None
    assert clean_non_negative(float("inf")) is None
    assert clean_non_negative(True) is None
    assert clean_non_negative(0.0) == 0.0
    assert clean_non_negative(14.82) == 14.82


def test_compute_metric_delta_exact_values_and_zero_baseline_safety():
    delta = compute_metric_delta(14.82, 12.18, delta_days=14.0, decimals=2)
    assert delta["absolute_change"] == -2.64
    assert delta["percent_change"] == -17.8
    assert delta["change_per_week"] == round((-2.64 / 14.0) * 7.0, 3)
    assert delta["direction"] == "decreased"

    zero_base = compute_metric_delta(0.0, 2.5, delta_days=7.0, decimals=2)
    assert zero_base["absolute_change"] == 2.5
    assert zero_base["percent_change"] is None
    assert zero_base["direction"] == "increased"

    missing = compute_metric_delta(10.0, None, delta_days=7.0)
    assert missing["absolute_change"] is None
    assert missing["percent_change"] is None
    assert missing["direction"] == "unavailable"


def test_trend_classification_respects_stability_band_and_mixed_directions():
    # Within +/-2.0% -> minimal geometric change (stable)
    stable_deltas = {
        "surface_area_cm2": compute_metric_delta(10.0, 9.9),
        "volume_cm3": compute_metric_delta(5.0, 5.05),
        "max_depth_mm": compute_metric_delta(6.0, 5.95),
    }
    assert classify_geometric_trend(stable_deltas)["code"] == "stable"

    # Mixed (area decreased, depth increased) -> mixed
    mixed_deltas = {
        "surface_area_cm2": compute_metric_delta(10.0, 8.0),
        "volume_cm3": compute_metric_delta(5.0, 4.95),
        "max_depth_mm": compute_metric_delta(6.0, 7.2),
    }
    assert classify_geometric_trend(mixed_deltas)["code"] == "mixed"

    # All decreasing -> decreasing
    dec_deltas = {
        "surface_area_cm2": compute_metric_delta(14.82, 12.18),
        "volume_cm3": compute_metric_delta(6.48, 4.92),
        "max_depth_mm": compute_metric_delta(7.1, 5.9),
    }
    assert classify_geometric_trend(dec_deltas)["code"] == "decreasing"

    # All increasing -> increasing
    inc_deltas = {
        "surface_area_cm2": compute_metric_delta(10.0, 12.0),
        "volume_cm3": compute_metric_delta(4.0, 5.2),
        "max_depth_mm": compute_metric_delta(5.0, 6.1),
    }
    assert classify_geometric_trend(inc_deltas)["code"] == "increasing"

    # Same visit -> same_assessment
    assert classify_geometric_trend(dec_deltas, same_scan=True)["code"] == "same_assessment"


def test_statistics_exclude_uncalibrated_and_incomplete_by_default():
    v1 = _make_record("s1", 1, 0, area=14.0, volume=6.0, depth=7.0, calibrated=True)
    v2 = _make_record("s2", 2, 7, area=10.0, volume=4.0, depth=5.0, calibrated=True)
    # Uncalibrated outlier should NOT skew default calibrated_only physical averages
    v3 = _make_record("s3", 3, 14, area=99.0, volume=50.0, depth=30.0, calibrated=False)
    v4 = _make_record("s4", 4, 21, area=None, volume=None, depth=None, calibrated=True, complete=False)

    summary = compute_metric_statistics([v1, v2, v3, v4], include_uncalibrated=False)
    assert summary["metric_basis"] == "calibrated_only"
    assert summary["includes_uncalibrated"] is False
    assert summary["counts"]["calibrated_assessments"] == 2
    assert summary["counts"]["uncalibrated_complete_assessments"] == 1
    assert summary["counts"]["incomplete_assessments"] == 1

    area_stats = summary["metrics"]["surface_area_cm2"]
    assert area_stats["initial"]["value"] == 14.0
    assert area_stats["latest"]["value"] == 10.0
    assert area_stats["average"] == 12.0
    assert area_stats["largest"]["value"] == 14.0
    assert area_stats["smallest"]["value"] == 10.0
    assert any("uncalibrated" in c.lower() for c in summary["caveats"])

    # Physical-unit summaries must not mix arbitrary reconstruction scales.
    opted_in = compute_metric_statistics([v1, v2, v3, v4], include_uncalibrated=True)
    assert opted_in["includes_uncalibrated"] is False
    assert opted_in["metrics"]["surface_area_cm2"]["largest"]["value"] == 14.0


def test_compare_assessments_flags_uncalibrated_and_computes_tissue_shifts():
    t1 = {"granulation_percent": 38.0, "fibrin_percent": 42.0, "callus_percent": 20.0,
          "wound_fraction_of_box": 0.24, "wound_fraction_percent": 24.0, "no_wound_detected": False, "usable": True}
    t2 = {"granulation_percent": 49.0, "fibrin_percent": 34.0, "callus_percent": 17.0,
          "wound_fraction_of_box": 0.21, "wound_fraction_percent": 21.0, "no_wound_detected": False, "usable": True}

    v1 = _make_record("s1", 1, 0, area=14.82, volume=6.48, depth=7.1, calibrated=True, tissue=t1)
    v2 = _make_record("s2", 2, 7, area=13.64, volume=5.71, depth=6.6, calibrated=False, tissue=t2)

    result = compare_assessments(v1, v2)
    assert result["comparable_scale"] is False
    assert result["scale_caveat"] is True
    assert any("uncalibrated" in c.lower() for c in result["caveats"])
    assert result["tissue_comparison"]["available"] is True
    assert result["tissue_comparison"]["shifts"]["granulation_percent"]["percentage_point_change"] == 11.0
    assert result["tissue_comparison"]["shifts"]["fibrin_percent"]["percentage_point_change"] == -8.0

    # No diagnostic or command phrasing anywhere in labels, caveats, or disclaimer
    combined = " ".join([result["trend"]["label"], result["disclaimer"], *result["caveats"]]).lower()
    assert not any(w in combined for w in FORBIDDEN_WORDS)


def test_tissue_history_and_chart_series_helpers():
    t1 = {"granulation_percent": 40.0, "fibrin_percent": 40.0, "callus_percent": 20.0,
          "wound_fraction_of_box": 0.25, "wound_fraction_percent": 25.0, "no_wound_detected": False, "usable": True}
    t2 = {"granulation_percent": None, "fibrin_percent": None, "callus_percent": None,
          "wound_fraction_of_box": 0.005, "wound_fraction_percent": 0.5, "no_wound_detected": True, "usable": False}
    v1 = _make_record("s1", 1, 0, tissue=t1)
    v2 = _make_record("s2", 2, 7, tissue=t2)

    tissue_hist = build_tissue_history([v1, v2])
    assert tissue_hist["assessments_with_tissue"] == 1
    assert tissue_hist["averages"]["granulation_percent"] == 40.0
    assert tissue_hist["baseline_to_latest_shifts"] is None  # only 1 usable visit

    charts = build_chart_series([v1, v2])
    assert len(charts["points"]) == 2
    assert len(charts["series"]["surface_area_cm2"]) == 2
    assert charts["tissue_series"][0]["granulation_percent"] == 40.0
    assert charts["tissue_series"][1]["granulation_percent"] is None


@pytest.mark.parametrize("rate,expected", [(92.5, "good"), (80.0, "good"), (65.0, "moderate"), (49.9, "poor"), (None, "poor")])
def test_classify_frame_registration_thresholds(rate, expected):
    assert classify_frame_registration(rate) == expected


def test_normalize_wound_fraction_percent():
    assert normalize_wound_fraction_percent(0.24) == 24.0
    assert normalize_wound_fraction_percent(24.0) == 24.0
    assert normalize_wound_fraction_percent(-1.0) is None
    assert normalize_wound_fraction_percent(None) is None


def test_uncalibrated_and_withheld_values_never_enter_physical_comparisons_or_charts():
    valid = _make_record('valid', 1, 0)
    for invalid in [_make_record('uncalibrated', 2, 7, calibrated=False),
                    {**_make_record('withheld', 2, 7), 'measurement_status': 'boundary_review_required'}]:
        comparison = compare_assessments(valid, invalid)
        assert comparison['geometric_changes']['volume_cm3']['comparison'] is None
        assert comparison['geometric_changes']['volume_cm3']['absolute_change'] is None
        assert build_chart_series([invalid])['series']['volume_cm3'][0]['value'] is None
        assert compute_metric_statistics([invalid], include_uncalibrated=True)['metrics']['volume_cm3']['average'] is None


def test_withheld_measurements_are_not_counted_as_eligible_visits():
    withheld = {**_make_record('withheld', 1, 0), 'measurement_status': 'boundary_review_required'}
    assert compute_metric_statistics([withheld])['counts']['eligible_for_summary'] == 0


def test_frame_registration_does_not_establish_cross_visit_alignment():
    from app.models.db import Scan, ScanStatus
    from app.services.longitudinal_service import build_assessment_record
    records = []
    for index in (1, 2):
        scan = Scan(id=f's{index}', patient_id='p', wound_id='w', status=ScanStatus.RENDERED,
                    created_at=datetime(2026, 10, index), registration_rate=100,
                    scale_cm_per_unit=1, video_filename='test.mp4', video_path='unused')
        records.append(build_assessment_record(scan, index, datetime(2026, 10, 1)))
    assert all(r['alignment_status'] == 'unregistered' for r in records)
    assert all(r['frame_registration_quality'] == 'good' for r in records)
    assert all(p['alignment_status'] == 'unregistered' for p in build_chart_series(records)['points'])
    assert any('not spatially registered' in c for c in compare_assessments(*records)['caveats'])
