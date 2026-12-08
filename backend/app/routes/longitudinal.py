"""Longitudinal wound monitoring endpoints (protected by doctor session auth).

Provides patient wound tracking, historical assessment retrieval, statistical
summaries (initial, latest, average, largest, smallest), pairwise geometric and
tissue comparisons, graph-ready time series, and clinician observations.

All routes are mounted under /longitudinal in backend/main.py with router-level
Depends(auth.get_current_doctor). Responses never expose server file paths or
authentication secrets.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any
import hashlib
import json

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.db import (
    Doctor, DoctorObservation, DoctorObservationDetails, DoctorObservationRevision,
    Patient, PatientOwnership, Scan, ScanStatus, Wound,
)
from app.access import owned_patients, owned_scans
from app.routes.auth import get_current_doctor
from app.services.longitudinal_service import (
    DECISION_SUPPORT_DISCLAIMER,
    as_utc_iso,
    build_assessment_record,
    build_chart_series,
    build_tissue_history,
    compare_assessments,
    compute_metric_statistics,
    effective_assessment_datetime,
    normalize_utc_datetime,
    serialize_observation,
    sort_scans_chronologically,
)

router = APIRouter()


@router.get('/patients/{patient_id}/review')
def review_snapshot(
    patient_id: str, wound_id: str = '',
    if_none_match: str | None = Header(default=None),
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """One owner-scoped snapshot drives the entire review, never per-scan polling.

    ETags are checked only AFTER authorization and fresh data loading. No shared
    clinical cache, paths, demo samples or raw processing errors are returned.
    """
    from app.routes.scans import _scan_detail
    from app.routes.tissue import _as_dict as tissue_dict

    _get_patient_or_404(db, patient_id, current_doctor.id)
    wound = _get_wound_or_404(db, wound_id, current_doctor.id) if wound_id else None
    if wound and wound.patient_id != patient_id:
        raise HTTPException(status_code=404, detail='Wound not found')
    scans = sort_scans_chronologically(db.query(Scan).options(
        joinedload(Scan.measurements), joinedload(Scan.tissue_result)
    ).filter(Scan.patient_id == patient_id, Scan.wound_id == (wound_id or None)).all())
    notes = (db.query(DoctorObservation).options(joinedload(DoctorObservation.doctor))
             .filter(DoctorObservation.wound_id == wound_id)
             .order_by(DoctorObservation.observed_at.desc(), DoctorObservation.created_at.desc()).all()) if wound else []
    baseline = effective_assessment_datetime(scans[0]) if scans else None
    assessments = [build_assessment_record(scan, i + 1, baseline, [n for n in notes if n.scan_id == scan.id])
                   for i, scan in enumerate(scans)]
    review_scans = []
    for scan, record in zip(scans, assessments):
        if scan.status != ScanStatus.RENDERED:
            continue
        values = record['measurements']
        tissue = tissue_dict(scan.tissue_result) if scan.tissue_result else None
        if tissue:
            tissue['created_at'] = as_utc_iso(scan.tissue_result.created_at)
        review_scans.append({
            **_scan_detail(scan),
            'scale_calibrated': record['scale_calibrated'],
            'measurements': {
                **values, 'scale_calibrated': record['scale_calibrated'],
                'measurement_status': record['measurement_status'],
                'measurement_mode': record['measurement_mode'],
            } if values is not None else None,
            'tissue': tissue, 'issues': record['caveats'],
        })
    payload = {
        'scans': review_scans,
        'pending': sum(s.status in (ScanStatus.QUEUED, ScanStatus.PROCESSING) for s in scans),
        'failed': sum(s.status == ScanStatus.FAILED for s in scans),
        'assessments': assessments,
        'summary': compute_metric_statistics(assessments) if wound else None,
        'observations': [_serialize_observation(db, n, current_doctor.id) for n in notes],
    }
    etag = '"' + hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest() + '"'
    if if_none_match == etag:
        return Response(status_code=304, headers={'ETag': etag})
    return JSONResponse(payload, headers={'ETag': etag})


def _normalize_required_text(value: str, label: str) -> str:
    normalized = " ".join(value.split())
    if not normalized:
        raise ValueError(f"{label} is required")
    return normalized


def _normalize_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = " ".join(value.split())
    return normalized or None


class WoundCreate(BaseModel):
    label: str = Field(min_length=2, max_length=120)
    anatomical_location: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("label")
    @classmethod
    def validate_label(cls, value: str) -> str:
        normalized = _normalize_required_text(value, "Wound label")
        if len(normalized) < 2:
            raise ValueError("Wound label must be at least 2 characters")
        return normalized

    @field_validator("anatomical_location", "notes")
    @classmethod
    def validate_optional_fields(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)


class WoundUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=2, max_length=120)
    anatomical_location: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None

    @field_validator("label")
    @classmethod
    def validate_label(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = _normalize_required_text(value, "Wound label")
        if len(normalized) < 2:
            raise ValueError("Wound label must be at least 2 characters")
        return normalized

    @field_validator("anatomical_location", "notes")
    @classmethod
    def validate_optional_fields(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)


class ScanLinkRequest(BaseModel):
    assessed_at: datetime | None = None


class ObservationCreate(BaseModel):
    observation_text: str = Field(min_length=1, max_length=2000)
    scan_id: str | None = None
    observed_at: datetime | None = None
    observation_type: str | None = Field(default=None, pattern="^(individual_scan|assessment_period|general)$")
    start_date: date | None = None
    end_date: date | None = None

    @field_validator("observation_text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        return _normalize_required_text(value, "Observation text")

    @field_validator("scan_id")
    @classmethod
    def validate_scan_id(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)


class ObservationUpdate(BaseModel):
    observation_text: str = Field(min_length=1, max_length=2000)

    @field_validator("observation_text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        return _normalize_required_text(value, "Observation text")


def _serialize_observation(
    db: Session, obs: DoctorObservation, current_doctor_id: str | None = None
) -> dict[str, Any]:
    result = serialize_observation(obs)
    details = db.query(DoctorObservationDetails).filter_by(
        observation_id=obs.id
    ).first()
    result.update({
        "observation_type": details.observation_type if details else (
            "individual_scan" if obs.scan_id else "general"
        ),
        "start_date": details.start_date.isoformat() if details and details.start_date else None,
        "end_date": details.end_date.isoformat() if details and details.end_date else None,
        "scan_ids": json.loads(details.scan_ids_json) if details else (
            [obs.scan_id] if obs.scan_id else []
        ),
        "can_edit": current_doctor_id == obs.doctor_id,
        "revisions": [{
            "id": revision.id,
            "observation_text": revision.observation_text,
            "revised_at": as_utc_iso(revision.revised_at),
            "doctor_id": revision.doctor_id,
            "doctor_name": revision.doctor.full_name if revision.doctor else None,
        } for revision in db.query(DoctorObservationRevision)
            .options(joinedload(DoctorObservationRevision.doctor))
            .filter_by(observation_id=obs.id)
            .order_by(DoctorObservationRevision.revised_at.desc()).all()],
    })
    return result


def _get_patient_or_404(db: Session, patient_id: str, doctor_id: str) -> Patient:
    patient = owned_patients(db, doctor_id).filter(Patient.id == patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")
    return patient


def _get_wound_or_404(db: Session, wound_id: str, doctor_id: str) -> Wound:
    wound = (
        db.query(Wound)
        .join(PatientOwnership, PatientOwnership.patient_id == Wound.patient_id)
        .filter(PatientOwnership.doctor_id == doctor_id)
        .options(joinedload(Wound.patient))
        .filter(Wound.id == wound_id)
        .first()
    )
    if not wound:
        raise HTTPException(status_code=404, detail="Wound not found")
    return wound


def _load_wound_assessments(
    db: Session,
    wound: Wound,
    *,
    include_incomplete: bool = True,
    start_date: datetime | None = None,
    end_date: datetime | None = None,
) -> list[dict[str, Any]]:
    start_utc = normalize_utc_datetime(start_date)
    end_utc = normalize_utc_datetime(end_date)
    if start_utc and end_utc and start_utc > end_utc:
        raise HTTPException(
            status_code=422,
            detail="start_date must be earlier than or equal to end_date",
        )

    scans = (
        db.query(Scan)
        .options(joinedload(Scan.measurements), joinedload(Scan.tissue_result))
        .filter(Scan.wound_id == wound.id, Scan.patient_id == wound.patient_id)
        .all()
    )
    ordered = sort_scans_chronologically(scans)
    if not ordered:
        return []

    observations = (
        db.query(DoctorObservation)
        .options(joinedload(DoctorObservation.doctor))
        .filter(DoctorObservation.wound_id == wound.id, DoctorObservation.scan_id.isnot(None))
        .order_by(DoctorObservation.observed_at.asc(), DoctorObservation.created_at.asc())
        .all()
    )
    obs_by_scan: dict[str, list[DoctorObservation]] = {}
    for obs in observations:
        obs_by_scan.setdefault(obs.scan_id, []).append(obs)

    baseline_dt = effective_assessment_datetime(ordered[0])
    records: list[dict[str, Any]] = []
    for idx, scan in enumerate(ordered, start=1):
        visit_dt = effective_assessment_datetime(scan)
        if start_utc and visit_dt < start_utc:
            continue
        if end_utc and visit_dt > end_utc:
            continue
        record = build_assessment_record(
            scan=scan,
            visit_number=idx,
            baseline_dt=baseline_dt,
            observations=obs_by_scan.get(scan.id, []),
        )
        if not include_incomplete and not record["is_complete"]:
            continue
        records.append(record)
    return records


def _wound_meta(wound: Wound) -> dict[str, Any]:
    return {
        "id": wound.id,
        "patient_id": wound.patient_id,
        "patient_name": wound.patient.name if wound.patient else None,
        "patient_code": wound.patient.patient_code if wound.patient else None,
        "label": wound.label,
        "anatomical_location": wound.anatomical_location,
        "notes": wound.notes,
        "is_active": wound.is_active,
        "created_at": as_utc_iso(wound.created_at),
    }


def _unassigned_scan_item(scan: Scan) -> dict[str, Any]:
    return {
        "scan_id": scan.id,
        "video_filename": scan.video_filename,
        "status": scan.status.value,
        "created_at": as_utc_iso(scan.created_at),
        "completed_at": as_utc_iso(scan.completed_at),
        "assessment_date": as_utc_iso(effective_assessment_datetime(scan)),
        "scale_calibrated": scan.scale_cm_per_unit is not None,
        "has_measurements": scan.measurements is not None,
        "has_tissue": scan.tissue_result is not None and not scan.tissue_result.no_wound_detected,
    }


@router.post(
    "/patients/{patient_id}/wounds",
    status_code=status.HTTP_201_CREATED,
)
def create_wound(
    patient_id: str,
    payload: WoundCreate,
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Create a tracked wound site for a patient."""
    patient = _get_patient_or_404(db, patient_id, current_doctor.id)
    wound = Wound(
        patient_id=patient.id,
        label=payload.label,
        anatomical_location=payload.anatomical_location,
        notes=payload.notes,
    )
    db.add(wound)
    db.commit()
    db.refresh(wound)
    wound.patient = patient
    return _wound_meta(wound)


@router.get("/patients/{patient_id}/wounds")
def list_patient_wounds(patient_id: str, current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    """List a patient's tracked wounds alongside unassigned scans ready to link."""
    patient = _get_patient_or_404(db, patient_id, current_doctor.id)
    wounds = (
        db.query(Wound)
        .filter(Wound.patient_id == patient_id, Wound.is_active.is_(True))
        .order_by(Wound.created_at.asc())
        .all()
    )

    wound_items = []
    for wound in wounds:
        wound.patient = patient
        assessments = _load_wound_assessments(db, wound, include_incomplete=True)
        complete = [a for a in assessments if a["is_complete"]]
        calibrated = [a for a in complete if a["scale_calibrated"]]
        latest = assessments[-1] if assessments else None
        wound_items.append({
            **_wound_meta(wound),
            "assessment_count": len(assessments),
            "complete_assessment_count": len(complete),
            "calibrated_assessment_count": len(calibrated),
            "latest_assessment_date": latest["assessment_date"] if latest else None,
            "latest_measurements": latest["measurements"] if latest else None,
            "latest_calibration_status": latest["calibration_status"] if latest else None,
        })

    unassigned = (
        db.query(Scan)
        .options(joinedload(Scan.measurements), joinedload(Scan.tissue_result))
        .filter(
            Scan.patient_id == patient_id,
            Scan.wound_id.is_(None),
            Scan.status != ScanStatus.FAILED or Scan.status != ScanStatus.PROCESSING or Scan.status != ScanStatus.QUEUED,
        )
        .all()
    )
    unassigned_ordered = sort_scans_chronologically(unassigned)

    return {
        "patient": {
            "id": patient.id,
            "name": patient.name,
            "patient_code": patient.patient_code,
        },
        "wounds": wound_items,
        "unassigned_scans": [_unassigned_scan_item(s) for s in unassigned_ordered],
    }


@router.get("/wounds/{wound_id}")
def get_wound(wound_id: str, current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    """Retrieve metadata and assessment counts for one tracked wound."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(db, wound, include_incomplete=True)
    obs_count = (
        db.query(DoctorObservation)
        .filter(DoctorObservation.wound_id == wound.id)
        .count()
    )
    return {
        **_wound_meta(wound),
        "assessment_count": len(assessments),
        "complete_assessment_count": sum(1 for a in assessments if a["is_complete"]),
        "calibrated_assessment_count": sum(1 for a in assessments if a["is_complete"] and a["scale_calibrated"]),
        "observation_count": obs_count,
    }


@router.patch("/wounds/{wound_id}")
def update_wound(
    wound_id: str,
    payload: WoundUpdate,
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Update a wound's label, anatomical location, notes, or active flag."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    provided = payload.model_fields_set
    if "label" in provided and payload.label is not None:
        wound.label = payload.label
    if "anatomical_location" in provided:
        wound.anatomical_location = payload.anatomical_location
    if "notes" in provided:
        wound.notes = payload.notes
    if "is_active" in provided and payload.is_active is not None:
        wound.is_active = payload.is_active
    db.commit()
    db.refresh(wound)
    return _wound_meta(wound)


@router.delete(
    "/wounds/{wound_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_wound(
    wound_id: str,
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Remove a wound from active tracking while preserving scans and observations."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    db.query(Scan).filter(
        Scan.patient_id == wound.patient_id,
        Scan.wound_id == wound.id,
    ).update({Scan.wound_id: None}, synchronize_session=False)
    wound.is_active = False
    db.commit()


@router.post("/wounds/{wound_id}/scans/{scan_id}")
def link_scan_to_wound(
    wound_id: str,
    scan_id: str,
    payload: ScanLinkRequest | None = None,
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Associate an existing scan with a specific wound belonging to the same patient."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    scan = owned_scans(db, current_doctor.id).filter(Scan.id == scan_id).first()
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found")
    if scan.patient_id != wound.patient_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Scan does not belong to the same patient as this wound",
        )

    scan.wound_id = wound.id
    if payload and payload.assessed_at is not None:
        scan.assessed_at = normalize_utc_datetime(payload.assessed_at)
    db.commit()
    db.refresh(scan)

    return {
        "scan_id": scan.id,
        "wound_id": scan.wound_id,
        "patient_id": scan.patient_id,
        "assessed_at": as_utc_iso(scan.assessed_at),
        "assessment_date": as_utc_iso(effective_assessment_datetime(scan)),
    }


@router.delete(
    "/wounds/{wound_id}/scans/{scan_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def unassign_scan_from_wound(
    wound_id: str,
    scan_id: str,
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Remove a scan from a wound track without deleting the scan or its results."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    scan = owned_scans(db, current_doctor.id).filter(Scan.id == scan_id).first()
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found")
    if scan.patient_id != wound.patient_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Scan does not belong to the same patient as this wound",
        )
    if scan.wound_id != wound.id:
        raise HTTPException(status_code=404, detail="Scan is not assigned to this wound")

    scan.wound_id = None
    db.commit()


@router.get("/wounds/{wound_id}/assessments")
def get_wound_assessments(
    wound_id: str,
    include_incomplete: bool = Query(default=True),
    start_date: datetime | None = Query(default=None),
    end_date: datetime | None = Query(default=None),
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Return chronological assessment history for one wound."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(
        db,
        wound,
        include_incomplete=include_incomplete,
        start_date=start_date,
        end_date=end_date,
    )
    return {
        "wound": _wound_meta(wound),
        "count": len(assessments),
        "assessments": assessments,
        "disclaimer": DECISION_SUPPORT_DISCLAIMER,
    }


@router.get("/wounds/{wound_id}/summary")
def get_wound_summary(
    wound_id: str,
    include_uncalibrated: bool = Query(default=False),
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Return statistical summary (initial, latest, average, largest, smallest) for one wound."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(db, wound, include_incomplete=True)
    summary = compute_metric_statistics(assessments, include_uncalibrated=include_uncalibrated)
    tissue = build_tissue_history(assessments)
    return {
        "wound": _wound_meta(wound),
        **summary,
        "tissue_summary": {
            "assessments_with_tissue": tissue["assessments_with_tissue"],
            "averages": tissue["averages"],
            "baseline_to_latest_shifts": tissue["baseline_to_latest_shifts"],
        },
    }


@router.get("/wounds/{wound_id}/compare")
def compare_wound_assessments(
    wound_id: str,
    baseline_scan_id: str | None = Query(default=None),
    comparison_scan_id: str | None = Query(default=None),
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """Compare geometric measurements and tissue composition between two visits of a wound."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(db, wound, include_incomplete=True)
    if not assessments:
        raise HTTPException(status_code=404, detail="No assessments recorded for this wound")

    by_id = {a["scan_id"]: a for a in assessments}

    if baseline_scan_id is not None:
        if baseline_scan_id not in by_id:
            raise HTTPException(
                status_code=404,
                detail="Baseline scan not found for this wound",
            )
        baseline_rec = by_id[baseline_scan_id]
    else:
        calibrated_complete = [a for a in assessments if a["is_complete"] and a["scale_calibrated"]]
        complete = [a for a in assessments if a["is_complete"]]
        baseline_rec = calibrated_complete[0] if calibrated_complete else (complete[0] if complete else assessments[0])

    if comparison_scan_id is not None:
        if comparison_scan_id not in by_id:
            raise HTTPException(
                status_code=404,
                detail="Comparison scan not found for this wound",
            )
        comparison_rec = by_id[comparison_scan_id]
    else:
        complete = [a for a in assessments if a["is_complete"]]
        comparison_rec = complete[-1] if complete else assessments[-1]

    comparison = compare_assessments(baseline_rec, comparison_rec)
    return {
        "wound": _wound_meta(wound),
        **comparison,
    }


@router.get("/wounds/{wound_id}/tissue")
def get_wound_tissue_history(wound_id: str, current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    """Return longitudinal tissue composition history and percentage-point shifts."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(db, wound, include_incomplete=True)
    return {
        "wound": _wound_meta(wound),
        **build_tissue_history(assessments),
    }


@router.get("/wounds/{wound_id}/charts")
def get_wound_charts(wound_id: str, current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    """Return chart-ready time-series data for wound geometry and tissue trends."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    assessments = _load_wound_assessments(db, wound, include_incomplete=True)
    return {
        "wound": _wound_meta(wound),
        **build_chart_series(assessments),
    }


@router.get("/wounds/{wound_id}/observations")
def list_wound_observations(
    wound_id: str,
    scan_id: str | None = Query(default=None),
    current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db),
):
    """List doctor observations for a wound (optionally filtered to one visit)."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    query = (
        db.query(DoctorObservation)
        .options(joinedload(DoctorObservation.doctor))
        .filter(DoctorObservation.wound_id == wound.id)
    )
    if scan_id is not None:
        query = query.filter(DoctorObservation.scan_id == scan_id)
    rows = query.order_by(
        DoctorObservation.observed_at.desc(),
        DoctorObservation.created_at.desc(),
    ).all()
    return {
        "wound_id": wound.id,
        "count": len(rows),
        "observations": [_serialize_observation(db, row, current_doctor.id) for row in rows],
    }


@router.post(
    "/wounds/{wound_id}/observations",
    status_code=status.HTTP_201_CREATED,
)
def create_wound_observation(
    wound_id: str,
    payload: ObservationCreate,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Record a clinician observation authored by the currently authenticated doctor."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    if payload.scan_id is not None:
        scan = owned_scans(db, current_doctor.id).filter(Scan.id == payload.scan_id).first()
        if not scan:
            raise HTTPException(status_code=404, detail="Scan not found")
        if scan.wound_id != wound.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Scan does not belong to this wound",
            )

    observation_type = payload.observation_type or (
        "individual_scan" if payload.scan_id else "general"
    )
    scan_ids: list[str] = []
    if observation_type == "individual_scan":
        if not payload.scan_id:
            raise HTTPException(status_code=422, detail="Choose a scan for an individual observation")
        scan_ids = [payload.scan_id]
    elif observation_type == "assessment_period":
        if payload.scan_id:
            raise HTTPException(status_code=422, detail="Assessment-period observations cannot select a single scan")
        if not payload.start_date or not payload.end_date:
            raise HTTPException(status_code=422, detail="Choose both assessment-period dates")
        if payload.start_date > payload.end_date:
            raise HTTPException(status_code=422, detail="Start date must be on or before end date")
        scans = (
            db.query(Scan)
            .filter(
                Scan.wound_id == wound.id,
                Scan.patient_id == wound.patient_id,
                Scan.status == ScanStatus.RENDERED,
            )
            .all()
        )
        scan_ids = [
            scan.id for scan in sort_scans_chronologically(scans)
            if payload.start_date <= effective_assessment_datetime(scan).date() <= payload.end_date
        ]
        if not scan_ids:
            raise HTTPException(status_code=422, detail="No completed scans fall within this assessment period")

    observed_at = normalize_utc_datetime(payload.observed_at) or datetime.now(timezone.utc).replace(tzinfo=None)
    obs = DoctorObservation(
        wound_id=wound.id,
        scan_id=payload.scan_id if observation_type == "individual_scan" else None,
        doctor_id=current_doctor.id,
        observation_text=payload.observation_text,
        observed_at=observed_at,
    )
    db.add(obs)
    db.flush()
    db.add(DoctorObservationDetails(
        observation_id=obs.id,
        observation_type=observation_type,
        start_date=payload.start_date if observation_type == "assessment_period" else None,
        end_date=payload.end_date if observation_type == "assessment_period" else None,
        scan_ids_json=json.dumps(scan_ids),
    ))
    db.commit()
    db.refresh(obs)
    obs.doctor = current_doctor
    return _serialize_observation(db, obs, current_doctor.id)


@router.patch("/wounds/{wound_id}/observations/{observation_id}")
def update_wound_observation(
    wound_id: str,
    observation_id: str,
    payload: ObservationUpdate,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Edit the current doctor's note while retaining its previous text."""
    wound = _get_wound_or_404(db, wound_id, current_doctor.id)
    observation = db.query(DoctorObservation).filter_by(
        id=observation_id, wound_id=wound.id, doctor_id=current_doctor.id
    ).first()
    if not observation:
        raise HTTPException(status_code=404, detail="Observation not found")
    if observation.observation_text != payload.observation_text:
        db.add(DoctorObservationRevision(
            observation_id=observation.id,
            doctor_id=current_doctor.id,
            observation_text=observation.observation_text,
            revised_at=datetime.now(timezone.utc).replace(tzinfo=None),
        ))
        observation.observation_text = payload.observation_text
        db.commit()
        db.refresh(observation)
    observation.doctor = current_doctor
    return _serialize_observation(db, observation, current_doctor.id)
