"""Real HTTP/session tests: removing an ownership check must disclose data here."""
from datetime import datetime, timezone
from pathlib import Path
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.database import Base, get_db
from app.models.db import Measurement, Patient, Scan, ScanStatus, TissueResult
from app.routes import scans, tissue
from main import app
from auth_helpers import setup_test_email, verified_signup


@pytest.fixture
def accounts(tmp_path, monkeypatch):
    mailbox = setup_test_email(monkeypatch)
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    app.dependency_overrides[get_db] = lambda: db
    clients = [TestClient(app), TestClient(app), TestClient(app)]
    for api in clients:
        api.test_mailbox = mailbox
    doctors, patients = [], []
    for i, api in enumerate(clients[:2]):
        credentials = {'email': f'doctor{i}@example.com', 'password': 'StrongPass123!'}
        doctors.append(verified_signup(api, mailbox, {'full_name': f'Doctor {i}', **credentials}).json()['id'])
        assert api.post('/auth/login', json=credentials).status_code == 200
        response = api.post('/patients', json={'name': f'Patient {i}', 'patient_code': f'P-{i}', 'doctor_id': 'spoofed'})
        assert response.status_code == 200
        patients.append(response.json()['id'])
    root = tmp_path / 'output'
    iteration = root / 'point_cloud' / 'iteration_1'
    iteration.mkdir(parents=True)
    for name in ['wound_only.ply', 'points_full.ply', 'point_cloud.ply', 'wound_splat.ply', 'wound_mesh.ply']:
        (iteration / name).write_bytes(b'private-geometry')
    (root / "report.pdf").write_bytes(b"private-patient-report")
    (root / "doctor_report.pdf").write_bytes(b"private-doctor-report")
    (root / 'overlay.png').write_bytes(b'private-overlay')
    (root / 'frame.jpg').write_bytes(b'private-frame')
    monkeypatch.setattr(tissue, 'select_frame', lambda _: root / 'frame.jpg')
    monkeypatch.setattr(scans, 'UPLOAD_DIR', tmp_path / 'uploads')
    (tmp_path / 'uploads').mkdir()
    monkeypatch.setattr(scans, 'run_pipeline', lambda _: None)
    monkeypatch.setattr('app.services.video_upload.probe_video', lambda _: None)
    monkeypatch.setattr(tissue, 'analyse', lambda *args: pytest.fail('Unauthorized analysis ran'))
    for i, patient_id in enumerate(patients):
        db.add(Scan(id=f'scan-{i}', patient_id=patient_id, video_filename=f'private-{i}.mp4', video_path='/unused', status=ScanStatus.RENDERED, output_path=str(root)))
        db.add(Measurement(scan_id=f'scan-{i}', volume_cm3=i + 1))
        db.add(TissueResult(scan_id=f'scan-{i}', frame_filename='frame.jpg', box_left=0, box_top=0, box_right=10, box_bottom=10, granulation_percent=70, overlay_path=str(root / 'overlay.png')))
    db.add(Patient(id='unowned', name='Legacy patient', patient_code='OLD'))
    db.add(Scan(id='legacy-scan', patient_id='unowned', video_filename='legacy.mp4', video_path='/unused', status=ScanStatus.RENDERED, output_path=str(root)))
    db.commit()
    try:
        yield clients, db, patients, doctors, tmp_path
    finally:
        for api in clients:
            api.close()
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()


def test_patient_lists_and_new_account_are_private(accounts):
    clients, _, patients, _, _ = accounts
    for i, api in enumerate(clients[:2]):
        assert [p['id'] for p in api.get('/patients').json()] == [patients[i]]
    new = clients[2]
    credentials = {'email': 'new@example.com', 'password': 'StrongPass123!'}
    verified_signup(new, new.test_mailbox, {'full_name': 'New Doctor', **credentials})
    new.post('/auth/login', json=credentials)
    assert new.get('/patients').json() == []
    assert new.get('/scans/admin/queue').json() == []
    assert new.get('/scans/admin/summary').json()['patient_count'] == 0


def test_patient_identifiers_do_not_disclose_other_clinicians_records(accounts):
    clients, _, patients, _, _ = accounts
    result = clients[1].post('/patients', json={'name': 'Another patient', 'patient_code': 'P-0'})
    assert result.status_code == 200
    assert result.json()['patient_code'] == 'P-0'
    assert result.json()['id'] != patients[0]
    assert clients[1].get(f'/patients/{patients[0]}').status_code == 404
    assert clients[1].post('/patients', json={'name': 'Duplicate', 'patient_code': 'P-0'}).status_code == 400


def test_demo_measurements_are_separate_and_owner_only(accounts):
    from app.models.db import DemoMeasurement
    clients, db, _, _, _ = accounts
    db.add(DemoMeasurement(scan_id='scan-0', surface_area_cm2=12, volume_cm3=4,
                           max_depth_mm=6, width_cm=4, height_cm=3))
    db.commit()
    result = clients[0].get('/scans/scan-0/measurements').json()
    assert result['volume_cm3'] == 1
    assert result['scale_calibrated'] is False
    assert result['demo_preview']['synthetic'] is True
    assert result['demo_preview']['volume_cm3'] == 4
    assert clients[1].get('/scans/scan-0/measurements').status_code == 404
    assert clients[2].get('/scans/scan-0/measurements').status_code == 401
    assert clients[1].get('/scans/scan-1/measurements').json()['demo_preview'] is None


def test_queue_summary_and_patient_history_are_private(accounts):
    clients, _, patients, _, _ = accounts
    for i, api in enumerate(clients[:2]):
        assert [s['id'] for s in api.get('/scans/admin/queue').json()] == [f'scan-{i}']
        assert api.get('/scans/admin/summary').json() == {
            'patient_count': 1,
            'assessment_summary': {'total': 1, 'completed': 1, 'with_measurements': 1},
            'processing_status': {'queued': 0, 'processing': 0, 'completed': 1, 'failed': 0},
        }
        assert api.get(f'/patients/{patients[i]}').status_code == 200
        assert len(api.get(f'/scans/patient/{patients[i]}').json()) == 1
        for foreign in [patients[1-i], 'unowned', 'nonexistent']:
            assert api.get(f'/patients/{foreign}').status_code == 404
            assert api.get(f'/scans/patient/{foreign}').status_code == 404


@pytest.mark.parametrize('path', [
    '/scans/{id}', '/scans/{id}/measurements', '/scans/{id}/ply', '/scans/{id}/ply?full=true',
    '/scans/{id}/splat', '/scans/{id}/mesh', '/scans/{id}/tissue', '/scans/{id}/tissue/frame',
    '/scans/{id}/tissue/overlay', '/reports/{id}/pdf',
])
def test_direct_resources_require_the_owner_even_when_files_exist(accounts, path):
    clients, _, _, _, _ = accounts
    for i, api in enumerate(clients[:2]):
        own = api.get(path.format(id=f'scan-{i}'))
        assert own.status_code == 200
        if path == "/reports/{id}/pdf":
            assert own.content == b"private-doctor-report"
        for foreign in [f'scan-{1-i}', 'legacy-scan', 'missing']:
            denied = api.get(path.format(id=foreign))
            assert denied.status_code == 404
            assert 'no-store' in denied.headers.get('cache-control', '')
        assert 'no-store' in own.headers.get('cache-control', '')
    assert clients[2].get(path.format(id='scan-0')).status_code == 401


def test_clinician_report_download_falls_back_to_legacy_report(accounts):
    clients, _, _, _, tmp_path = accounts
    (tmp_path / 'output' / 'doctor_report.pdf').unlink()

    response = clients[0].get('/reports/scan-0/pdf')

    assert response.status_code == 200
    assert response.content == b'private-patient-report'


def test_foreign_upload_and_analysis_cannot_write_or_run(accounts):
    clients, db, patients, _, tmp_path = accounts
    api = clients[1]
    for patient in [patients[0], 'unowned']:
        assert api.post(f'/scans/upload/{patient}', files={'file': ('v.mp4', b'private video', 'video/mp4')}).status_code == 404
    for scan in ['scan-0', 'legacy-scan']:
        assert api.post(f'/scans/{scan}/tissue', json={'left': 0, 'top': 0, 'right': 10, 'bottom': 10}).status_code == 404
    assert db.query(Scan).count() == 3
    assert db.query(TissueResult).count() == 2
    assert list((tmp_path / 'uploads').iterdir()) == []
    own = api.post(f'/scans/upload/{patients[1]}', files={'file': ('v.mp4', b'\x00\x00\x00\x18ftypisomown video', 'video/mp4')})
    assert own.status_code == 200
    uploaded_scan = db.query(Scan).filter(Scan.id == own.json()['scan_id']).one()
    date_uploaded = datetime.now(timezone.utc).date().isoformat()
    assert uploaded_scan.video_filename == f'Patient_1_{date_uploaded}.mp4'
    assert Path(uploaded_scan.video_path).name == f"{uploaded_scan.id}.mp4"
    assert clients[0].get(f'/scans/{own.json()["scan_id"]}').status_code == 404
