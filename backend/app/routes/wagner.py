"""Clinician-only Wagner estimates and per-scan final grades."""

from datetime import datetime, timezone
from pathlib import Path
from subprocess import SubprocessError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.access import require_scan
from app.database import get_db
from app.models.db import Doctor, Scan, ScanStatus
from app.paths import GAUSSIAN_SPLATTING_DIR
from app.routes.auth import get_current_doctor
from app.services.tissue_service import TissueError, select_frame
from app.services.wagner_service import estimate, estimate_available


router = APIRouter()


class ReviewRequest(BaseModel):
    grade: int | None = Field(strict=True, ge=0, le=5)


def result(scan):
    return {
        "estimated_grade": scan.wagner_estimated_grade,
        "estimate_model": scan.wagner_estimate_model,
        "estimate_frame": scan.wagner_estimate_frame,
        "necrosis_eschar_percent": scan.wagner_necrosis_eschar_percent,
        "reviewed_grade": scan.wagner_reviewed_grade,
        "reviewed_at": scan.wagner_reviewed_at,
        "can_estimate": estimate_available(),
    }


def require_rendered(scan):
    if scan.status != ScanStatus.RENDERED:
        raise HTTPException(status_code=409, detail="Wait for scan processing to finish.")


@router.get("/{scan_id}/wagner")
def get_wagner(scan: Scan = Depends(require_scan)):
    return result(scan)


@router.post("/{scan_id}/wagner")
def generate_estimate(scan: Scan = Depends(require_scan), db: Session = Depends(get_db)):
    require_rendered(scan)
    if not estimate_available():
        raise HTTPException(status_code=503, detail="The Wagner estimate is not configured on this server.")
    frames = Path(GAUSSIAN_SPLATTING_DIR) / "data" / f"scan_{scan.id}" / "input"
    try:
        frame = select_frame(frames)
    except TissueError as exc:
        raise HTTPException(status_code=404, detail="No scan frame is available for the estimate.") from exc

    # Release the read transaction before inference. Updating only estimate
    # fields keeps a doctor's concurrent grade independent of the model run.
    db.rollback()
    try:
        grade, model, necrosis = estimate(frame)
    except (OSError, SubprocessError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="Could not generate a Wagner estimate.") from exc
    scan.wagner_estimated_grade = grade
    scan.wagner_estimate_model = model
    scan.wagner_estimate_frame = frame.name
    scan.wagner_necrosis_eschar_percent = necrosis
    db.commit()
    db.refresh(scan)
    return result(scan)


@router.patch("/{scan_id}/wagner")
def review_grade(payload: ReviewRequest, scan: Scan = Depends(require_scan),
                 doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    require_rendered(scan)
    scan.wagner_reviewed_grade = payload.grade
    scan.wagner_reviewed_by = doctor.id
    scan.wagner_reviewed_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    db.refresh(scan)
    return result(scan)
