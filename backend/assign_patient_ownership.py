"""One-time, explicitly authorized SQLite legacy ownership assignment.

Never invoked by startup, signup or login. Run with an exact doctor ID and a
new backup path. Existing ownership is never changed; records are not deleted.
"""
import argparse
from pathlib import Path
import sqlite3

from app.paths import DATABASE_PATH


def migrate(database: Path, doctor_id: str, backup: Path) -> int:
    database, backup = Path(database).resolve(), Path(backup).resolve()
    if not database.is_file():
        raise FileNotFoundError(database)
    if backup.exists():
        raise FileExistsError(backup)
    with sqlite3.connect(f'{database.as_uri()}?mode=rw', uri=True) as source:
        if not source.execute('SELECT 1 FROM doctors WHERE id=? AND is_active=1', (doctor_id,)).fetchone():
            raise ValueError('An existing active doctor ID is required')
        backup.parent.mkdir(parents=True, exist_ok=True)
        # Reserve exclusively so a mistaken rerun cannot replace an old backup.
        with backup.open('xb'):
            pass
        with sqlite3.connect(backup) as target:
            source.backup(target)
        source.execute('PRAGMA foreign_keys=ON')
        source.execute('BEGIN IMMEDIATE')
        if not source.execute('SELECT 1 FROM doctors WHERE id=? AND is_active=1', (doctor_id,)).fetchone():
            raise ValueError('An existing active doctor ID is required')
        source.execute('''CREATE TABLE IF NOT EXISTS patient_ownership (
            patient_id VARCHAR NOT NULL PRIMARY KEY REFERENCES patients(id),
            doctor_id VARCHAR NOT NULL REFERENCES doctors(id)
        )''')
        source.execute('CREATE INDEX IF NOT EXISTS ix_patient_ownership_doctor_id ON patient_ownership(doctor_id)')
        columns = {row[1] for row in source.execute('PRAGMA table_info(patients)')}
        if 'owner_scope' in columns:
            source.execute('''UPDATE patients SET owner_scope=? WHERE NOT EXISTS (
                SELECT 1 FROM patient_ownership WHERE patient_id=patients.id
            )''', (doctor_id,))
        result = source.execute('''INSERT INTO patient_ownership(patient_id, doctor_id)
            SELECT id, ? FROM patients WHERE NOT EXISTS (
                SELECT 1 FROM patient_ownership WHERE patient_id=patients.id
            )''', (doctor_id,))
        return result.rowcount


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=DATABASE_PATH)
    parser.add_argument('--doctor-id', required=True)
    parser.add_argument('--backup', type=Path, required=True)
    args = parser.parse_args()
    count = migrate(args.database, args.doctor_id, args.backup)
    print(f'Assigned {count} previously unowned patient(s). Existing ownership and scans unchanged.')
    print(f'Backup: {args.backup.resolve()}')
