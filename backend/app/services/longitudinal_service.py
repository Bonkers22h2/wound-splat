"""Pure calculation, comparison, and summary helpers for longitudinal monitoring.

Wound-Splat is clinical decision support, not diagnosis or healing prediction.
Every function here computes factual geometric changes, statistical summaries,
and tissue shifts from saved scan records while keeping missing and uncalibrated
measurements explicit:
- Missing measurements are never treated as zero (matching generate_report.py).
- Uncalibrated scans (scale_cm_per_unit is None) use arbitrary units and are
  excluded from physical cm²/cm³/mm statistical summaries, including when a
  legacy caller requests uncalibrated values.
- Trend labels describe observed geometric direction only ("Decreasing in size",
  "Increasing in size", "Minimal geometric change", "Mixed geometric changes")
  and never issue diagnoses, referrals, or future healing projections.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

from app.models.db import DoctorObservation, Scan, ScanStatus
from app.services.measurements import saved_measurement_metadata

DECISION_SUPPORT_DISCLAIMER = (
    "Automated geometry and tissue estimates are decision support only and do not "
    "constitute a clinical diagnosis or healing prediction. Confirm findings with "
    "bedside clinical examination."
)

# Relative change within +/-2.0% is treated as minimal geometric change to avoid
# over-interpreting small reconstruction or capture variation across visits.
TREND_STABILITY_THRESHOLD_PCT = 2.0

GEOMETRIC_METRICS: tuple[dict[str, Any], ...] = (
    {"key": "surface_area_cm2", "label": "Surface Area", "unit": "cm²", "decimals": 2, "primary": True},
    {"key": "volume_cm3", "label": "Cavity Volume", "unit": "cm³", "decimals": 2, "primary": True},
    {"key": "max_depth_mm", "label": "Max Depth", "unit": "mm", "decimals": 1, "primary": True},
    {"key": "width_cm", "label": "Width", "unit": "cm", "decimals": 2, "primary": False},
    {"key": "height_cm", "label": "Height", "unit": "cm", "decimals": 2, "primary": False},
)

PRIMARY_METRIC_KEYS: tuple[str, ...] = ("surface_area_cm2", "volume_cm3", "max_depth_mm")
ALL_METRIC_KEYS: tuple[str, ...] = tuple(m["key"] for m in GEOMETRIC_METRICS)

TISSUE_KEYS: tuple[dict[str, str], ...] = (
    {"key": "granulation_percent", "label": "Granulation"},
    {"key": "fibrin_percent", "label": "Fibrin"},
    {"key": "callus_percent", "label": "Callus"},
    {"key": "necrosis_eschar_percent", "label": "Necrosis/eschar"},
)


def as_utc_iso(value: datetime | None) -> str | None:
    """Label naive UTC datetimes with an explicit +00:00 offset (same as scans.py)."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def normalize_utc_datetime(value: datetime | None) -> datetime | None:
    """Convert any aware or naive datetime to naive UTC for consistent DB storage/sorting."""
    if value is None:
        return None
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def clean_non_negative(value: Any) -> float | None:
    """Return a finite non-negative float, or None when missing/invalid."""
    if value is None or isinstance(value, bool):
        return None
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(numeric) or numeric < 0:
        return None
    return numeric


def clean_percentage(value: Any) -> float | None:
    """Return a finite percentage in [0, 100], or None when missing/invalid."""
    numeric = clean_non_negative(value)
    if numeric is None or numeric > 100.0:
        return None
    return numeric


def normalize_wound_fraction_percent(value: Any) -> float | None:
    """Convert TissueResult.wound_fraction_of_box (stored 0..1) into a 0..100 percentage."""
    numeric = clean_non_negative(value)
    if numeric is None:
        return None
    if numeric <= 1.0:
        return round(numeric * 100.0, 1)
    if numeric <= 100.0:
        return round(numeric, 1)
    return None


def classify_frame_registration(registration_rate: float | None) -> str:
    """Frame reconstruction quality only; not registration between visits."""
    rate = clean_percentage(registration_rate)
    if rate is None:
        return "poor"
    if rate >= 80.0:
        return "good"
    if rate >= 50.0:
        return "moderate"
    return "poor"


def effective_assessment_datetime(scan: Scan) -> datetime:
    """Canonical visit timestamp: explicit assessed_at, then completed_at, then created_at."""
    return (
        normalize_utc_datetime(scan.assessed_at)
        or normalize_utc_datetime(scan.completed_at)
        or normalize_utc_datetime(scan.created_at)
        or datetime.now(timezone.utc).replace(tzinfo=None)
    )


def sort_scans_chronologically(scans: list[Scan]) -> list[Scan]:
    """Order scans oldest-first using effective visit timestamp with deterministic tie-breakers."""
    return sorted(
        scans,
        key=lambda s: (
            effective_assessment_datetime(s),
            normalize_utc_datetime(s.created_at) or datetime.min,
            s.id,
        ),
    )


def serialize_observation(obs: DoctorObservation) -> dict[str, Any]:
    return {
        "id": obs.id,
        "wound_id": obs.wound_id,
        "scan_id": obs.scan_id,
        "doctor_id": obs.doctor_id,
        "doctor_name": obs.doctor.full_name if obs.doctor else None,
        "observation_text": obs.observation_text,
        "observed_at": as_utc_iso(obs.observed_at),
        "created_at": as_utc_iso(obs.created_at),
    }


def build_assessment_record(
    scan: Scan,
    visit_number: int,
    baseline_dt: datetime,
    observations: list[DoctorObservation] | None = None,
) -> dict[str, Any]:
    """Build one complete longitudinal assessment payload from a Scan ORM record."""
    visit_dt = effective_assessment_datetime(scan)
    days_since_baseline = max(0.0, round((visit_dt - baseline_dt).total_seconds() / 86400.0, 2))
    scale = clean_non_negative(scan.scale_cm_per_unit)
    scale_calibrated = scale is not None and scale > 0
    calibration_status = "calibrated" if scale_calibrated else "uncalibrated"
    alignment_status = "unregistered"
    frame_registration_quality = classify_frame_registration(scan.registration_rate)
    meas_meta = saved_measurement_metadata(scan.output_path)

    raw_meas = scan.measurements
    measurements: dict[str, float | None] | None = None
    has_measurements = False
    has_invalid_measurement = False
    if raw_meas is not None:
        cleaned = {}
        for key in ALL_METRIC_KEYS:
            raw_val = getattr(raw_meas, key, None)
            cleaned_val = clean_non_negative(raw_val)
            if raw_val is not None and cleaned_val is None:
                has_invalid_measurement = True
            cleaned[key] = cleaned_val
        if any(cleaned[k] is not None for k in ALL_METRIC_KEYS):
            measurements = cleaned
            has_measurements = True

    has_primary_measurements = bool(
        measurements and all(measurements[k] is not None for k in PRIMARY_METRIC_KEYS)
    )

    raw_tissue = scan.tissue_result
    tissue: dict[str, Any] | None = None
    has_tissue = False
    if raw_tissue is not None:
        no_wound = bool(raw_tissue.no_wound_detected)
        gran = None if no_wound else clean_percentage(raw_tissue.granulation_percent)
        fib = None if no_wound else clean_percentage(raw_tissue.fibrin_percent)
        cal = None if no_wound else clean_percentage(raw_tissue.callus_percent)
        usable = (not no_wound) and all(v is not None for v in (gran, fib, cal))
        has_tissue = usable
        tissue = {
            "granulation_percent": gran,
            "fibrin_percent": fib,
            "callus_percent": cal,
            "necrosis_eschar_percent": None if no_wound else clean_percentage(raw_tissue.necrosis_eschar_percent),
            "wound_fraction_of_box": clean_non_negative(raw_tissue.wound_fraction_of_box),
            "wound_fraction_percent": normalize_wound_fraction_percent(raw_tissue.wound_fraction_of_box),
            "no_wound_detected": no_wound,
            "frame_filename": raw_tissue.frame_filename,
            "created_at": as_utc_iso(raw_tissue.created_at),
            "usable": usable,
        }

    incomplete_reasons: list[str] = []
    caveats: list[str] = []
    if scan.status != ScanStatus.RENDERED:
        incomplete_reasons.append(f"scan_status_{scan.status.value}")
    if not has_primary_measurements:
        incomplete_reasons.append("missing_primary_measurements")
    if has_invalid_measurement:
        incomplete_reasons.append("invalid_measurement_values")
        caveats.append("One or more saved measurements were non-finite or negative and were omitted.")
    if not scale_calibrated:
        caveats.append("Scale is not calibrated (missing card/coin reference); dimensions are relative units.")
    caveats.append("Visits are not spatially registered; frame registration is not longitudinal alignment.")
    if frame_registration_quality == "moderate":
        caveats.append(f"Frame registration rate is {scan.registration_rate:.1f}% (moderate reconstruction quality).")
    elif frame_registration_quality == "poor" and scan.status == ScanStatus.RENDERED:
        caveats.append("Frame registration rate is unavailable or below 50%.")
    if meas_meta.get("measurement_mode") in ("auto", "surface"):
        caveats.append(
            f"Recorded using experimental '{meas_meta['measurement_mode']}' boundary mode "
            "(unvalidated physical accuracy)."
        )
    if not has_tissue:
        incomplete_reasons.append(
            "no_wound_detected_in_tissue_box"
            if (raw_tissue is not None and raw_tissue.no_wound_detected)
            else "missing_tissue_analysis"
        )

    is_complete = scan.status == ScanStatus.RENDERED and has_primary_measurements and not has_invalid_measurement

    day_int = int(round(days_since_baseline))
    offset_label = "Baseline" if visit_number == 1 else f"+{day_int} Days"

    # Relative API paths only — never expose raw filesystem paths (video_path/output_path).
    assets = {
        "ply": f"/scans/{scan.id}/ply" if scan.status == ScanStatus.RENDERED else None,
        "splat": f"/scans/{scan.id}/splat" if scan.status == ScanStatus.RENDERED else None,
        "mesh": f"/scans/{scan.id}/mesh" if scan.status == ScanStatus.RENDERED else None,
        "report_pdf": f"/reports/{scan.id}/pdf" if scan.status == ScanStatus.RENDERED else None,
        "tissue_frame": f"/scans/{scan.id}/tissue/frame" if scan.status == ScanStatus.RENDERED else None,
        "tissue_overlay": f"/scans/{scan.id}/tissue/overlay" if raw_tissue is not None else None,
    }

    obs_list = [serialize_observation(o) for o in (observations or [])]

    return {
        "scan_id": scan.id,
        "wound_id": scan.wound_id,
        "patient_id": scan.patient_id,
        "visit_number": visit_number,
        "visit_label": f"Visit {visit_number}",
        "offset_label": offset_label,
        "days_since_baseline": days_since_baseline,
        "assessment_date": as_utc_iso(visit_dt),
        "created_at": as_utc_iso(scan.created_at),
        "completed_at": as_utc_iso(scan.completed_at),
        "status": scan.status.value if isinstance(scan.status, ScanStatus) else str(scan.status),
        "video_filename": scan.video_filename,
        "frames_extracted": scan.frames_extracted,
        "frames_registered": scan.frames_registered,
        "registration_rate": scan.registration_rate,
        "reference_object": scan.reference_object,
        "scale_cm_per_unit": scan.scale_cm_per_unit,
        "scale_calibrated": scale_calibrated,
        "calibration_status": calibration_status,
        "alignment_status": alignment_status,
        "frame_registration_quality": frame_registration_quality,
        "measurement_mode": meas_meta.get("measurement_mode", "unknown"),
        "measurement_accuracy_validated": bool(meas_meta.get("measurement_accuracy_validated", False)),
        "is_complete": is_complete,
        "has_measurements": has_measurements,
        "has_tissue": has_tissue,
        "incomplete_reasons": incomplete_reasons,
        "caveats": caveats,
        "measurement_status": meas_meta.get("measurement_status"),
        "measurements": measurements if scale_calibrated and meas_meta.get("measurement_status") != "boundary_review_required" else None,
        "tissue": tissue,
        "observations": obs_list,
        "assets": assets,
    }


def compute_metric_delta(
    baseline: float | None,
    comparison: float | None,
    delta_days: float | None = None,
    decimals: int = 2,
) -> dict[str, Any]:
    """Compute absolute change, percentage change, and historical weekly rate."""
    base_val = clean_non_negative(baseline)
    comp_val = clean_non_negative(comparison)
    if base_val is None or comp_val is None:
        return {
            "baseline": base_val,
            "comparison": comp_val,
            "absolute_change": None,
            "percent_change": None,
            "change_per_week": None,
            "direction": "unavailable",
        }

    diff = comp_val - base_val
    pct = (diff / base_val) * 100.0 if base_val > 0 else None
    weekly = None
    if delta_days is not None and math.isfinite(delta_days) and delta_days > 0:
        weekly = round((diff / delta_days) * 7.0, decimals + 1)

    if pct is not None:
        if pct < -TREND_STABILITY_THRESHOLD_PCT:
            direction = "decreased"
        elif pct > TREND_STABILITY_THRESHOLD_PCT:
            direction = "increased"
        else:
            direction = "stable"
    else:
        if diff < 0:
            direction = "decreased"
        elif diff > 0:
            direction = "increased"
        else:
            direction = "stable"

    return {
        "baseline": round(base_val, decimals),
        "comparison": round(comp_val, decimals),
        "absolute_change": round(diff, decimals),
        "percent_change": round(pct, 1) if pct is not None else None,
        "change_per_week": weekly,
        "direction": direction,
    }


def classify_geometric_trend(
    deltas: dict[str, dict[str, Any]],
    same_scan: bool = False,
) -> dict[str, str]:
    """Classify factual geometric direction across surface area, volume, and max depth."""
    if same_scan:
        return {
            "code": "same_assessment",
            "label": "Same visit selected",
            "tone": "neutral",
        }

    directions = [deltas[k]["direction"] for k in PRIMARY_METRIC_KEYS if k in deltas]
    if len(directions) < len(PRIMARY_METRIC_KEYS) or "unavailable" in directions:
        return {
            "code": "insufficient_data",
            "label": "Insufficient measurement data",
            "tone": "neutral",
        }

    has_dec = "decreased" in directions
    has_inc = "increased" in directions
    if has_dec and not has_inc:
        return {"code": "decreasing", "label": "Decreasing in size", "tone": "positive"}
    if has_inc and not has_dec:
        return {"code": "increasing", "label": "Increasing in size", "tone": "negative"}
    if not has_dec and not has_inc:
        return {"code": "stable", "label": "Minimal geometric change", "tone": "neutral"}
    return {"code": "mixed", "label": "Mixed geometric changes", "tone": "neutral"}


def compare_assessments(
    baseline_rec: dict[str, Any],
    comparison_rec: dict[str, Any],
) -> dict[str, Any]:
    """Compare two assessment records for the same wound with full calibration caveats."""
    same_scan = baseline_rec["scan_id"] == comparison_rec["scan_id"]

    base_dt = datetime.fromisoformat(baseline_rec["assessment_date"])
    comp_dt = datetime.fromisoformat(comparison_rec["assessment_date"])
    delta_days = round((comp_dt - base_dt).total_seconds() / 86400.0, 2)

    base_meas = physical_measurements(baseline_rec)
    comp_meas = physical_measurements(comparison_rec)
    geometric_changes: dict[str, dict[str, Any]] = {}
    for spec in GEOMETRIC_METRICS:
        key = spec["key"]
        geometric_changes[key] = {
            "label": spec["label"],
            "unit": spec["unit"],
            "primary": spec["primary"],
            **compute_metric_delta(
                base_meas.get(key),
                comp_meas.get(key),
                delta_days=delta_days if delta_days > 0 else None,
                decimals=spec["decimals"],
            ),
        }

    trend = classify_geometric_trend(geometric_changes, same_scan=same_scan)

    # Tissue percentage-point shifts (only when both scans have usable tissue breakdowns)
    base_tissue = baseline_rec.get("tissue")
    comp_tissue = comparison_rec.get("tissue")
    both_tissue = bool(
        base_tissue and base_tissue.get("usable") and comp_tissue and comp_tissue.get("usable")
    )
    tissue_shifts: dict[str, dict[str, Any]] | None = None
    tissue_status = "available"
    if both_tissue:
        tissue_shifts = {}
        for t in TISSUE_KEYS:
            key = t["key"]
            a_val = base_tissue.get(key)
            b_val = comp_tissue.get(key)
            if a_val is None or b_val is None:
                continue
            tissue_shifts[key] = {
                "label": t["label"],
                "baseline_percent": round(a_val, 1),
                "comparison_percent": round(b_val, 1),
                "percentage_point_change": round(b_val - a_val, 1),
            }
    else:
        if not base_tissue or not base_tissue.get("usable"):
            tissue_status = "baseline_missing_tissue"
        elif not comp_tissue or not comp_tissue.get("usable"):
            tissue_status = "comparison_missing_tissue"

    comparable_scale = bool(baseline_rec["scale_calibrated"] and comparison_rec["scale_calibrated"])
    caveats: list[str] = []
    if not baseline_rec["scale_calibrated"]:
        caveats.append(f"{baseline_rec['visit_label']} is uncalibrated (arbitrary units).")
    if not comparison_rec["scale_calibrated"] and not same_scan:
        caveats.append(f"{comparison_rec['visit_label']} is uncalibrated (arbitrary units).")
    if not same_scan:
        caveats.append("Visits are not spatially registered; frame registration is not longitudinal alignment.")
    if (
        baseline_rec["measurement_mode"] != comparison_rec["measurement_mode"]
        and baseline_rec["measurement_mode"] != "unknown"
        and comparison_rec["measurement_mode"] != "unknown"
    ):
        caveats.append(
            f"Measurement modes differ ({baseline_rec['measurement_mode']} vs "
            f"{comparison_rec['measurement_mode']})."
        )
    if delta_days < 0:
        caveats.append("Comparison visit is chronologically earlier than the selected baseline visit.")
    if not baseline_rec["is_complete"] or not comparison_rec["is_complete"]:
        caveats.append("One or both selected visits have incomplete measurement records.")

    return {
        "baseline_scan_id": baseline_rec["scan_id"],
        "comparison_scan_id": comparison_rec["scan_id"],
        "baseline": baseline_rec,
        "comparison": comparison_rec,
        "days_between": delta_days,
        "comparable_scale": comparable_scale,
        "scale_caveat": not comparable_scale,
        "trend": trend,
        "geometric_changes": geometric_changes,
        "tissue_comparison": {
            "available": both_tissue,
            "status": tissue_status,
            "shifts": tissue_shifts,
        },
        "caveats": caveats,
        "disclaimer": DECISION_SUPPORT_DISCLAIMER,
    }


def compute_metric_statistics(
    assessments: list[dict[str, Any]],
    include_uncalibrated: bool = False,
) -> dict[str, Any]:
    """Compute initial, latest, average, largest, and smallest per geometric metric."""
    # Keep the legacy query argument compatible, but never mix arbitrary scales
    # into a physical-unit aggregate, even when the caller opts in.
    include_uncalibrated = False
    rendered_measured = [a for a in assessments if a["is_complete"]
                         and a.get("measurement_status") != "boundary_review_required"]
    calibrated_complete = [a for a in rendered_measured if a["scale_calibrated"]]
    eligible = rendered_measured if include_uncalibrated else calibrated_complete

    excluded_uncalibrated = len(rendered_measured) - len(calibrated_complete) if not include_uncalibrated else 0
    excluded_incomplete = len(assessments) - len(rendered_measured)

    metrics_stats: dict[str, dict[str, Any]] = {}
    for spec in GEOMETRIC_METRICS:
        key = spec["key"]
        decimals = spec["decimals"]
        points = [
            (a, physical_measurements(a)[key])
            for a in eligible
            if physical_measurements(a).get(key) is not None
        ]
        if not points:
            metrics_stats[key] = {
                "label": spec["label"],
                "unit": spec["unit"],
                "primary": spec["primary"],
                "sample_count": 0,
                "initial": None,
                "latest": None,
                "average": None,
                "largest": None,
                "smallest": None,
                "baseline_to_latest": compute_metric_delta(None, None, decimals=decimals),
            }
            continue

        def _point_obj(item: tuple[dict[str, Any], float]) -> dict[str, Any]:
            rec, val = item
            return {
                "value": round(val, decimals),
                "scan_id": rec["scan_id"],
                "visit_number": rec["visit_number"],
                "visit_label": rec["visit_label"],
                "assessment_date": rec["assessment_date"],
                "calibration_status": rec["calibration_status"],
            }

        initial_item = points[0]
        latest_item = points[-1]
        largest_item = max(points, key=lambda item: item[1])
        smallest_item = min(points, key=lambda item: item[1])
        avg_val = sum(val for _, val in points) / len(points)

        base_dt = datetime.fromisoformat(initial_item[0]["assessment_date"])
        last_dt = datetime.fromisoformat(latest_item[0]["assessment_date"])
        span_days = round((last_dt - base_dt).total_seconds() / 86400.0, 2)

        metrics_stats[key] = {
            "label": spec["label"],
            "unit": spec["unit"],
            "primary": spec["primary"],
            "sample_count": len(points),
            "initial": _point_obj(initial_item),
            "latest": _point_obj(latest_item),
            "average": round(avg_val, decimals),
            "largest": _point_obj(largest_item),
            "smallest": _point_obj(smallest_item),
            "baseline_to_latest": compute_metric_delta(
                initial_item[1],
                latest_item[1],
                delta_days=span_days if span_days > 0 else None,
                decimals=decimals,
            ),
        }

    # Overall baseline-to-latest comparison across eligible visits
    baseline_vs_latest = None
    if len(eligible) >= 2:
        baseline_vs_latest = compare_assessments(eligible[0], eligible[-1])
    elif len(eligible) == 1:
        baseline_vs_latest = compare_assessments(eligible[0], eligible[0])

    caveats: list[str] = []
    if not include_uncalibrated and excluded_uncalibrated > 0:
        caveats.append(
            f"{excluded_uncalibrated} uncalibrated assessment(s) excluded from physical "
            "cm²/cm³/mm summary statistics; physical values require a known scale."
        )
    if include_uncalibrated and any(not a["scale_calibrated"] for a in eligible):
        caveats.append(
            "Summary statistics include uncalibrated assessments whose dimensions are in arbitrary units."
        )
    if excluded_incomplete > 0:
        caveats.append(
            f"{excluded_incomplete} incomplete, failed, or pending scan(s) excluded from numeric averages."
        )

    return {
        "metric_basis": "all_rendered_including_uncalibrated" if include_uncalibrated else "calibrated_only",
        "includes_uncalibrated": bool(include_uncalibrated and any(not a["scale_calibrated"] for a in eligible)),
        "counts": {
            "total_assessments": len(assessments),
            "complete_assessments": len(rendered_measured),
            "calibrated_assessments": len(calibrated_complete),
            "uncalibrated_complete_assessments": len(rendered_measured) - len(calibrated_complete),
            "incomplete_assessments": excluded_incomplete,
            "with_tissue": sum(1 for a in assessments if a["has_tissue"]),
            "eligible_for_summary": len(eligible),
        },
        "metrics": metrics_stats,
        "overall_trend": (
            baseline_vs_latest["trend"]
            if baseline_vs_latest and len(eligible) >= 2
            else {"code": "insufficient_data", "label": "Insufficient measurement data", "tone": "neutral"}
        ),
        "baseline_vs_latest": baseline_vs_latest,
        "caveats": caveats,
        "disclaimer": DECISION_SUPPORT_DISCLAIMER,
    }


def build_tissue_history(assessments: list[dict[str, Any]]) -> dict[str, Any]:
    """Build longitudinal tissue composition history and baseline-to-latest shifts."""
    entries = []
    usable_entries = []
    for a in assessments:
        t = a.get("tissue")
        entry = {
            "scan_id": a["scan_id"],
            "visit_number": a["visit_number"],
            "visit_label": a["visit_label"],
            "assessment_date": a["assessment_date"],
            "days_since_baseline": a["days_since_baseline"],
            "has_tissue": a["has_tissue"],
            "no_wound_detected": t["no_wound_detected"] if t else False,
            "granulation_percent": t["granulation_percent"] if t else None,
            "fibrin_percent": t["fibrin_percent"] if t else None,
            "callus_percent": t["callus_percent"] if t else None,
            "necrosis_eschar_percent": t.get("necrosis_eschar_percent") if t else None,
            "wound_fraction_of_box": t["wound_fraction_of_box"] if t else None,
            "wound_fraction_percent": t["wound_fraction_percent"] if t else None,
        }
        entries.append(entry)
        if a["has_tissue"]:
            usable_entries.append(entry)

    averages = None
    shifts = None
    if usable_entries:
        averages = {}
        for tissue_type in TISSUE_KEYS:
            key = tissue_type["key"]
            values = [entry[key] for entry in usable_entries if entry[key] is not None]
            if values:
                averages[key] = round(sum(values) / len(values), 1)
    if len(usable_entries) >= 2:
        first, last = usable_entries[0], usable_entries[-1]
        shifts = {
            t["key"]: {
                "label": t["label"],
                "baseline_percent": round(first[t["key"]], 1),
                "latest_percent": round(last[t["key"]], 1),
                "percentage_point_change": round(last[t["key"]] - first[t["key"]], 1),
            }
            for t in TISSUE_KEYS
            if first[t["key"]] is not None and last[t["key"]] is not None
        }

    return {
        "total_assessments": len(assessments),
        "assessments_with_tissue": len(usable_entries),
        "history": entries,
        "averages": averages,
        "baseline_to_latest_shifts": shifts,
        "model_note": (
            "Tissue shares are model estimates as percentages of wound pixels. "
            "Necrosis/eschar is available only for analyses using a model that supports it."
        ),
        "disclaimer": DECISION_SUPPORT_DISCLAIMER,
    }


def physical_measurements(record: dict[str, Any]) -> dict[str, float | None]:
    if (not record.get("scale_calibrated") or record.get("status") != "rendered"
            or record.get("measurement_status") == "boundary_review_required"):
        return {}
    return {key: clean_non_negative(value) for key, value in (record.get("measurements") or {}).items()}


def build_chart_series(assessments: list[dict[str, Any]]) -> dict[str, Any]:
    """Build frontend graph-ready time-series payloads for geometry and tissue trends."""
    points = []
    metric_series: dict[str, list[dict[str, Any]]] = {m["key"]: [] for m in GEOMETRIC_METRICS}
    tissue_series: list[dict[str, Any]] = []

    for a in assessments:
        meas = physical_measurements(a)
        t = a.get("tissue")
        points.append({
            "scan_id": a["scan_id"],
            "visit_number": a["visit_number"],
            "visit_label": a["visit_label"],
            "offset_label": a["offset_label"],
            "assessment_date": a["assessment_date"],
            "days_since_baseline": a["days_since_baseline"],
            "status": a["status"],
            "is_complete": a["is_complete"],
            "scale_calibrated": a["scale_calibrated"],
            "calibration_status": a["calibration_status"],
            "alignment_status": a["alignment_status"],
            "measurements": meas if a["has_measurements"] else None,
            "tissue": t if a["has_tissue"] else None,
        })
        for spec in GEOMETRIC_METRICS:
            key = spec["key"]
            metric_series[key].append({
                "scan_id": a["scan_id"],
                "visit_label": a["visit_label"],
                "assessment_date": a["assessment_date"],
                "days_since_baseline": a["days_since_baseline"],
                "value": meas.get(key) if a["has_measurements"] else None,
                "scale_calibrated": a["scale_calibrated"],
                "is_complete": a["is_complete"],
            })
        tissue_series.append({
            "scan_id": a["scan_id"],
            "visit_label": a["visit_label"],
            "assessment_date": a["assessment_date"],
            "days_since_baseline": a["days_since_baseline"],
            "has_tissue": a["has_tissue"],
            "granulation_percent": t["granulation_percent"] if (t and a["has_tissue"]) else None,
            "fibrin_percent": t["fibrin_percent"] if (t and a["has_tissue"]) else None,
            "callus_percent": t["callus_percent"] if (t and a["has_tissue"]) else None,
            "necrosis_eschar_percent": t.get("necrosis_eschar_percent") if (t and a["has_tissue"]) else None,
        })

    return {
        "metric_specs": list(GEOMETRIC_METRICS),
        "points": points,
        "series": metric_series,
        "tissue_series": tissue_series,
        "disclaimer": DECISION_SUPPORT_DISCLAIMER,
    }
