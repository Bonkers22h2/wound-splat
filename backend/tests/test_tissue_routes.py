import numpy as np
import pytest
from PIL import Image
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from pathlib import Path

from app.database import Base, get_db
from app.models.db import (
    Doctor,
    Patient,
    PatientOwnership,
    Scan,
    ScanStatus,
    TissueAnalysisRun,
    TissueResult,
    TissueRunStatus,
)
from app.routes.auth import get_current_doctor
from app.routes import tissue
from app.services.tissue_service import TissueError

ANALYSED = {
    "frame": "/frames/0004.jpg",
    "box": [10, 20, 110, 220],
    "wound_fraction_of_box": 0.21,
    "percentages": {"fibrin": 10.0, "granulation": 70.0, "callus": 20.0},
    "no_wound_detected": False,
    "overlay": "/out/tissue_overlay.png",
    "model": {
        "checkpoint_filename": "tissue_custom_80_20.pt",
        "checkpoint_sha256": "a" * 64,
        "contract_version": "tissue-segmentation-v1",
    },
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    session = Session()

    patient = Patient(name="Test", patient_code="T-1")
    rendered = Scan(id="scan-done", patient=patient, video_filename="v.mp4",
                    video_path="/v.mp4", status=ScanStatus.RENDERED)
    processing = Scan(id="scan-busy", patient=patient, video_filename="v.mp4",
                      video_path="/v.mp4", status=ScanStatus.PROCESSING)
    session.add_all([patient, rendered, processing])
    doctor = Doctor(id='tissue-doctor', full_name='Test Doctor', email='tissue@example.com', password_hash='unused')
    session.add(doctor)
    session.flush()
    session.add(PatientOwnership(patient_id=patient.id, doctor_id=doctor.id))
    session.commit()

    frames = tmp_path / "data" / "scan_scan-done" / "input"
    frames.mkdir(parents=True)
    # A real JPEG, not a placeholder: frame selection reads it to measure
    # sharpness, so a fake byte string would fail before reaching the route.
    Image.fromarray(np.full((32, 32, 3), 128, dtype=np.uint8)).save(frames / "0001.jpg")
    monkeypatch.setattr(tissue, "GAUSSIAN_SPLATTING_DIR", tmp_path)
    monkeypatch.setattr(tissue, "analyse", lambda *a, **k: dict(ANALYSED))

    app = FastAPI()
    app.include_router(tissue.router, prefix="/scans")
    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[get_current_doctor] = lambda: doctor
    yield TestClient(app), session


def test_analysing_a_scan_stores_and_returns_the_percentages(client):
    api, session = client

    response = api.post("/scans/scan-done/tissue",
                        json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert response.status_code == 200
    assert response.json()["percentages"]["granulation"] == 70.0
    stored = session.query(TissueResult).one()
    assert stored.granulation_percent == 70.0
    assert stored.frame_filename == "0004.jpg"
    assert stored.model_checkpoint_filename == "tissue_custom_80_20.pt"
    assert stored.model_checkpoint_sha256 == "a" * 64
    assert stored.model_contract_version == "tissue-segmentation-v1"

def test_analysing_without_model_metadata_keeps_trace_fields_empty(
    client, monkeypatch
):
    api, session = client
    legacy_result = dict(ANALYSED)
    legacy_result.pop("model")

    monkeypatch.setattr(
        tissue,
        "analyse",
        lambda *args, **kwargs: legacy_result,
    )

    response = api.post(
        "/scans/scan-done/tissue",
        json={"left": 10, "top": 20, "right": 110, "bottom": 220},
    )

    assert response.status_code == 200
    assert "model" not in response.json()

    stored = session.query(TissueResult).one()
    assert stored.model_checkpoint_filename is None
    assert stored.model_checkpoint_sha256 is None
    assert stored.model_contract_version is None


def test_analysing_an_unknown_scan_returns_404(client):
    api, _ = client

    response = api.post("/scans/nope/tissue",
                        json={"left": 1, "top": 2, "right": 3, "bottom": 4})

    assert response.status_code == 404


def test_analysing_a_scan_that_has_not_finished_returns_409(client):
    # Frames only exist once the scan has run, so this would otherwise fail
    # deep inside the subprocess with a confusing message.
    api, _ = client

    response = api.post("/scans/scan-busy/tissue",
                        json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert response.status_code == 409

def test_analysing_a_scan_already_running_tissue_analysis_returns_409(
    client, monkeypatch
):
    api, session = client
    session.add(
        TissueAnalysisRun(
            scan_id="scan-done",
            run_id="already-running",
            status=TissueRunStatus.RUNNING,
        )
    )
    session.commit()

    calls = []

    def should_not_run(*args, **kwargs):
        calls.append((args, kwargs))
        return dict(ANALYSED)

    monkeypatch.setattr(tissue, "analyse", should_not_run)

    response = api.post(
        "/scans/scan-done/tissue",
        json={"left": 10, "top": 20, "right": 110, "bottom": 220},
    )

    assert response.status_code == 409
    assert calls == []


def test_a_backwards_box_is_rejected_as_a_client_error_not_a_server_error(client):
    api, _ = client

    response = api.post("/scans/scan-done/tissue",
                        json={"left": 110, "top": 20, "right": 10, "bottom": 220})

    assert response.status_code == 400


def test_a_failure_inside_the_model_is_reported_not_stored(client, monkeypatch):
    api, session = client

    def boom(*args, **kwargs):
        raise TissueError("checkpoint missing")

    monkeypatch.setattr(tissue, "analyse", boom)
    response = api.post("/scans/scan-done/tissue",
                        json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert response.status_code == 500
    assert "checkpoint missing" in response.json()["detail"]
    assert session.query(TissueResult).count() == 0


def test_a_no_wound_result_is_stored_without_percentages(client, monkeypatch):
    api, session = client
    monkeypatch.setattr(tissue, "analyse", lambda *a, **k: {
        **ANALYSED, "percentages": None, "no_wound_detected": True,
        "wound_fraction_of_box": 0.002,
    })

    response = api.post("/scans/scan-done/tissue",
                        json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert response.status_code == 200
    assert response.json()["no_wound_detected"] is True
    stored = session.query(TissueResult).one()
    assert stored.granulation_percent is None


def test_reanalysing_replaces_the_previous_result_rather_than_adding_one(client):
    api, session = client
    body = {"left": 10, "top": 20, "right": 110, "bottom": 220}

    api.post("/scans/scan-done/tissue", json=body)
    api.post("/scans/scan-done/tissue", json={**body, "right": 120})

    assert session.query(TissueResult).count() == 1
    assert session.query(TissueResult).one().box_right == 120


def test_fetching_a_result_that_does_not_exist_returns_404(client):
    api, _ = client

    assert api.get("/scans/scan-done/tissue").status_code == 404


@pytest.mark.parametrize("necrosis", [None, 15.0])
def test_fetching_a_stored_result_returns_it(client, monkeypatch, necrosis):
    api, _ = client
    percentages = dict(ANALYSED["percentages"])
    if necrosis is not None:
        percentages.update(callus=5.0, necrosis_eschar=necrosis)
    monkeypatch.setattr(
        tissue, "analyse", lambda *args, **kwargs: {**ANALYSED, "percentages": percentages},
    )
    created = api.post("/scans/scan-done/tissue",
                       json={"left": 10, "top": 20, "right": 110, "bottom": 220})
    assert created.status_code == 200

    response = api.get("/scans/scan-done/tissue")

    assert response.status_code == 200
    assert response.json()["percentages"]["fibrin"] == 10.0
    assert response.json()["percentages"]["necrosis_eschar"] == necrosis


def test_the_frame_to_draw_on_is_served_as_an_image(client):
    # The user needs to see the photo before they can box the wound on it.
    api, _ = client

    response = api.get("/scans/scan-done/tissue/frame")

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"


def test_the_frame_endpoint_is_404_when_the_scan_has_no_frames(client):
    api, _ = client

    assert api.get("/scans/scan-busy/tissue/frame").status_code == 404


def test_the_report_is_rebuilt_so_it_includes_the_tissue_section(client, monkeypatch):
    # The PDF is written during the pipeline, before any box exists, so it
    # must be regenerated once tissue results are in.
    api, _ = client
    rebuilt = []
    monkeypatch.setattr(tissue, "rebuild_report_with_tissue",
                        lambda scan, result: rebuilt.append(result) or True)

    api.post("/scans/scan-done/tissue",
             json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert len(rebuilt) == 1
    assert rebuilt[0].granulation_percent == 70.0


def test_a_failing_report_rebuild_does_not_lose_the_tissue_result(client, monkeypatch):
    # A stale PDF is a far smaller problem than discarding a result that has
    # already been computed and stored.
    api, session = client

    def boom(scan, result):
        raise RuntimeError("reportlab exploded")

    monkeypatch.setattr(tissue, "rebuild_report_with_tissue", boom)
    response = api.post("/scans/scan-done/tissue",
                        json={"left": 10, "top": 20, "right": 110, "bottom": 220})

    assert response.status_code == 200
    assert session.query(TissueResult).one().granulation_percent == 70.0

def test_reanalysis_uses_a_new_output_folder_each_time(
    client, monkeypatch, tmp_path
):
    api, session = client
    output_root = tmp_path / "outputs"
    captured_outdirs = []

    def record_outdir(frames_dir, box, outdir):
        captured_outdirs.append(outdir)
        return dict(ANALYSED)

    monkeypatch.setattr(tissue, "OUTPUT_DIR", output_root)
    monkeypatch.setattr(tissue, "analyse", record_outdir)

    body = {"left": 10, "top": 20, "right": 110, "bottom": 220}

    first = api.post("/scans/scan-done/tissue", json=body)
    second = api.post("/scans/scan-done/tissue", json=body)

    assert first.status_code == 200
    assert second.status_code == 200
    assert len(captured_outdirs) == 2
    assert captured_outdirs[0] != captured_outdirs[1]

    current_run = session.query(TissueAnalysisRun).one()
    assert Path(captured_outdirs[1]).name == current_run.run_id
    assert Path(captured_outdirs[1]).parent == (
        output_root / "scan_scan-done" / "tissue"
    )

def test_failed_reanalysis_keeps_the_previous_result_and_overlay(
    client, monkeypatch
):
    api, session = client
    body = {"left": 10, "top": 20, "right": 110, "bottom": 220}

    first = api.post("/scans/scan-done/tissue", json=body)
    assert first.status_code == 200

    previous = session.query(TissueResult).one()
    previous_box_right = previous.box_right
    previous_overlay = previous.overlay_path

    def boom(*args, **kwargs):
        raise TissueError("checkpoint missing")

    monkeypatch.setattr(tissue, "analyse", boom)

    second = api.post(
        "/scans/scan-done/tissue",
        json={**body, "right": 120},
    )

    assert second.status_code == 500

    stored = session.query(TissueResult).one()
    run = session.query(TissueAnalysisRun).one()

    assert stored.box_right == previous_box_right
    assert stored.overlay_path == previous_overlay
    assert run.status == TissueRunStatus.FAILED
    assert run.error_message == "checkpoint missing"
