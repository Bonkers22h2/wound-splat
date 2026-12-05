"""Real-session regressions for new wound APIs; only an isolated database is used."""
import pytest
from test_doctor_isolation import accounts
from app.models.db import Wound


@pytest.fixture
def wound_accounts(accounts):
    clients, db, patients, _, _ = accounts
    db.add_all([Wound(id=f'wound-{i}', patient_id=p, label='Test wound') for i, p in enumerate(patients)])
    db.commit()
    return accounts


@pytest.mark.parametrize('method,suffix,payload', [
    ('GET', '', None), ('PATCH', '', {'label': 'Changed'}),
    ('GET', '/assessments', None), ('GET', '/summary', None),
    ('GET', '/compare', None), ('GET', '/charts', None),
    ('GET', '/tissue', None), ('GET', '/observations', None),
    ('POST', '/observations', {'observation_text': 'Private note'}),
    ('POST', '/scans/scan-0', {}),
])
def test_wound_endpoints_reject_other_doctor(wound_accounts, method, suffix, payload):
    clients, _, _, _, _ = wound_accounts
    response = clients[1].request(method, '/longitudinal/wounds/wound-0' + suffix, json=payload)
    assert response.status_code == 404
    assert response.headers['cache-control'] == 'private, no-store'
    assert clients[2].request(method, '/longitudinal/wounds/wound-0' + suffix, json=payload).status_code == 401


def test_patient_wound_access_and_scan_assignment_are_owner_scoped(wound_accounts):
    clients, _, patients, _, _ = wound_accounts
    url = f'/longitudinal/patients/{patients[0]}/wounds'
    assert clients[1].get(url).status_code == 404
    assert clients[1].post(url, json={'label': 'Spoofed'}).status_code == 404
    assert clients[0].get(url).status_code == 200
    assert clients[0].post('/longitudinal/wounds/wound-0/scans/scan-1', json={}).status_code == 404
    assert clients[0].post('/longitudinal/wounds/wound-0/scans/scan-0', json={}).status_code == 200
    assert clients[0].post('/longitudinal/wounds/wound-0/observations', json={'observation_text': 'Saved', 'scan_id': 'scan-0'}).status_code == 201


def test_upload_cannot_probe_foreign_wound(wound_accounts):
    clients, _, patients, _, root = wound_accounts
    response = clients[0].post(f'/scans/upload/{patients[0]}', data={'wound_id': 'wound-1'}, files={'file': ('test.mp4', b'test', 'video/mp4')})
    assert response.status_code == 404
    assert list((root / 'uploads').iterdir()) == []
