"""The UI seed must back up and preserve all original clinical records."""
import sqlite3

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.models.db import Doctor, Measurement, Patient, PatientOwnership, Scan, ScanStatus


@pytest.fixture
def demo_db(tmp_path):
    path = tmp_path / 'test.db'
    engine = create_engine(f'sqlite:///{path.as_posix()}')
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Doctor(id='owner', full_name='user', email='user@example.com', password_hash='unused'))
        db.add(Patient(id='p', name='Test', patient_code='P'))
        db.add(PatientOwnership(patient_id='p', doctor_id='owner'))
        for scan_id in ['a', 'b', 'untouched']:
            db.add(Scan(id=scan_id, patient_id='p', video_filename='keep.mp4', video_path='/keep', status=ScanStatus.RENDERED))
            db.add(Measurement(scan_id=scan_id, volume_cm3=999))
        db.commit()
    engine.dispose()
    return path


def test_seed_preserves_originals_and_backs_up_before_writing(demo_db, tmp_path):
    from seed_demo_measurements import seed
    backup = tmp_path / 'before.db'
    result = seed(demo_db, 'owner', ['a', 'b'], backup)
    assert len(result) == 2
    with sqlite3.connect(backup) as old, sqlite3.connect(demo_db) as current:
        for table in ['scans', 'measurements', 'patients', 'patient_ownership', 'doctors']:
            assert current.execute(f'SELECT * FROM {table}').fetchall() == old.execute(f'SELECT * FROM {table}').fetchall()
        assert old.execute('SELECT COUNT(*) FROM demo_measurements').fetchone()[0] == 0
        rows = current.execute('SELECT scan_id,surface_area_cm2,volume_cm3,max_depth_mm,width_cm,height_cm FROM demo_measurements ORDER BY scan_id').fetchall()
        assert [row[0] for row in rows] == ['a', 'b']
        assert all(0 < value < 100 for row in rows for value in row[1:])
    with pytest.raises(ValueError, match='already'):
        seed(demo_db, 'owner', ['a', 'b'], tmp_path / 'again.db')


@pytest.mark.parametrize('owner,ids', [('other', ['a', 'b']), ('owner', ['a', 'missing']), ('owner', ['a', 'a'])])
def test_seed_rejects_wrong_targets_without_samples(demo_db, tmp_path, owner, ids):
    from seed_demo_measurements import seed
    with pytest.raises(ValueError):
        seed(demo_db, owner, ids, tmp_path / 'before.db')
    with sqlite3.connect(demo_db) as db:
        assert db.execute('SELECT COUNT(*) FROM demo_measurements').fetchone()[0] == 0


def test_seed_does_not_replace_existing_backup(demo_db, tmp_path):
    from seed_demo_measurements import seed
    backup = tmp_path / 'before.db'
    backup.write_bytes(b'preserve')
    with pytest.raises(FileExistsError):
        seed(demo_db, 'owner', ['a', 'b'], backup)
    assert backup.read_bytes() == b'preserve'
