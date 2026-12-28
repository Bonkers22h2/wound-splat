from io import BytesIO
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfReader
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models.db import Doctor, Patient, PatientOwnership, Scan, ScanStatus
from app.routes import patient_portal, reports, wagner
from app.routes.auth import get_current_doctor


@pytest.fixture
def setup(tmp_path, monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    with sessions() as db:
        db.add_all([
            Doctor(id="owner", email="owner@example.invalid", full_name="Demo Clinician", password_hash="unused"),
            Doctor(id="other", email="other@example.invalid", full_name="Other Clinician", password_hash="unused"),
            Patient(id="demo", name="Demo", patient_code="DEMO"),
        ])
        db.flush()
        db.add(PatientOwnership(patient_id="demo", doctor_id="owner"))
        db.add(Scan(id="example", patient_id="demo", video_filename="demo.mp4", video_path="/demo.mp4",
                    status=ScanStatus.RENDERED, output_path=str(tmp_path)))
        db.commit()

    frames = tmp_path / "data" / "scan_example" / "input"
    frames.mkdir(parents=True)
    Image.new("RGB", (32, 32), "white").save(frames / "0001.jpg")
    monkeypatch.setattr(wagner, "GAUSSIAN_SPLATTING_DIR", tmp_path)
    monkeypatch.setattr(wagner, "estimate_available", lambda: True)
    monkeypatch.setattr(wagner, "estimate", lambda image: (3, "test-model", 15.5))
    app = FastAPI()
    app.include_router(wagner.router, prefix="/scans")
    app.include_router(reports.router, prefix="/reports")
    app.include_router(patient_portal.router, prefix="/patient-portal")
    caller = {"id": "owner"}

    def database():
        with sessions() as db:
            yield db

    def doctor():
        with sessions() as db:
            return db.get(Doctor, caller["id"])

    def patient():
        with sessions() as db:
            return db.get(Patient, "demo")

    app.dependency_overrides.update({
        get_db: database, get_current_doctor: doctor, patient_portal.require_portal_patient: patient,
    })
    yield TestClient(app), caller, sessions
    engine.dispose()


def pdf_text(response):
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/pdf")
    return " ".join(page.extract_text() for page in PdfReader(BytesIO(response.content)).pages)


def test_estimate_and_recorded_grade_stay_independent_in_ui_api_and_reports(setup, monkeypatch):
    client, _, sessions = setup
    url = "/scans/example/wagner"
    empty = client.get(url).json()
    assert empty["reviewed_grade"] is None
    assert empty["necrosis_eschar_percent"] is None
    generated = client.post(url).json()
    assert generated["estimated_grade"] == 3
    assert generated["necrosis_eschar_percent"] == 15.5
    assert client.patch(url, json={"grade": 0}).json()["reviewed_grade"] == 0

    monkeypatch.setattr(wagner, "estimate", lambda image: (2, "test-model", 0.0))
    updated = client.post(url).json()
    assert updated["estimated_grade"] == 2
    assert updated["reviewed_grade"] == 0
    assert updated["estimate_frame"] == "0001.jpg"
    assert client.get(url).json()["necrosis_eschar_percent"] == 0.0
    with sessions() as db:
        assert db.get(Scan, "example").wagner_reviewed_by == "owner"

    clinician = pdf_text(client.get("/reports/example/pdf"))
    patient = pdf_text(client.get("/patient-portal/reports/example/pdf"))
    assert "Photo-based estimate: Grade 2" in clinician
    assert "Model-detected necrosis/eschar: Not detected" in clinician
    assert "Clinician-recorded Wagner grade: Grade 0" in clinician
    assert "Wagner grade recorded by your doctor: 0" in patient
    assert "Antas ng Wagner" in patient
    assert "Photo-based estimate" not in patient
    assert "Model-detected necrosis/eschar" not in patient

    monkeypatch.setattr(wagner, "estimate", lambda image: (2, "test-model", 0.05))
    assert client.post(url).status_code == 200
    assert "Detected (<0.1% of estimated wound area)" in pdf_text(client.get("/reports/example/pdf"))

    assert client.patch(url, json={"grade": None}).json()["reviewed_grade"] is None
    assert "Clinician-recorded Wagner grade: Not assessed" in pdf_text(client.get("/reports/example/pdf"))
    assert "Wagner grade recorded" not in pdf_text(client.get("/patient-portal/reports/example/pdf"))


def test_ownership_validation_and_optional_checkpoint(setup, monkeypatch):
    client, caller, _ = setup
    url = "/scans/example/wagner"
    for value in (True, "2", 1.5, 6, -1):
        assert client.patch(url, json={"grade": value}).status_code == 422
    monkeypatch.setattr(wagner, "estimate_available", lambda: False)
    assert client.get(url).json()["can_estimate"] is False
    assert client.post(url).status_code == 503
    assert client.patch(url, json={"grade": 5}).json()["reviewed_grade"] == 5
    caller["id"] = "other"
    assert client.get(url).status_code == 404
    assert client.post(url).status_code == 404
    assert client.patch(url, json={"grade": 1}).status_code == 404


def test_ungradable_image_does_not_set_the_recorded_grade(setup, monkeypatch):
    client, _, _ = setup
    url = "/scans/example/wagner"
    assert client.patch(url, json={"grade": 4}).status_code == 200
    monkeypatch.setattr(wagner, "estimate", lambda image: (None, "test-model", None))
    response = client.post(url).json()
    assert response["estimated_grade"] is None
    assert response["estimate_model"] == "test-model"
    assert response["necrosis_eschar_percent"] is None
    assert response["reviewed_grade"] == 4
