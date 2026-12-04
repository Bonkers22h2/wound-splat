"""Explicit, backed-up UI demo seeding for exactly two scans of one patient.

Writes only demo_measurements. Never called during startup or scan processing.
Original measurements, scale, ownership, tissue data and reports are untouched.
"""
import argparse
from datetime import datetime
from pathlib import Path
import random
import sqlite3

from sqlalchemy.dialects.sqlite import dialect
from sqlalchemy.schema import CreateTable

from app.models.db import DemoMeasurement
from app.paths import DATABASE_PATH


def seed(database: Path, doctor_id: str, scan_ids: list[str], backup: Path) -> list[dict]:
    database, backup = Path(database).resolve(), Path(backup).resolve()
    if not database.is_file():
        raise FileNotFoundError(database)
    if backup.exists():
        raise FileExistsError(backup)
    if len(scan_ids) != 2 or len(set(scan_ids)) != 2:
        raise ValueError('Exactly two distinct scan IDs are required')
    with sqlite3.connect(f'{database.as_uri()}?mode=rw', uri=True) as db:
        def validate():
            rows = db.execute('''SELECT s.patient_id FROM scans s
                JOIN patient_ownership p ON p.patient_id=s.patient_id
                JOIN doctors d ON d.id=p.doctor_id
                WHERE s.id IN (?,?) AND d.id=? AND d.is_active=1
                  AND s.status='RENDERED'
                  AND EXISTS (SELECT 1 FROM measurements m WHERE m.scan_id=s.id)
                ''', (*scan_ids, doctor_id)).fetchall()
            if len(rows) != 2 or rows[0][0] != rows[1][0]:
                raise ValueError('Both completed scans must belong to the specified doctor and same patient')
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='demo_measurements'").fetchone():
                if db.execute('SELECT 1 FROM demo_measurements WHERE scan_id IN (?,?)', scan_ids).fetchone():
                    raise ValueError('Demo values already exist; refusing to replace them')

        validate()
        backup.parent.mkdir(parents=True, exist_ok=True)
        with backup.open('xb'):
            pass
        with sqlite3.connect(backup) as target:
            db.backup(target)
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('BEGIN IMMEDIATE')
        validate()
        db.execute(str(CreateTable(DemoMeasurement.__table__, if_not_exists=True).compile(dialect=dialect())))
        rng = random.Random()
        results = []
        for scan_id in scan_ids:
            width, height = round(rng.uniform(3, 5), 2), round(rng.uniform(3, 5), 2)
            area = round(width * height * rng.uniform(.6, .85), 2)
            depth = round(rng.uniform(4, 8), 1)
            volume = round(area * depth / 10 * rng.uniform(.3, .6), 2)
            values = dict(scan_id=scan_id, surface_area_cm2=area, volume_cm3=volume,
                          max_depth_mm=depth, width_cm=width, height_cm=height)
            db.execute('''INSERT INTO demo_measurements
                (scan_id,surface_area_cm2,volume_cm3,max_depth_mm,width_cm,height_cm,created_at)
                VALUES (:scan_id,:surface_area_cm2,:volume_cm3,:max_depth_mm,:width_cm,:height_cm,:created_at)
                ''', {**values, 'created_at': datetime.utcnow().isoformat()})
            results.append(values)
        return results


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=DATABASE_PATH)
    parser.add_argument('--doctor-id', required=True)
    parser.add_argument('--scan-ids', nargs=2, required=True)
    parser.add_argument('--backup', type=Path, required=True)
    args = parser.parse_args()
    for row in seed(args.database, args.doctor_id, args.scan_ids, args.backup):
        print('SYNTHETIC UI PREVIEW:', row)
    print(f'Original data unchanged. Backup: {args.backup.resolve()}')
