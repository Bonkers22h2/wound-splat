"""Shared fail-closed clinical ownership checks (including derived files)."""
from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.db import Doctor, Patient, PatientOwnership, Scan
from app.routes.auth import get_current_doctor


def owned_patients(db: Session, doctor_id: str):
    return db.query(Patient).join(
        PatientOwnership, PatientOwnership.patient_id == Patient.id
    ).filter(PatientOwnership.doctor_id == doctor_id)


def owned_scans(db: Session, doctor_id: str):
    return db.query(Scan).join(
        PatientOwnership, PatientOwnership.patient_id == Scan.patient_id
    ).filter(PatientOwnership.doctor_id == doctor_id)


def require_patient(
    patient_id: str,
    db: Session = Depends(get_db),
    doctor: Doctor = Depends(get_current_doctor),
) -> Patient:
    patient = owned_patients(db, doctor.id).filter(Patient.id == patient_id).first()
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    return patient


def require_scan(
    scan_id: str,
    db: Session = Depends(get_db),
    doctor: Doctor = Depends(get_current_doctor),
) -> Scan:
    scan = owned_scans(db, doctor.id).filter(Scan.id == scan_id).first()
    if scan is None:
        raise HTTPException(status_code=404, detail="Scan not found")
    return scan
