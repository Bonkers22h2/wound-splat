"""API, database relationship, security, and edge-case tests for longitudinal monitoring.

Uses an isolated in-memory SQLite database (StaticPool) matching test_auth.py
and test_dashboard_api.py so live woundsplat.db is never touched.
"""
from datetime import datetime, timedelta
from pathlib import Path
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import Base, get_db  # noqa: E402
from app.models.db import (  # noqa: E402
    Doctor,
    DoctorObservation,
    Measurement,
    Patient,
    PatientOwnership,
    Scan,
    ScanStatus,
    TissueResult,
    Wound,
)
from app.security import hash_password  # noqa: E402
from main import app  # noqa: E402

DOCTOR_EMAIL = "dr.santos@metrocare.ph"
DOCTOR_PASSWORD = "LongitudinalPass123!"


def test_review_snapshot_is_atomic_conditional_and_excludes_other_wounds(env):
    client, session = env
    _login(client)
    _seed_patient_and_wound(session)
    url = '/longitudinal/patients/pat-1/review?wound_id=wound-1'
    response = client.get(url)
    assert response.status_code == 200
    body = response.json()
    assert [s['id'] for s in body['scans']] == ['scan-1', 'scan-2', 'scan-3']
    assert body['pending'] == 0 and body['failed'] == 1
    assert body['scans'][0]['measurements']['volume_cm3'] == 6.48
    assert body['summary']['metrics']['volume_cm3']['initial']['value'] == 6.48
    assert body['scans'][2]['measurements'] is None
    assert body['scans'][2]['scale_calibrated'] is False
    assert 'demo_preview' not in str(body)
    assert '/secret' not in str(body)
    etag = response.headers['etag']
    assert client.get(url, headers={'If-None-Match': etag}).status_code == 304
    session.query(Measurement).filter_by(scan_id='scan-1').one().volume_cm3 = 3.25
    session.commit()
    updated = client.get(url, headers={'If-None-Match': etag})
    assert updated.status_code == 200 and updated.headers['etag'] != etag
    assert updated.json()['summary']['metrics']['volume_cm3']['initial']['value'] == 3.25
    assert updated.json()['scans'][0]['measurements']['volume_cm3'] == 3.25


def test_review_snapshot_unassigned_and_authorization_before_etag(env):
    client, session = env
    _login(client)
    _seed_patient_and_wound(session)
    response = client.get('/longitudinal/patients/pat-1/review')
    assert response.status_code == 200
    assert [s['id'] for s in response.json()['scans']] == ['scan-legacy']
    assert response.json()['summary'] is None
    assert response.json()['scans'][0]['scale_calibrated'] is True
    etag = response.headers['etag']
    assert client.get('/longitudinal/patients/pat-1/review?wound_id=wound-2', headers={'If-None-Match': etag}).status_code == 404
    session.query(PatientOwnership).filter_by(patient_id='pat-1').delete()
    session.commit()
    assert client.get('/longitudinal/patients/pat-1/review', headers={'If-None-Match': etag}).status_code == 404
    client.post('/auth/logout')
    assert client.get('/longitudinal/patients/pat-1/review', headers={'If-None-Match': etag}).status_code == 401


def test_review_etag_changes_after_tissue_and_observation_saves(env):
    client, session = env
    _login(client)
    _seed_patient_and_wound(session)
    url = '/longitudinal/patients/pat-1/review?wound_id=wound-1'
    first = client.get(url)
    assert first.status_code == 200
    session.query(TissueResult).filter_by(scan_id='scan-1').one().granulation_percent = 40
    session.commit()
    second = client.get(url, headers={'If-None-Match': first.headers['etag']})
    assert second.status_code == 200
    assert second.json()['scans'][0]['tissue']['percentages']['granulation'] == 40
    assert client.post('/longitudinal/wounds/wound-1/observations', json={'observation_text': 'Review at next visit'}).status_code == 201
    third = client.get(url, headers={'If-None-Match': second.headers['etag']})
    assert third.status_code == 200
    assert third.json()['observations'][0]['observation_text'] == 'Review at next visit'


@pytest.fixture()
def env(monkeypatch):
    monkeypatch.setenv("AUTH_CODE_SECRET", "test-only-secret-32-bytes-long!!")
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()

    doctor = Doctor(
        id="doc-1",
        full_name="Dr. Elena Santos",
        email=DOCTOR_EMAIL,
        password_hash=hash_password(DOCTOR_PASSWORD),
        is_active=True,
    )
    session.add(doctor)
    session.commit()

    def override_get_db():
        try:
            yield session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    # No lifespan here: these HTTP tests must never initialize the live database.
    client = TestClient(app)
    yield client, session
    client.close()
    app.dependency_overrides.clear()
    session.close()
    Base.metadata.drop_all(bind=engine)


def _login(client: TestClient):
    res = client.post(
        "/auth/login",
        json={"email": DOCTOR_EMAIL, "password": DOCTOR_PASSWORD},
    )
    assert res.status_code == 200


def _seed_patient_and_wound(session):
    session.add_all([PatientOwnership(patient_id=f'pat-{i}', doctor_id='doc-1') for i in (1, 2)])
    p1 = Patient(id="pat-1", name="Maria Santos", patient_code="PT-001")
    p2 = Patient(id="pat-2", name="Jose Rizal", patient_code="PT-002")
    w1 = Wound(
        id="wound-1",
        patient_id="pat-1",
        label="Left plantar ulcer",
        anatomical_location="Left plantar",
    )
    w2 = Wound(
        id="wound-2",
        patient_id="pat-2",
        label="Right heel ulcer",
        anatomical_location="Right heel",
    )
    t0 = datetime(2026, 10, 14, 9, 0, 0)

    s1 = Scan(
        id="scan-1", patient_id="pat-1", wound_id="wound-1",
        video_filename="visit1.mp4", video_path="/secret/server/path/v1.mp4",
        output_path="/secret/outputs/s1",
        status=ScanStatus.RENDERED, created_at=t0, assessed_at=t0, completed_at=t0,
        frames_extracted=80, frames_registered=72, registration_rate=90.0,
        reference_object="card", scale_cm_per_unit=1.02,
    )
    s2 = Scan(
        id="scan-2", patient_id="pat-1", wound_id="wound-1",
        video_filename="visit2.mp4", video_path="/secret/server/path/v2.mp4",
        output_path="/secret/outputs/s2",
        status=ScanStatus.RENDERED, created_at=t0 + timedelta(days=7),
        assessed_at=t0 + timedelta(days=7), completed_at=t0 + timedelta(days=7),
        frames_extracted=80, frames_registered=74, registration_rate=92.5,
        reference_object="card", scale_cm_per_unit=1.01,
    )
    # Uncalibrated visit 3 (no tissue analysis)
    s3 = Scan(
        id="scan-3", patient_id="pat-1", wound_id="wound-1",
        video_filename="visit3.mp4", video_path="/secret/server/path/v3.mp4",
        output_path="/secret/outputs/s3",
        status=ScanStatus.RENDERED, created_at=t0 + timedelta(days=14),
        assessed_at=t0 + timedelta(days=14), completed_at=t0 + timedelta(days=14),
        frames_extracted=80, frames_registered=60, registration_rate=75.0,
        reference_object=None, scale_cm_per_unit=None,
    )
    # Incomplete failed scan on same wound
    s4 = Scan(
        id="scan-4", patient_id="pat-1", wound_id="wound-1",
        video_filename="visit4_failed.mp4", video_path="/secret/v4.mp4",
        status=ScanStatus.FAILED, created_at=t0 + timedelta(days=15),
        error_message="COLMAP failed",
    )
    # Legacy unassigned scan belonging to pat-1
    s_unassigned = Scan(
        id="scan-legacy", patient_id="pat-1", wound_id=None,
        video_filename="legacy.mp4", video_path="/secret/legacy.mp4",
        status=ScanStatus.RENDERED, created_at=t0 + timedelta(days=20),
        scale_cm_per_unit=1.0,
    )
    s_failed_unassigned = Scan(
        id="scan-failed-unassigned", patient_id="pat-1", wound_id=None,
        video_filename="failed.mp4", video_path="/secret/failed.mp4",
        status=ScanStatus.FAILED, created_at=t0 + timedelta(days=21),
    )
    # Scan belonging to a different patient/wound (for isolation checks)
    s_other = Scan(
        id="scan-other", patient_id="pat-2", wound_id="wound-2",
        video_filename="other.mp4", video_path="/secret/other.mp4",
        status=ScanStatus.RENDERED, created_at=t0, scale_cm_per_unit=1.0,
    )

    m1 = Measurement(id="m1", scan_id="scan-1", surface_area_cm2=14.82, volume_cm3=6.48, max_depth_mm=7.1, width_cm=4.6, height_cm=4.1)
    m2 = Measurement(id="m2", scan_id="scan-2", surface_area_cm2=13.64, volume_cm3=5.71, max_depth_mm=6.6, width_cm=4.4, height_cm=3.9)
    m3 = Measurement(id="m3", scan_id="scan-3", surface_area_cm2=12.18, volume_cm3=4.92, max_depth_mm=5.9, width_cm=4.1, height_cm=3.7)
    m_other = Measurement(id="m-other", scan_id="scan-other", surface_area_cm2=5.0, volume_cm3=2.0, max_depth_mm=3.0, width_cm=2.0, height_cm=2.0)

    tr1 = TissueResult(
        id="tr1", scan_id="scan-1", frame_filename="frame_01.jpg",
        box_left=10, box_top=10, box_right=100, box_bottom=100,
        granulation_percent=38.0, fibrin_percent=42.0, callus_percent=20.0,
        wound_fraction_of_box=0.24, no_wound_detected=False,
        overlay_path="/secret/overlays/s1.png",
    )
    tr2 = TissueResult(
        id="tr2", scan_id="scan-2", frame_filename="frame_02.jpg",
        box_left=12, box_top=12, box_right=102, box_bottom=102,
        granulation_percent=49.0, fibrin_percent=34.0, callus_percent=17.0,
        wound_fraction_of_box=0.21, no_wound_detected=False,
        overlay_path="/secret/overlays/s2.png",
    )

    session.add_all([
        p1, p2, w1, w2, s1, s2, s3, s4, s_unassigned, s_failed_unassigned,
        s_other, m1, m2, m3, m_other, tr1, tr2,
    ])
    session.commit()


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/longitudinal/patients/pat-1/wounds"),
        ("POST", "/longitudinal/patients/pat-1/wounds"),
        ("GET", "/longitudinal/wounds/wound-1"),
        ("PATCH", "/longitudinal/wounds/wound-1"),
        ("DELETE", "/longitudinal/wounds/wound-1"),
        ("POST", "/longitudinal/wounds/wound-1/scans/scan-legacy"),
        ("DELETE", "/longitudinal/wounds/wound-1/scans/scan-1"),
        ("GET", "/longitudinal/wounds/wound-1/assessments"),
        ("GET", "/longitudinal/wounds/wound-1/summary"),
        ("GET", "/longitudinal/wounds/wound-1/compare"),
        ("GET", "/longitudinal/wounds/wound-1/tissue"),
        ("GET", "/longitudinal/wounds/wound-1/charts"),
        ("GET", "/longitudinal/wounds/wound-1/observations"),
        ("POST", "/longitudinal/wounds/wound-1/observations"),
    ],
)
def test_all_longitudinal_endpoints_require_doctor_session(env, method, path):
    client, session = env
    _seed_patient_and_wound(session)
    res = client.request(method, path, json={})
    assert res.status_code == 401


def test_wound_crud_whitespace_validation_and_unassigned_scans(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    # Blank/whitespace wound label rejected with 422
    bad = client.post("/longitudinal/patients/pat-1/wounds", json={"label": "   "})
    assert bad.status_code == 422

    # Valid creation normalizes whitespace
    created = client.post(
        "/longitudinal/patients/pat-1/wounds",
        json={"label": "  Right   medial  ulcer ", "anatomical_location": "  Right foot "},
    )
    assert created.status_code == 201
    wound = created.json()
    assert wound["label"] == "Right medial ulcer"
    assert wound["anatomical_location"] == "Right foot"

    # List returns both wounds AND unassigned legacy scan
    listed = client.get("/longitudinal/patients/pat-1/wounds")
    assert listed.status_code == 200
    body = listed.json()
    assert len(body["wounds"]) == 2
    assert [s["scan_id"] for s in body["unassigned_scans"]] == ["scan-legacy"]
    assert all(s["status"] != "failed" for s in body["unassigned_scans"])

    # Update wound metadata
    patched = client.patch(
        f"/longitudinal/wounds/{wound['id']}",
        json={"label": "Updated heel ulcer", "is_active": False},
    )
    assert patched.status_code == 200
    assert patched.json()["label"] == "Updated heel ulcer"
    assert patched.json()["is_active"] is False


def test_link_scan_enforces_same_patient_isolation(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    # Linking pat-2's scan to pat-1's wound must be rejected
    cross = client.post("/longitudinal/wounds/wound-1/scans/scan-other")
    assert cross.status_code == 400
    assert "same patient" in cross.json()["detail"].lower()

    # Linking pat-1's legacy unassigned scan succeeds
    ok = client.post(
        "/longitudinal/wounds/wound-1/scans/scan-legacy",
        json={"assessed_at": "2026-11-03T10:00:00Z"},
    )
    assert ok.status_code == 200
    assert ok.json()["wound_id"] == "wound-1"
    assert ok.json()["assessed_at"].endswith("+00:00")


def test_unassign_scan_preserves_scan_and_measurements(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    response = client.delete("/longitudinal/wounds/wound-1/scans/scan-1")
    assert response.status_code == 204
    session.expire_all()
    scan = session.query(Scan).filter_by(id="scan-1").one()
    assert scan.wound_id is None
    assert session.query(Measurement).filter_by(scan_id="scan-1").one().volume_cm3 == 6.48

    patient_wounds = client.get("/longitudinal/patients/pat-1/wounds").json()
    assert [item["scan_id"] for item in patient_wounds["unassigned_scans"]] == [
        "scan-1",
        "scan-legacy",
    ]
    assert [item["scan_id"] for item in client.get(
        "/longitudinal/wounds/wound-1/assessments"
    ).json()["assessments"]] == ["scan-2", "scan-3", "scan-4"]

    wrong_track = client.delete("/longitudinal/wounds/wound-1/scans/scan-other")
    assert wrong_track.status_code == 400
    already_unassigned = client.delete("/longitudinal/wounds/wound-1/scans/scan-1")
    assert already_unassigned.status_code == 404


def test_delete_wound_hides_track_and_preserves_scans_and_observations(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)
    observation = DoctorObservation(
        id="obs-1",
        wound_id="wound-1",
        scan_id="scan-1",
        doctor_id="doc-1",
        observation_text="Keep this note with the archived track.",
    )
    session.add(observation)
    session.commit()

    response = client.delete("/longitudinal/wounds/wound-1")
    assert response.status_code == 204
    session.expire_all()

    wound = session.query(Wound).filter_by(id="wound-1").one()
    assert wound.is_active is False
    assert session.query(Scan).filter_by(wound_id="wound-1").count() == 0
    assert session.query(Scan).filter_by(patient_id="pat-1", wound_id=None).count() == 6
    assert session.query(Measurement).filter_by(scan_id="scan-1").one().volume_cm3 == 6.48
    assert session.query(DoctorObservation).filter_by(id="obs-1").one().observation_text == (
        "Keep this note with the archived track."
    )

    listed = client.get("/longitudinal/patients/pat-1/wounds").json()
    assert [wound["id"] for wound in listed["wounds"]] == []
    assert len(listed["unassigned_scans"]) == 4
    assert all(scan["status"] != "failed" for scan in listed["unassigned_scans"])


def test_assessments_summary_compare_tissue_charts_and_privacy(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    # 1. Chronological assessments + date filtering + invalid range 422
    hist = client.get("/longitudinal/wounds/wound-1/assessments")
    assert hist.status_code == 200
    data = hist.json()
    assert [a["scan_id"] for a in data["assessments"]] == ["scan-1", "scan-2", "scan-3", "scan-4"]
    assert data["assessments"][0]["assessment_date"].endswith("+00:00")
    assert data["assessments"][3]["is_complete"] is False

    complete_only = client.get("/longitudinal/wounds/wound-1/assessments?include_incomplete=false")
    assert [a["scan_id"] for a in complete_only.json()["assessments"]] == ["scan-1", "scan-2", "scan-3"]

    bad_range = client.get(
        "/longitudinal/wounds/wound-1/assessments?start_date=2026-10-28T00:00:00Z&end_date=2026-10-14T00:00:00Z"
    )
    assert bad_range.status_code == 422

    # 2. Summary defaults to calibrated_only (scan-1 and scan-2), excluding uncalibrated scan-3 & failed scan-4
    summary_res = client.get("/longitudinal/wounds/wound-1/summary")
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["metric_basis"] == "calibrated_only"
    assert summary["counts"]["calibrated_assessments"] == 2
    assert summary["counts"]["uncalibrated_complete_assessments"] == 1
    assert summary["counts"]["incomplete_assessments"] == 1
    assert summary["metrics"]["surface_area_cm2"]["initial"]["value"] == 14.82
    assert summary["metrics"]["surface_area_cm2"]["latest"]["value"] == 13.64
    assert summary["metrics"]["surface_area_cm2"]["average"] == 14.23
    assert summary["overall_trend"]["code"] == "decreasing"

    # 3. Pairwise comparison + cross-wound rejection
    comp_res = client.get(
        "/longitudinal/wounds/wound-1/compare?baseline_scan_id=scan-1&comparison_scan_id=scan-3"
    )
    assert comp_res.status_code == 200
    comp = comp_res.json()
    assert comp["days_between"] == 14.0
    assert comp["comparable_scale"] is False
    assert comp["scale_caveat"] is True
    assert comp["geometric_changes"]["surface_area_cm2"]["absolute_change"] is None
    assert comp["tissue_comparison"]["available"] is False
    assert comp["tissue_comparison"]["status"] == "comparison_missing_tissue"

    cross_comp = client.get(
        "/longitudinal/wounds/wound-1/compare?baseline_scan_id=scan-1&comparison_scan_id=scan-other"
    )
    assert cross_comp.status_code == 404

    # 4. Tissue history + charts
    tissue_res = client.get("/longitudinal/wounds/wound-1/tissue")
    assert tissue_res.status_code == 200
    tissue_body = tissue_res.json()
    assert tissue_body["assessments_with_tissue"] == 2
    assert tissue_body["baseline_to_latest_shifts"]["granulation_percent"]["percentage_point_change"] == 11.0

    charts_res = client.get("/longitudinal/wounds/wound-1/charts")
    assert charts_res.status_code == 200
    assert len(charts_res.json()["points"]) == 4

    # 5. Privacy check: no raw filesystem paths or password/token hashes leaked
    for payload_text in (hist.text, summary_res.text, comp_res.text, tissue_res.text, charts_res.text):
        assert "/secret/" not in payload_text
        assert "password_hash" not in payload_text
        assert "token_hash" not in payload_text


def test_doctor_observations_auth_attribution_and_validation(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    # Blank observation rejected with 422
    assert client.post("/longitudinal/wounds/wound-1/observations", json={"observation_text": "  "}).status_code == 422

    # Scan from another wound rejected with 400
    bad_scan = client.post(
        "/longitudinal/wounds/wound-1/observations",
        json={"observation_text": "Wound margins look dry.", "scan_id": "scan-other"},
    )
    assert bad_scan.status_code == 400

    # Valid observation attributed automatically to logged-in Dr. Elena Santos
    created = client.post(
        "/longitudinal/wounds/wound-1/observations",
        json={"observation_text": "  Peri-wound skin intact;   dressing changed. ", "scan_id": "scan-2"},
    )
    assert created.status_code == 201
    obs = created.json()
    assert obs["doctor_id"] == "doc-1"
    assert obs["doctor_name"] == "Dr. Elena Santos"
    assert obs["observation_text"] == "Peri-wound skin intact; dressing changed."
    assert obs["scan_id"] == "scan-2"
    assert obs["observation_type"] == "individual_scan"
    assert obs["scan_ids"] == ["scan-2"]
    assert obs["can_edit"] is True

    listed = client.get("/longitudinal/wounds/wound-1/observations?scan_id=scan-2")
    assert listed.status_code == 200
    assert listed.json()["count"] == 1


def test_assessment_period_observations_preserve_scans_and_revision_history(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    created = client.post(
        "/longitudinal/wounds/wound-1/observations",
        json={
            "observation_text": "Documented findings across follow-up visits.",
            "observation_type": "assessment_period",
            "start_date": "2026-10-14",
            "end_date": "2026-10-28",
        },
    )
    assert created.status_code == 201
    observation = created.json()
    assert observation["scan_id"] is None
    assert observation["observation_type"] == "assessment_period"
    assert observation["start_date"] == "2026-10-14"
    assert observation["end_date"] == "2026-10-28"
    assert observation["scan_ids"] == ["scan-1", "scan-2", "scan-3"]

    edited = client.patch(
        f"/longitudinal/wounds/wound-1/observations/{observation['id']}",
        json={"observation_text": "Updated findings with follow-up context."},
    )
    assert edited.status_code == 200
    assert edited.json()["observation_text"] == "Updated findings with follow-up context."
    assert edited.json()["scan_ids"] == ["scan-1", "scan-2", "scan-3"]
    assert len(edited.json()["revisions"]) == 1
    assert edited.json()["revisions"][0]["observation_text"] == "Documented findings across follow-up visits."

    outside_period = client.post(
        "/longitudinal/wounds/wound-1/observations",
        json={
            "observation_text": "No scans should be selected.",
            "observation_type": "assessment_period",
            "start_date": "2027-01-01",
            "end_date": "2027-01-31",
        },
    )
    assert outside_period.status_code == 422


def test_empty_wound_handles_zero_scans_gracefully(env):
    client, session = env
    _seed_patient_and_wound(session)
    _login(client)

    empty_wound = client.post(
        "/longitudinal/patients/pat-1/wounds",
        json={"label": "Newly tracked heel site"},
    ).json()

    summary = client.get(f"/longitudinal/wounds/{empty_wound['id']}/summary")
    assert summary.status_code == 200
    assert summary.json()["counts"]["total_assessments"] == 0
    assert summary.json()["overall_trend"]["code"] == "insufficient_data"

    charts = client.get(f"/longitudinal/wounds/{empty_wound['id']}/charts")
    assert charts.status_code == 200
    assert charts.json()["points"] == []

    comp = client.get(f"/longitudinal/wounds/{empty_wound['id']}/compare")
    assert comp.status_code == 404
