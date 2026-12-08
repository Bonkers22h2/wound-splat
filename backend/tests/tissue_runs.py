"""Database-backed coordination for tissue-analysis runs."""

from datetime import datetime
import uuid

from sqlalchemy.orm import Session

from app.models.db import TissueAnalysisRun, TissueRunStatus


def claim_run(
    db: Session,
    scan_id: str,
    now: datetime | None = None,
) -> TissueAnalysisRun | None:
    """Claim a scan for analysis, or return None when it is already running."""
    now = now or datetime.utcnow()

    run = (
        db.query(TissueAnalysisRun)
        .filter(TissueAnalysisRun.scan_id == scan_id)
        .one_or_none()
    )

    if run is not None and run.status == TissueRunStatus.RUNNING:
        return None

    if run is None:
        run = TissueAnalysisRun(
            scan_id=scan_id,
            run_id=str(uuid.uuid4()),
            status=TissueRunStatus.RUNNING,
            started_at=now,
        )
        db.add(run)
    else:
        run.run_id = str(uuid.uuid4())
        run.status = TissueRunStatus.RUNNING
        run.started_at = now
        run.finished_at = None
        run.error_message = None

    db.commit()
    db.refresh(run)
    return run