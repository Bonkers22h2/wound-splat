from datetime import datetime, timedelta
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models.db import Patient, Scan, TissueRunStatus
from app.services.tissue_runs import (
    STALE_AFTER_SECONDS,
    claim_run,
    complete_run,
    fail_run,
)
def _session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(bind=engine)
    return sessionmaker(bind=engine)(), engine


def _scan(session):
    patient = Patient(name="Test", patient_code="RUN-1")
    scan = Scan(
        patient=patient,
        video_filename="scan.mp4",
        video_path="/uploads/scan.mp4",
    )
    session.add_all([patient, scan])
    session.commit()
    return scan


def test_claiming_a_running_scan_blocks_a_second_claim():
    session, engine = _session()
    scan = _scan(session)
    now = datetime(2026, 12, 6, 22, 30, 0)

    first_claim = claim_run(session, scan.id, now=now)
    second_claim = claim_run(session, scan.id, now=now)

    assert first_claim is not None
    assert first_claim.scan_id == scan.id
    assert first_claim.status == TissueRunStatus.RUNNING
    assert second_claim is None
    
def test_a_stale_running_claim_can_be_reclaimed():
    session, engine = _session()
    scan = _scan(session)
    started_at = datetime(2026, 12, 6, 22, 30, 0)

    first_claim = claim_run(session, scan.id, now=started_at)
    original_run_id = first_claim.run_id

    still_blocked = claim_run(
        session,
        scan.id,
        now=started_at + timedelta(seconds=STALE_AFTER_SECONDS - 1),
    )
    reclaimed = claim_run(
        session,
        scan.id,
        now=started_at + timedelta(seconds=STALE_AFTER_SECONDS),
    )

    assert still_blocked is None
    assert reclaimed is not None
    assert reclaimed.id == first_claim.id
    assert reclaimed.run_id != original_run_id
    assert reclaimed.started_at == (
        started_at + timedelta(seconds=STALE_AFTER_SECONDS)
    )
    
def test_completing_a_run_records_when_it_finished():
    session, engine = _session()
    scan = _scan(session)
    started_at = datetime(2026, 12, 6, 22, 30, 0)
    finished_at = started_at + timedelta(seconds=10)

    run = claim_run(session, scan.id, now=started_at)
    complete_run(session, run, now=finished_at)

    assert run.status == TissueRunStatus.COMPLETED
    assert run.finished_at == finished_at
    assert run.error_message is None


def test_failing_a_run_records_the_error_without_deleting_the_run():
    session, engine = _session()
    scan = _scan(session)
    started_at = datetime(2026, 12, 6, 22, 30, 0)
    failed_at = started_at + timedelta(seconds=10)

    run = claim_run(session, scan.id, now=started_at)
    fail_run(session, run, "checkpoint missing", now=failed_at)

    assert run.status == TissueRunStatus.FAILED
    assert run.finished_at == failed_at
    assert run.error_message == "checkpoint missing"
    assert session.query(type(run)).count() == 1