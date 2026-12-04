"""Explicit ownership migration must preserve legacy records and be repeat-safe."""
import sqlite3

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.models.db import Doctor, Patient, Scan, ScanStatus


@pytest.fixture
def legacy_db(tmp_path):
    path = tmp_path / 'legacy.db'
    engine = create_engine(f'sqlite:///{path.as_posix()}')
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([
            Doctor(id='owner', full_name='user', email='owner@example.com', password_hash='unused'),
            Doctor(id='other', full_name='user1', email='other@example.com', password_hash='unused'),
            Doctor(id='inactive', full_name='inactive', email='inactive@example.com', password_hash='unused', is_active=False),
            Patient(id='legacy', name='Preserved patient', patient_code='OLD'),
            Scan(id='scan', patient_id='legacy', video_filename='keep.mp4', video_path='/keep.mp4', status=ScanStatus.RENDERED),
        ])
        db.commit()
    engine.dispose()
    # Reproduce the old on-disk schema, before ownership existed.
    with sqlite3.connect(path) as conn:
        conn.execute('DROP TABLE IF EXISTS patient_ownership')
    return path


def test_backfill_creates_backup_assigns_only_unowned_and_preserves_records(legacy_db, tmp_path):
    from assign_patient_ownership import migrate
    backup = tmp_path / 'before.db'
    assert migrate(legacy_db, 'owner', backup) == 1
    with sqlite3.connect(backup) as conn:
        assert conn.execute('SELECT name FROM patients').fetchone() == ('Preserved patient',)
        assert conn.execute("SELECT name FROM sqlite_master WHERE name='patient_ownership'").fetchone() is None
    with sqlite3.connect(legacy_db) as conn:
        assert conn.execute('SELECT patient_id, doctor_id FROM patient_ownership').fetchall() == [('legacy', 'owner')]
        assert conn.execute('SELECT video_filename, status FROM scans').fetchall() == [('keep.mp4', 'RENDERED')]
    assert migrate(legacy_db, 'other', tmp_path / 'again.db') == 0
    with sqlite3.connect(legacy_db) as conn:
        assert conn.execute('SELECT doctor_id FROM patient_ownership').fetchone() == ('owner',)


@pytest.mark.parametrize('doctor_id', ['missing', 'inactive'])
def test_backfill_rejects_invalid_owner_without_changing_database(legacy_db, tmp_path, doctor_id):
    from assign_patient_ownership import migrate
    with pytest.raises(ValueError, match='active doctor'):
        migrate(legacy_db, doctor_id, tmp_path / 'before.db')
    with sqlite3.connect(legacy_db) as conn:
        assert conn.execute("SELECT name FROM sqlite_master WHERE name='patient_ownership'").fetchone() is None


def test_backfill_never_overwrites_backup(legacy_db, tmp_path):
    from assign_patient_ownership import migrate
    backup = tmp_path / 'existing.db'
    backup.write_bytes(b'keep existing backup')
    with pytest.raises(FileExistsError):
        migrate(legacy_db, 'owner', backup)
    assert backup.read_bytes() == b'keep existing backup'
