"""Scan endpoints: upload, status, and serving pipeline outputs (PLY/splat/mesh)."""
import os
import queue
from pathlib import Path
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.db import Doctor, Measurement, Patient, PatientOwnership, Scan, ScanStatus, Wound
from app.access import owned_patients, owned_scans, require_patient, require_scan
from app.routes.auth import get_current_doctor
from app.paths import UPLOAD_DIR
from app.services.mesh_builder import InsufficientPointsError, build_wound_mesh
from app.services.point_cloud_builder import build_full_point_cloud
from app.services.scale_calibration import REFERENCE_CHOICES
from app.services.scan_outputs import find_latest_iteration_dir
from app.services.video_upload import validate_video_header, save_validated_video
from app.tasks.pipeline_direct import run_pipeline

router = APIRouter()

os.makedirs(UPLOAD_DIR, exist_ok=True)


def _latest_iteration_dir_or_404(scan: Scan) -> str:
    # find the newest training output folder or return a 404
    if not scan.output_path:
        raise HTTPException(status_code=404, detail="No output available")
    pc_dir = os.path.join(scan.output_path, "point_cloud")
    if not os.path.isdir(pc_dir):
        raise HTTPException(status_code=404, detail="point_cloud directory not found")
    latest = find_latest_iteration_dir(scan.output_path)
    if latest is None:
        raise HTTPException(status_code=404, detail="No iteration folder found")
    return latest


def _as_utc(value: datetime | None) -> str | None:
    """Serialise a stored timestamp with an explicit UTC offset.

    Every timestamp we persist comes from datetime.utcnow(), so the values are
    UTC - but they are stored naive, and a naive datetime serialises with no
    timezone designator. The browser's new Date() reads an offset-less
    timestamp as *local* time, which displayed every scan time shifted by the
    viewer's UTC offset (8 hours early in Manila). Labelling them on the way
    out makes the wire format state what the data has always meant, and fixes
    rows already in the database as well as new ones.
    """
    if value is None:
        return None
    # Label a naive value rather than convert it: the wall-clock reading it
    # holds already is UTC, so converting would shift the instant instead.
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def _scan_summary(scan: Scan) -> dict:
    # short scan info used in list views
    return {
        "id": scan.id,
        "wound_id": scan.wound_id,
        "video_filename": scan.video_filename,
        "status": scan.status,
        "created_at": _as_utc(scan.created_at),
        "assessed_at": _as_utc(scan.assessed_at),
        "current_step": scan.current_step,
        "current_step_name": scan.current_step_name,
        "progress_percent": scan.progress_percent,
        "registration_rate": scan.registration_rate,
        "failure_message": _failure_message(scan),
    }


def _failure_message(scan: Scan) -> str | None:
    """Safe guidance for owners; raw subprocess output stays on the server."""
    if scan.status != ScanStatus.FAILED:
        return None
    if scan.error_message == 'Processing interrupted by server restart':
        return 'Processing was interrupted by a server restart. Ask your clinician to resubmit the video.'
    return {
        1: 'Video frames could not be read. Check that the video plays, then upload a supported video.',
        2: 'Camera reconstruction failed. Try a steady, well-lit recording with overlapping views.',
        3: '3D training failed. Ask the operator to check GPU memory and processing logs before resubmitting.',
        4: 'Preview rendering failed. Ask the operator to check the processing logs.',
        5: 'The wound region could not be isolated. Check capture quality and contact the operator.',
        6: 'Wound measurement failed. Ask the operator to review calibration and processing logs.',
        7: 'Report generation failed. Ask the operator to check report output and processing logs.',
    }.get(scan.current_step, 'Scan processing failed. Ask the operator to check the processing logs before resubmitting.')


def _scan_detail(scan: Scan) -> dict:
    # full scan info used on the detail page
    return {
        **_scan_summary(scan),
        "patient_id": scan.patient_id,
        "completed_at": _as_utc(scan.completed_at),
        "frames_extracted": scan.frames_extracted,
        "frames_registered": scan.frames_registered,
    }


def _patient_video_filename(patient: Patient, original_filename: str | None, db: Session) -> str:
    safe_name = "".join(
        character if character.isalnum() or character in "_-" else "_"
        for character in (patient.name or "").strip()
    )
    safe_name = "_".join(part for part in safe_name.split("_") if part) or "Patient"
    original_basename = (original_filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    extension = Path(original_basename).suffix.lower()
    date_uploaded = datetime.now(timezone.utc).date().isoformat()
    base_name = f"{safe_name}_{date_uploaded}"
    filename = f"{base_name}{extension}"
    suffix = 2
    while db.query(Scan.id).filter(
        Scan.patient_id == patient.id,
        Scan.video_filename == filename,
    ).first():
        filename = f"{base_name}_{suffix}{extension}"
        suffix += 1
    return filename


@router.post("/upload/{patient_id}")
async def upload_scan(
    patient_id: str,
    file: UploadFile = File(...),
    reference_object: str | None = Form(None),
    wound_id: str | None = Form(None),
    db: Session = Depends(get_db),
    patient: Patient = Depends(require_patient),
):
    # save the uploaded video and queue it for processing
    if reference_object and reference_object not in REFERENCE_CHOICES:
        raise HTTPException(status_code=422, detail="Unknown reference object")

    normalized_wound_id = wound_id.strip() if isinstance(wound_id, str) and wound_id.strip() else None
    if normalized_wound_id:
        wound = db.query(Wound).filter(Wound.id == normalized_wound_id, Wound.patient_id == patient.id).first()
        if not wound:
            raise HTTPException(status_code=404, detail="Wound not found")
        if wound.patient_id != patient_id:
            raise HTTPException(status_code=400, detail="Wound does not belong to this patient")

    original_filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    extension = validate_video_header(file)
    video_filename = _patient_video_filename(patient, original_filename, db)

    scan_id = str(uuid.uuid4())
    file_path = os.path.join(UPLOAD_DIR, f"{scan_id}{extension}")
    await run_in_threadpool(save_validated_video, file, file_path)

    scan = Scan(
        id=scan_id,
        patient_id=patient_id,
        wound_id=normalized_wound_id,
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
    db.refresh(scan)

    try:
        run_pipeline(scan_id)
    except queue.Full:
        db.delete(scan)
        db.commit()
        os.unlink(file_path)
        raise HTTPException(status_code=503, detail="The scan queue is full. Please try again later.")

    return {
        "scan_id": scan_id,
        "wound_id": normalized_wound_id,
        "status": "queued",
        "message": "Video uploaded and queued for processing",
    }


@router.get("/{scan_id}")
def get_scan(scan: Scan = Depends(require_scan)):
    # return details for one scan
    return _scan_detail(scan)


@router.get("/{scan_id}/measurements")
def get_measurements(scan: Scan = Depends(require_scan)):
    # return the wound measurements once the scan is done
    if scan.status != ScanStatus.RENDERED:
        return {"status": scan.status, "message": "Scan not yet complete"}
    measurement = scan.measurements
    if not measurement:
        raise HTTPException(status_code=404, detail="Measurements not found")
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


@router.get("/{scan_id}/ply")
def get_ply(scan_id: str, full: bool = False, scan: Scan = Depends(require_scan)):
    # serve the point cloud (wound only by default, whole scene with ?full=true)
    latest = _latest_iteration_dir_or_404(scan)

    wound_ply = os.path.join(latest, "wound_only.ply")
    full_rgb = os.path.join(latest, "points_full.ply")
    source = os.path.join(latest, "point_cloud.ply")

    if full and not os.path.exists(full_rgb) and os.path.exists(source):
        try:
            build_full_point_cloud(source, full_rgb)
        except Exception as exc:
            print(f"[{scan_id}] full point cloud build failed (non-critical): {exc}")

    candidates = (full_rgb, wound_ply, source) if full else (wound_ply, full_rgb, source)
    for ply_path in candidates:
        if os.path.exists(ply_path):
            return FileResponse(ply_path, media_type="application/octet-stream",
                                filename=f"wound_{scan_id}.ply")
    raise HTTPException(status_code=404, detail="PLY file not found")


@router.get("/{scan_id}/splat")
def get_splat(scan_id: str, scan: Scan = Depends(require_scan)):
    # serve the gaussian splat ply for the 3d splat viewer
    latest = _latest_iteration_dir_or_404(scan)

    # use the filtered splat if it exists, otherwise the raw one
    clean_ply = os.path.join(latest, "wound_splat.ply")
    full_ply = os.path.join(latest, "point_cloud.ply")
    splat_ply = clean_ply if os.path.exists(clean_ply) else full_ply

    if not os.path.exists(splat_ply):
        raise HTTPException(status_code=404, detail="Gaussian splat PLY not found")

    return FileResponse(splat_ply, media_type="application/octet-stream",
                        filename=f"splat_{scan_id}.ply")


@router.get("/{scan_id}/mesh")
def get_mesh(scan_id: str, scan: Scan = Depends(require_scan)):
    # serve the wound surface mesh, building it the first time it's asked for
    if not scan.output_path:
        raise HTTPException(status_code=404, detail="No output available")
    latest = _latest_iteration_dir_or_404(scan)

    mesh_path = os.path.join(latest, "wound_mesh.ply")
    if not os.path.exists(mesh_path):
        source = os.path.join(latest, "wound_only.ply")
        if not os.path.exists(source):
            source = os.path.join(latest, "point_cloud.ply")
        if not os.path.exists(source):
            raise HTTPException(status_code=404, detail="No point cloud to mesh")
        try:
            build_wound_mesh(source, mesh_path)
        except InsufficientPointsError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    return FileResponse(mesh_path, media_type="application/octet-stream",
                        filename=f"mesh_{scan_id}.ply")


@router.get("/patient/{patient_id}")
def get_patient_scans(patient_id: str, db: Session = Depends(get_db), patient: Patient = Depends(require_patient)):
    # list all scans for a patient
    scans = db.query(Scan).filter(Scan.patient_id == patient_id).order_by(
        Scan.created_at.desc(), Scan.id.desc()
    ).all()
    return [_scan_summary(scan) for scan in scans]


@router.get("/admin/queue")
def get_queue(db: Session = Depends(get_db), doctor: Doctor = Depends(get_current_doctor)):
    # list the 50 most recent scans for the admin queue view
    scans = owned_scans(db, doctor.id).order_by(Scan.created_at.desc()).limit(50).all()
    return [
        {
            **_scan_summary(scan),
            "patient_id": scan.patient_id,
            "completed_at": _as_utc(scan.completed_at),
        }
        for scan in scans
    ]


@router.get("/admin/summary")
def get_admin_summary(db: Session = Depends(get_db), doctor: Doctor = Depends(get_current_doctor)):
    visible_scans = owned_scans(db, doctor.id)
    total_assessments = visible_scans.count()

    completed_assessments = (
        visible_scans
        .filter(Scan.status == ScanStatus.RENDERED)
        .count()
    )

    measurement_count = db.query(Measurement).join(Scan, Measurement.scan_id == Scan.id).join(
        PatientOwnership, PatientOwnership.patient_id == Scan.patient_id
    ).filter(PatientOwnership.doctor_id == doctor.id).count()

    return {
        "patient_count": owned_patients(db, doctor.id).count(),
        "assessment_summary": {
            "total": total_assessments,
            "completed": completed_assessments,
            "with_measurements": measurement_count,
        },
        "processing_status": {
            "queued": (
                visible_scans
                .filter(Scan.status == ScanStatus.QUEUED)
                .count()
            ),
            "processing": (
                visible_scans
                .filter(Scan.status == ScanStatus.PROCESSING)
                .count()
            ),
            "completed": completed_assessments,
            "failed": (
                visible_scans
                .filter(Scan.status == ScanStatus.FAILED)
                .count()
            ),
        },
    }
