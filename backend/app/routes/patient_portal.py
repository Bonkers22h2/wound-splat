import os
import queue
import uuid
from datetime import datetime, timedelta
from io import BytesIO
from pathlib import Path

from fastapi import APIRouter, Cookie, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.config import (
    COOKIE_SECURE,
    PATIENT_PORTAL_COOKIE_NAME,
    PATIENT_PORTAL_SESSION_TTL_HOURS,
)
from app.database import get_db
from app.models.db import (
    Measurement,
    Patient,
    PatientAccessCode,
    PatientPortalSession,
    Scan,
    ScanStatus,
)
from app.paths import UPLOAD_DIR
from app.routes.scans import (
    _latest_iteration_dir_or_404,
    _patient_video_filename,
    _scan_detail,
    _scan_summary,
)
from app.routes.auth import _limit, _prune_rate_limits, _rate_secret
from app.security import generate_session_token, hash_patient_access_code, hash_session_token
from app.services.mesh_builder import InsufficientPointsError, build_wound_mesh
from app.services.point_cloud_builder import build_full_point_cloud
from app.services.scale_calibration import REFERENCE_CHOICES
from app.services.video_upload import validate_video_header, save_validated_video
from app.tasks.pipeline_direct import run_pipeline

router = APIRouter()


class RedeemRequest(BaseModel):
    code: str = Field(min_length=16, max_length=32)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        normalized = value.upper().replace("-", "").replace(" ", "")
        if len(normalized) != 16 or any(
            character not in "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
            for character in normalized
        ):
            raise ValueError("Enter the access code provided by your clinic.")
        return normalized


def _patient_for_session(
    session_token: str | None,
    db: Session,
) -> Patient:
    if not session_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Patient session required.")

    portal_session = (
        db.query(PatientPortalSession)
        .filter(
            PatientPortalSession.token_hash == hash_session_token(session_token),
            PatientPortalSession.revoked_at.is_(None),
        )
        .first()
    )
    if not portal_session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Patient session expired. Enter a new access code.")

    if portal_session.expires_at <= datetime.utcnow():
        portal_session.revoked_at = datetime.utcnow()
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Patient session expired. Enter a new access code.")

    patient = db.query(Patient).filter(Patient.id == portal_session.patient_id).first()
    if not patient:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Patient session is no longer available.")
    return patient


def require_portal_patient(
    session_token: str | None = Cookie(default=None, alias=PATIENT_PORTAL_COOKIE_NAME),
    db: Session = Depends(get_db),
) -> Patient:
    return _patient_for_session(session_token, db)


def _owned_scan(db: Session, patient: Patient, scan_id: str) -> Scan:
    scan = db.query(Scan).filter(
        Scan.id == scan_id,
        Scan.patient_id == patient.id,
    ).first()
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found.")
    return scan


def _set_patient_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key=PATIENT_PORTAL_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=PATIENT_PORTAL_SESSION_TTL_HOURS * 60 * 60,
        path="/",
    )


@router.post("/redeem")
def redeem_code(
    payload: RedeemRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    address = request.client.host if request.client else "unknown"
    _limit(db, _rate_secret(), "patient-redeem:ip", address, 30, 15)
    _prune_rate_limits(db)
    now = datetime.utcnow()
    access_code = (
        db.query(PatientAccessCode)
        .filter(
            PatientAccessCode.token_hash == hash_patient_access_code(payload.code),
            PatientAccessCode.redeemed_at.is_(None),
            PatientAccessCode.revoked_at.is_(None),
            PatientAccessCode.expires_at > now,
        )
        .first()
    )
    if not access_code:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This access code is invalid, expired, or already used. Contact your clinic for a new code.",
        )

    updated = db.query(PatientAccessCode).filter(
        PatientAccessCode.id == access_code.id,
        PatientAccessCode.redeemed_at.is_(None),
        PatientAccessCode.revoked_at.is_(None),
        PatientAccessCode.expires_at > now,
    ).update({PatientAccessCode.redeemed_at: now}, synchronize_session=False)
    if updated != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This access code is invalid, expired, or already used. Contact your clinic for a new code.",
        )

    raw_token = generate_session_token()
    portal_session = PatientPortalSession(
        patient_id=access_code.patient_id,
        token_hash=hash_session_token(raw_token),
        expires_at=now + timedelta(hours=PATIENT_PORTAL_SESSION_TTL_HOURS),
    )
    patient = db.query(Patient).filter(Patient.id == access_code.patient_id).first()
    if not patient:
        db.rollback()
        raise HTTPException(status_code=401, detail="This patient record is no longer available.")

    db.add(portal_session)
    db.commit()
    _set_patient_cookie(response, raw_token)
    return {"patient": {"id": patient.id, "name": patient.name, "patient_code": patient.patient_code}}


@router.get("/me")
def get_portal_patient(patient: Patient = Depends(require_portal_patient)):
    return {"patient": {"id": patient.id, "name": patient.name, "patient_code": patient.patient_code}}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    response: Response,
    session_token: str | None = Cookie(default=None, alias=PATIENT_PORTAL_COOKIE_NAME),
    db: Session = Depends(get_db),
):
    if session_token:
        portal_session = db.query(PatientPortalSession).filter(
            PatientPortalSession.token_hash == hash_session_token(session_token),
            PatientPortalSession.revoked_at.is_(None),
        ).first()
        if portal_session:
            portal_session.revoked_at = datetime.utcnow()
            db.commit()
    response.delete_cookie(
        key=PATIENT_PORTAL_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
    )


@router.get("/scans")
def list_patient_scans(
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scans = db.query(Scan).filter(Scan.patient_id == patient.id).order_by(
        Scan.created_at.desc(), Scan.id.desc()
    ).all()
    return [_scan_summary(scan) for scan in scans]


@router.post("/scans/upload")
async def upload_patient_scan(
    file: UploadFile = File(...),
    reference_object: str | None = Form(None),
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    if reference_object and reference_object not in REFERENCE_CHOICES:
        raise HTTPException(status_code=422, detail="Unknown reference object.")

    original_filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    extension = validate_video_header(file)

    scan_id = str(uuid.uuid4())
    filename = f"{scan_id}{extension}"
    video_filename = _patient_video_filename(patient, original_filename, db)
    file_path = os.path.join(UPLOAD_DIR, filename)
    await run_in_threadpool(save_validated_video, file, file_path)

    scan = Scan(
        id=scan_id,
        patient_id=patient.id,
        video_filename=video_filename,
        video_path=os.path.abspath(file_path),
        status=ScanStatus.QUEUED,
        reference_object=reference_object or None,
    )
    try:
        db.add(scan)
        db.commit()
    except Exception:
        db.rollback()
        os.unlink(file_path)
        raise
    try:
        run_pipeline(scan_id)
    except queue.Full:
        db.delete(scan)
        db.commit()
        os.unlink(file_path)
        raise HTTPException(status_code=503, detail="The scan queue is full. Please try again later.")
    return {
        "scan_id": scan_id,
        "status": "queued",
        "message": "Video uploaded and queued for processing.",
    }


@router.get("/scans/{scan_id}")
def get_patient_scan(
    scan_id: str,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scan = _owned_scan(db, patient, scan_id)
    return _scan_detail(scan)


@router.get("/scans/{scan_id}/measurements")
def get_patient_scan_measurements(
    scan_id: str,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scan = _owned_scan(db, patient, scan_id)
    if scan.status != ScanStatus.RENDERED:
        return {"status": scan.status, "message": "Scan not yet complete"}
    measurement = db.query(Measurement).filter(Measurement.scan_id == scan.id).first()
    if not measurement:
        raise HTTPException(status_code=404, detail="Measurements not found.")
    from app.services.measurements import saved_measurement_metadata

    demo = scan.demo_measurement
    return {
        "surface_area_cm2": measurement.surface_area_cm2,
        "volume_cm3": measurement.volume_cm3,
        "max_depth_mm": measurement.max_depth_mm,
        "width_cm": measurement.width_cm,
        "height_cm": measurement.height_cm,
        "registration_rate": scan.registration_rate,
        "frames_extracted": scan.frames_extracted,
        "frames_registered": scan.frames_registered,
        "reference_object": scan.reference_object,
        "scale_cm_per_unit": scan.scale_cm_per_unit,
        "scale_calibrated": scan.scale_cm_per_unit is not None,
        **saved_measurement_metadata(scan.output_path),
        "demo_preview": {
            "synthetic": True,
            **{key: getattr(demo, key) for key in (
                "surface_area_cm2", "volume_cm3", "max_depth_mm", "width_cm", "height_cm"
            )},
        } if demo else None,
    }


@router.get("/scans/{scan_id}/ply")
def get_patient_ply(
    scan_id: str,
    full: bool = False,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scan = _owned_scan(db, patient, scan_id)
    latest = _latest_iteration_dir_or_404(scan)
    wound_ply = os.path.join(latest, "wound_only.ply")
    full_rgb = os.path.join(latest, "points_full.ply")
    source = os.path.join(latest, "point_cloud.ply")
    if full and not os.path.exists(full_rgb) and os.path.exists(source):
        build_full_point_cloud(source, full_rgb)
    candidates = (full_rgb, wound_ply, source) if full else (wound_ply, full_rgb, source)
    for ply_path in candidates:
        if os.path.exists(ply_path):
            return FileResponse(ply_path, media_type="application/octet-stream", filename=f"wound_{scan_id}.ply")
    raise HTTPException(status_code=404, detail="PLY file not found.")


@router.get("/scans/{scan_id}/splat")
def get_patient_splat(
    scan_id: str,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scan = _owned_scan(db, patient, scan_id)
    latest = _latest_iteration_dir_or_404(scan)
    clean_ply = os.path.join(latest, "wound_splat.ply")
    full_ply = os.path.join(latest, "point_cloud.ply")
    splat_ply = clean_ply if os.path.exists(clean_ply) else full_ply
    if not os.path.exists(splat_ply):
        raise HTTPException(status_code=404, detail="Gaussian splat PLY not found.")
    return FileResponse(splat_ply, media_type="application/octet-stream", filename=f"splat_{scan_id}.ply")


@router.get("/scans/{scan_id}/mesh")
def get_patient_mesh(
    scan_id: str,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    scan = _owned_scan(db, patient, scan_id)
    latest = _latest_iteration_dir_or_404(scan)
    mesh_path = os.path.join(latest, "wound_mesh.ply")
    if not os.path.exists(mesh_path):
        source = os.path.join(latest, "wound_only.ply")
        if not os.path.exists(source):
            source = os.path.join(latest, "point_cloud.ply")
        if not os.path.exists(source):
            raise HTTPException(status_code=404, detail="No point cloud to mesh.")
        try:
            build_wound_mesh(source, mesh_path)
        except InsufficientPointsError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    return FileResponse(mesh_path, media_type="application/octet-stream", filename=f"mesh_{scan_id}.ply")


@router.get("/reports/{scan_id}/pdf")
def get_patient_report(
    scan_id: str,
    patient: Patient = Depends(require_portal_patient),
    db: Session = Depends(get_db),
):
    from app.services.measurements import saved_measurement_metadata
    from generate_report import write_patient_report

    scan = _owned_scan(db, patient, scan_id)
    if scan.status != ScanStatus.RENDERED:
        raise HTTPException(status_code=400, detail="Scan not yet complete.")
    measurements = {
        key: getattr(scan.measurements, key, None)
        for key in ("width_cm", "height_cm", "max_depth_mm", "surface_area_cm2", "volume_cm3")
    }
    pdf = BytesIO()
    write_patient_report(
        pdf, patient_name=patient.name, assessment_date=scan.assessed_at or scan.created_at,
        measurements=measurements, scale_calibrated=scan.scale_cm_per_unit is not None,
        measurement_status=saved_measurement_metadata(scan.output_path).get("measurement_status"),
        wagner_grade=scan.wagner_reviewed_grade,
    )
    return Response(
        pdf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="wound-scan-summary.pdf"'},
    )
