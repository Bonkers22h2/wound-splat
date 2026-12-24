"""Security checks use only in-memory requests and temporary files."""
import json
import io
import os
import queue
import shutil
import stat
import subprocess
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient

from app import upload_limits
from app.services.video_upload import probe_video, save_validated_video
from main import app
from test_doctor_isolation import accounts
from test_patient_portal import portal


def test_clinician_rejects_non_video_and_fake_video_without_creating_scan(accounts):
    clients, db, patients, _, tmp_path = accounts
    for filename, payload in [('note.txt', b'not a video'), ('fake.mp4', b'not a video at all')]:
        response = clients[0].post(f'/scans/upload/{patients[0]}', files={'file': (filename, payload, 'video/mp4')})
        assert response.status_code == 422
    assert list((tmp_path / 'uploads').iterdir()) == []


def test_invalid_video_probe_deletes_uploaded_file(accounts, monkeypatch):
    clients, _, patients, _, tmp_path = accounts
    def reject(_):
        raise HTTPException(status_code=422, detail='Invalid video')
    monkeypatch.setattr('app.services.video_upload.probe_video', reject)
    response = clients[0].post(f'/scans/upload/{patients[0]}', files={'file': ('fake.mp4', b'\x00\x00\x00\x18ftypisominvalid', 'video/mp4')})
    assert response.status_code == 422
    assert list((tmp_path / 'uploads').iterdir()) == []


def test_full_processing_queue_rejects_upload_without_orphan_data(accounts, monkeypatch):
    from app.models.db import Scan
    clients, db, patients, _, tmp_path = accounts
    def full(_):
        raise queue.Full
    monkeypatch.setattr('app.routes.scans.run_pipeline', full)
    count = db.query(Scan).count()
    response = clients[0].post(f'/scans/upload/{patients[0]}', files={'file': ('video.mp4', b'\x00\x00\x00\x18ftypisomtest video', 'video/mp4')})
    assert response.status_code == 503
    assert db.query(Scan).count() == count
    assert list((tmp_path / 'uploads').iterdir()) == []


def test_patient_upload_rejects_non_video_and_full_queue(portal, monkeypatch):
    from app.models.db import Scan
    doctor, patient_client, db, patient_id, tmp_path = portal
    code = doctor.post(f'/patients/{patient_id}/portal-code').json()['code']
    assert patient_client.post('/patient-portal/redeem', json={'code': code}).status_code == 200
    invalid = patient_client.post('/patient-portal/scans/upload', files={'file': ('fake.mp4', b'not a real video', 'video/mp4')})
    assert invalid.status_code == 422
    def full(_):
        raise queue.Full
    monkeypatch.setattr('app.routes.patient_portal.run_pipeline', full)
    count = db.query(Scan).count()
    result = patient_client.post('/patient-portal/scans/upload', files={'file': ('video.mp4', b'\x00\x00\x00\x18ftypisomtest video', 'video/mp4')})
    assert result.status_code == 503
    assert db.query(Scan).count() == count
    assert list((tmp_path / 'uploads').iterdir()) == []


def test_upload_body_limit_applies_before_multipart_parsing(monkeypatch):
    monkeypatch.setattr(upload_limits, 'MAX_UPLOAD_REQUEST_BYTES', 100)
    client = TestClient(app)
    response = client.post('/patient-portal/scans/upload', headers={'content-length': '101'}, content=b'')
    assert response.status_code == 413
    client.close()


def test_upload_body_limit_counts_streams_without_content_length(monkeypatch):
    monkeypatch.setattr(upload_limits, 'MAX_UPLOAD_REQUEST_BYTES', 100)
    client = TestClient(app)
    body = b'--boundary\r\nContent-Disposition: form-data; name="file"; filename="test.mp4"\r\n\r\n' + b'x' * 150 + b'\r\n--boundary--\r\n'
    response = client.post('/patient-portal/scans/upload', headers={'content-type': 'multipart/form-data; boundary=boundary'}, content=iter([body[:70], body[70:]]))
    assert response.status_code == 413
    client.close()


def test_video_probe_accepts_only_bounded_real_video_streams(monkeypatch, tmp_path):
    path = tmp_path / 'video.mp4'
    path.write_bytes(b'placeholder')
    observed = []
    def fake_run(command, **kwargs):
        observed.append((command, kwargs))
        return SimpleNamespace(stdout=json.dumps({'streams': [{'codec_type': 'video', 'width': 1920, 'height': 1080}], 'format': {'duration': '60'}}))
    monkeypatch.setattr(subprocess, 'run', fake_run)
    probe_video(str(path))
    assert observed[0][0][observed[0][0].index('-protocol_whitelist') + 1] == 'file,pipe'
    assert observed[0][1]['timeout'] == 15
    monkeypatch.setattr(subprocess, 'run', lambda *a, **k: SimpleNamespace(stdout=json.dumps({'streams': [], 'format': {'duration': '60'}})))
    with pytest.raises(HTTPException) as error:
        probe_video(str(path))
    assert error.value.status_code == 422


@pytest.mark.skipif(os.name == 'nt', reason='POSIX file permissions are not available')
def test_saved_video_file_is_not_readable_by_other_users(monkeypatch, tmp_path):
    monkeypatch.setattr('app.services.video_upload.probe_video', lambda _: None)
    path = tmp_path / 'private.mp4'
    file = UploadFile(filename='video.mp4', file=io.BytesIO(b'test'))
    save_validated_video(file, str(path))
    assert stat.S_IMODE(path.stat().st_mode) & 0o077 == 0


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='ffmpeg and ffprobe are required')
def test_real_ffprobe_accepts_a_small_valid_video(tmp_path):
    path = tmp_path / 'video.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=1', '-t', '1', '-c:v', 'mpeg4', '-an', '-y', str(path)], check=True, timeout=30)
    probe_video(str(path))
