"""Database-backed coordination for tissue-analysis runs."""

from datetime import datetime, timedelta
import uuid

from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.services.tissue_service import TIMEOUT_SECONDS

from app.models.db import TissueAnalysisRun, TissueRunStatus

STALE_AFTER_SECONDS = TIMEOUT_SECONDS + 60

def claim_run(
    db: Session,
    scan_id: str,
    now: datetime | None = None,
) -> TissueAnalysisRun | None:
    """Atomically claim a scan, or return None when it is already running."""
    now = now or datetime.utcnow()
    cutoff = now - timedelta(seconds=STALE_AFTER_SECONDS)
    new_run_id = str(uuid.uuid4())

    # Reclaim a completed, failed, or stale run in one database operation.
    updated = (
        db.query(TissueAnalysisRun)
        .filter(
            TissueAnalysisRun.scan_id == scan_id,
            or_(
                TissueAnalysisRun.status != TissueRunStatus.RUNNING,
                TissueAnalysisRun.started_at <= cutoff,
            ),
        )
        .update(
            {
                TissueAnalysisRun.run_id: new_run_id,
                TissueAnalysisRun.status: TissueRunStatus.RUNNING,
                TissueAnalysisRun.started_at: now,
                TissueAnalysisRun.finished_at: None,
                TissueAnalysisRun.error_message: None,
            },
            synchronize_session=False,
        )
    )

    if updated:
        db.commit()
        db.expire_all()
        return (
            db.query(TissueAnalysisRun)
            .filter(TissueAnalysisRun.scan_id == scan_id)
            .one()
        )

    existing = (
        db.query(TissueAnalysisRun)
        .filter(TissueAnalysisRun.scan_id == scan_id)
        .one_or_none()
    )
    if existing is not None:
        return None

    run = TissueAnalysisRun(
        scan_id=scan_id,
        run_id=new_run_id,
        status=TissueRunStatus.RUNNING,
        started_at=now,
    )
    db.add(run)

    try:
        db.commit()
    except IntegrityError:
        # Another backend process inserted the run first.
        db.rollback()
        return None

    db.refresh(run)
    return run

def complete_run(
    db: Session,
    run: TissueAnalysisRun,
    now: datetime | None = None,
) -> None:
    """Mark a claimed run as successfully completed."""
    run.status = TissueRunStatus.COMPLETED
    run.finished_at = now or datetime.utcnow()
    run.error_message = None
    db.commit()
    db.refresh(run)


def fail_run(
    db: Session,
    run: TissueAnalysisRun,
    message: str,
    now: datetime | None = None,
) -> None:
    """Mark a claimed run as failed while preserving its coordination record."""
    run.status = TissueRunStatus.FAILED
    run.finished_at = now or datetime.utcnow()
    run.error_message = message
    db.commit()
    db.refresh(run)