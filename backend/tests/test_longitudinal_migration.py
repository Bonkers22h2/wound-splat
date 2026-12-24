"""Verify Alembic preserves existing scan data during schema upgrades."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

import app.database as database


BASELINE_REVISION = "a1f088d0960e"


def test_existing_scan_survives_scans_wound_relationship_migration(
    tmp_path, monkeypatch
):
    database_path = tmp_path / "migration-test.db"
    database_url = f"sqlite:///{database_path.as_posix()}"

    monkeypatch.setattr(database, "DATABASE_URL", database_url)

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_config = Config(str(backend_dir / "alembic.ini"))
    alembic_config.set_main_option(
        "script_location", str(backend_dir / "alembic")
    )

    # Create the schema exactly as it existed before the second migration.
    command.upgrade(alembic_config, BASELINE_REVISION)

    engine = create_engine(database_url)
    with engine.begin() as conn:
        conn.execute(
            text("INSERT INTO doctors (id, full_name, email, password_hash, is_active) VALUES ('legacy-doctor', 'Existing Doctor', 'legacy@example.com', 'saved-hash', 1)")
        )
        conn.execute(
            text(
                "INSERT INTO patients (id, name, patient_code) "
                "VALUES ('patient-1', 'Test Patient', 'TEST-001')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO wounds (id, patient_id, label, is_active) "
                "VALUES ('wound-1', 'patient-1', 'Left ankle', 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO scans "
                "(id, patient_id, wound_id, video_filename, video_path) "
                "VALUES "
                "('saved-scan', 'patient-1', 'wound-1', "
                "'scan.mp4', '/uploads/scan.mp4')"
            )
        )

    # Apply the migration that rebuilds scans to add its index and foreign key.
    command.upgrade(alembic_config, "head")

    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT id, patient_id, wound_id FROM scans")
        ).one()
        assert tuple(row) == ("saved-scan", "patient-1", "wound-1")
        doctor = conn.execute(text("SELECT email, password_hash, is_active FROM doctors WHERE id = 'legacy-doctor'")).one()
        assert tuple(doctor) == ("legacy@example.com", "saved-hash", 1)
        assert conn.execute(text("SELECT count(*) FROM verified_doctor_emails")).scalar_one() == 0

    inspector = inspect(engine)
    assert "ix_scans_wound_id" in {
        index["name"] for index in inspector.get_indexes("scans")
    }
    assert "doctor_observation_details" in inspector.get_table_names()
    assert "doctor_observation_revisions" in inspector.get_table_names()
    assert any(
        foreign_key["constrained_columns"] == ["wound_id"]
        and foreign_key["referred_table"] == "wounds"
        for foreign_key in inspector.get_foreign_keys("scans")
    )

    engine.dispose()
