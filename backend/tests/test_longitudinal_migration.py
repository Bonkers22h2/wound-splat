"""Exercise startup schema steps against a disposable old-schema database."""
from sqlalchemy import create_engine, text
import app.database as database
import main


def test_existing_scan_survives_additive_migration(tmp_path, monkeypatch):
    engine = create_engine(f'sqlite:///{tmp_path / "legacy.db"}')
    with engine.begin() as conn:
        conn.execute(text('CREATE TABLE scans (id VARCHAR PRIMARY KEY, patient_id VARCHAR, status VARCHAR)'))
        conn.execute(text("INSERT INTO scans VALUES ('saved-scan', 'saved-patient', 'RENDERED')"))
    monkeypatch.setattr(database, 'engine', engine)
    main.create_missing_tables()
    main.add_missing_columns()
    main.create_missing_tables()
    main.add_missing_columns()
    with engine.connect() as conn:
        row = conn.execute(text('SELECT id, patient_id, status, wound_id, assessed_at FROM scans')).one()
        assert tuple(row) == ('saved-scan', 'saved-patient', 'RENDERED', None, None)
        assert conn.execute(text('SELECT count(*) FROM patient_ownership')).scalar() == 0
    engine.dispose()
