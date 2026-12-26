from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import PATIENT_PORTAL_COOKIE_NAME
from app.database import Base, get_db
from app.models.db import (
    PatientAccessCode,
    PatientPortalSession,
    Patient,
    Scan,
    ScanStatus,
)
from app.routes import patient_portal
from app.security import hash_patient_access_code, hash_session_token
from main import app
from auth_helpers import setup_test_email, verified_signup


@pytest.fixture
def portal(tmp_path, monkeypatch):
    mailbox = setup_test_email(monkeypatch)
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    app.dependency_overrides[get_db] = lambda: db
    doctor = TestClient(app)
    patient_client = TestClient(app)
    patient_client.test_mailbox = mailbox
    credentials = {"email": "doctor@example.com", "password": "StrongPass123!"}
    verified_signup(doctor, mailbox, {"full_name": "Doctor", **credentials})
    assert doctor.post("/auth/login", json=credentials).status_code == 200
    response = doctor.post("/patients", json={"name": "Patient One", "patient_code": "P-001"})
    assert response.status_code == 200
    patient_id = response.json()["id"]
    monkeypatch.setattr(patient_portal, "UPLOAD_DIR", tmp_path / "uploads")
    (tmp_path / "uploads").mkdir()
    monkeypatch.setattr(patient_portal, "run_pipeline", lambda _: None)
    monkeypatch.setattr('app.services.video_upload.probe_video', lambda _: None)
    try:
        yield doctor, patient_client, db, patient_id, tmp_path
    finally:
        doctor.close()
        patient_client.close()
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()


def _generate_code(doctor, patient_id):
    response = doctor.post(f"/patients/{patient_id}/portal-code")
    assert response.status_code == 200
    return response.json()["code"]


def test_patient_list_reports_latest_access_code_generation_and_use(portal):
    doctor, patient_client, _, patient_id, _ = portal

    patient = doctor.get("/patients").json()[0]
    assert patient["id"] == patient_id
    assert patient["last_portal_code"] is None

    code = _generate_code(doctor, patient_id)
    last_code = doctor.get("/patients").json()[0]["last_portal_code"]
    assert last_code["generated_at"]
    assert last_code["used"] is False
    assert set(last_code) == {"generated_at", "used"}

    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 200
    last_code = doctor.get("/patients").json()[0]["last_portal_code"]
    assert last_code["used"] is True


def test_generated_code_is_hashed_one_time_and_creates_patient_scoped_session(portal):
    doctor, patient_client, db, patient_id, _ = portal
    assert patient_client.get("/patient-portal/scans").status_code == 401
    code = _generate_code(doctor, patient_id)

    access_code = db.query(PatientAccessCode).one()
    assert access_code.token_hash == hash_patient_access_code(code)
    assert code not in access_code.token_hash
    assert access_code.redeemed_at is None

    redemption = patient_client.post("/patient-portal/redeem", json={"code": code.lower()})
    assert redemption.status_code == 200
    assert redemption.json()["patient"]["id"] == patient_id
    assert redemption.json()["patient"]["name"] == "Patient One"
    assert PATIENT_PORTAL_COOKIE_NAME in patient_client.cookies
    assert "httponly" in redemption.headers.get("set-cookie", "").lower()

    portal_session = db.query(PatientPortalSession).one()
    raw_token = patient_client.cookies.get(PATIENT_PORTAL_COOKIE_NAME)
    assert portal_session.token_hash == hash_session_token(raw_token)
    assert portal_session.patient_id == patient_id
    assert patient_client.get("/patient-portal/me").json()["patient"]["id"] == patient_id
    assert patient_client.get("/patients").status_code == 401
    assert patient_client.get("/scans/admin/queue").status_code == 401
    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 401
    assert db.query(PatientAccessCode).one().redeemed_at is not None


def test_only_the_owning_doctor_can_generate_a_patient_code(portal):
    doctor, patient_client, _, patient_id, _ = portal
    credentials = {"email": "other@example.com", "password": "StrongPass123!"}
    verified_signup(patient_client, patient_client.test_mailbox, {"full_name": "Other Doctor", **credentials})
    patient_client.post("/auth/login", json=credentials)

    assert patient_client.post(f"/patients/{patient_id}/portal-code").status_code == 404
    assert doctor.post(f"/patients/{patient_id}/portal-code").status_code == 200


def test_replacement_and_revoke_invalidate_unused_codes(portal):
    doctor, patient_client, _, patient_id, _ = portal
    first_code = _generate_code(doctor, patient_id)
    replacement = _generate_code(doctor, patient_id)
    assert patient_client.post("/patient-portal/redeem", json={"code": first_code}).status_code == 401

    revoked = doctor.post(f"/patients/{patient_id}/portal-code/revoke")
    assert revoked.status_code == 200 and revoked.json()["revoked"] == 1
    assert patient_client.post("/patient-portal/redeem", json={"code": replacement}).status_code == 401


def test_expired_access_code_cannot_be_redeemed(portal):
    doctor, patient_client, db, patient_id, _ = portal
    code = _generate_code(doctor, patient_id)
    access_code = db.query(PatientAccessCode).one()
    access_code.expires_at = datetime.utcnow() - timedelta(minutes=1)
    db.commit()

    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 401


def test_patient_code_redemption_is_rate_limited(portal):
    _, patient_client, _, _, _ = portal
    for _ in range(30):
        assert patient_client.post('/patient-portal/redeem', json={'code': '2222-2222-2222-2222'}).status_code == 401
    assert patient_client.post('/patient-portal/redeem', json={'code': '2222-2222-2222-2222'}).status_code == 429


def test_patient_can_upload_and_only_access_their_own_scan_files(portal):
    doctor, patient_client, db, patient_id, tmp_path = portal
    code = _generate_code(doctor, patient_id)
    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 200

    upload = patient_client.post(
        "/patient-portal/scans/upload",
        files={"file": ("recording.mp4", b"\x00\x00\x00\x18ftypisomsample video", "video/mp4")},
        data={"reference_object": "coin:us_quarter"},
    )
    assert upload.status_code == 200
    scan_id = upload.json()["scan_id"]
    scan = db.query(Scan).filter(Scan.id == scan_id).one()
    assert scan.patient_id == patient_id
    assert scan.status == ScanStatus.QUEUED
    date_uploaded = datetime.now(timezone.utc).date().isoformat()
    assert scan.video_filename == f"Patient_One_{date_uploaded}.mp4"
    assert Path(scan.video_path).name == f"{scan_id}.mp4"
    assert Path(scan.video_path).read_bytes() == b"\x00\x00\x00\x18ftypisomsample video"
    assert patient_client.get("/patient-portal/scans").json()[0]["id"] == scan_id
    assert patient_client.get(f"/patient-portal/scans/{scan_id}").status_code == 200
    assert patient_client.get("/patient-portal/scans/other-patient-scan").status_code == 404

    second_upload = patient_client.post(
        "/patient-portal/scans/upload",
        files={"file": ("another-random-name.mp4", b"\x00\x00\x00\x18ftypisomsecond video", "video/mp4")},
    )
    assert second_upload.status_code == 200
    second_scan = db.query(Scan).filter(Scan.id == second_upload.json()["scan_id"]).one()
    assert second_scan.video_filename == f"Patient_One_{date_uploaded}_2.mp4"


def test_patient_cannot_access_another_patients_scan_or_report(portal):
    doctor, patient_client, db, patient_id, tmp_path = portal
    code = _generate_code(doctor, patient_id)
    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 200
    other_patient = Patient(id="other-patient", name="Other Patient", patient_code="P-002")
    db.add(other_patient)

    output = tmp_path / "output" / "point_cloud" / "iteration_1"
    output.mkdir(parents=True)
    for filename in ("wound_only.ply", "points_full.ply", "point_cloud.ply", "wound_splat.ply", "wound_mesh.ply"):
        (output / filename).write_bytes(b"private geometry")
    report = tmp_path / "output" / "report.pdf"
    report.write_bytes(b"private report")
    db.add_all([
        Scan(id="own-scan", patient_id=patient_id, video_filename="own.mp4", video_path="/unused",
             status=ScanStatus.RENDERED, output_path=str(tmp_path / "output")),
        Scan(id="foreign-scan", patient_id=other_patient.id, video_filename="foreign.mp4", video_path="/unused",
             status=ScanStatus.RENDERED, output_path=str(tmp_path / "output")),
    ])
    db.commit()

    assert patient_client.get("/patient-portal/scans/own-scan/ply").status_code == 200
    summary = patient_client.get("/patient-portal/reports/own-scan/pdf")
    assert summary.status_code == 200
    assert summary.content.startswith(b"%PDF")
    assert summary.headers["content-type"] == "application/pdf"
    assert patient_client.get("/patient-portal/scans/foreign-scan/ply").status_code == 404
    assert patient_client.get("/patient-portal/reports/foreign-scan/pdf").status_code == 404


def test_expired_patient_sessions_are_rejected(portal):
    _, patient_client, db, patient_id, _ = portal
    code = _generate_code(portal[0], patient_id)
    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 200
    session = db.query(PatientPortalSession).one()
    session.expires_at = datetime.utcnow() - timedelta(minutes=1)
    db.commit()

    assert patient_client.get("/patient-portal/me").status_code == 401
    db.refresh(session)
    assert session.revoked_at is not None


def test_patient_logout_revokes_the_portal_session(portal):
    _, patient_client, db, patient_id, _ = portal
    code = _generate_code(portal[0], patient_id)
    assert patient_client.post("/patient-portal/redeem", json={"code": code}).status_code == 200

    assert patient_client.post("/patient-portal/logout").status_code == 204
    assert patient_client.get("/patient-portal/me").status_code == 401
    assert db.query(PatientPortalSession).one().revoked_at is not None
