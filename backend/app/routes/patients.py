from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from datetime import datetime, timedelta
from app.database import get_db
from app.models.db import Doctor, Patient, PatientAccessCode, PatientOwnership
from app.access import owned_patients, require_patient
from app.routes.auth import get_current_doctor
from pydantic import BaseModel, ValidationInfo, field_validator
import uuid
from app.config import PATIENT_ACCESS_CODE_TTL_HOURS
from app.security import generate_patient_access_code, hash_patient_access_code

router = APIRouter()


def _patient_details(patient: Patient) -> dict:
    return {"id": patient.id, "name": patient.name, "patient_code": patient.patient_code, "created_at": patient.created_at}

class PatientCreate(BaseModel):
    name: str
    patient_code: str

    @field_validator("name", "patient_code")
    @classmethod
    def normalize_non_empty(cls, value: str, info: ValidationInfo) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            label = "Name" if info.field_name == "name" else "Patient code"
            raise ValueError(f"{label} is required")
        return normalized

@router.post("")
def create_patient(patient: PatientCreate, db: Session = Depends(get_db), doctor: Doctor = Depends(get_current_doctor)):
    # Patient identifiers are private to an owner, not globally enumerable.
    existing = owned_patients(db, doctor.id).filter(
        Patient.patient_code == patient.patient_code
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Patient code already exists")
    
    new_patient = Patient(
        id=str(uuid.uuid4()),
        name=patient.name,
        patient_code=patient.patient_code,
        owner_scope=doctor.id,
    )
    try:
        db.add(new_patient)
        db.flush()
        db.add(PatientOwnership(patient_id=new_patient.id, doctor_id=doctor.id))
        db.commit()
    except IntegrityError:
        db.rollback()
        if owned_patients(db, doctor.id).filter(Patient.patient_code == patient.patient_code).first():
            raise HTTPException(status_code=400, detail="Patient code already exists")
        raise
    db.refresh(new_patient)
    return _patient_details(new_patient)

@router.get("")
def get_all_patients(db: Session = Depends(get_db), doctor: Doctor = Depends(get_current_doctor)):
    patients = owned_patients(db, doctor.id).all()
    if not patients:
        return []

    patient_ids = [patient.id for patient in patients]
    latest_codes_query = (
        db.query(
            PatientAccessCode.patient_id.label("patient_id"),
            PatientAccessCode.created_at.label("generated_at"),
            PatientAccessCode.redeemed_at.label("redeemed_at"),
            func.row_number().over(
                partition_by=PatientAccessCode.patient_id,
                order_by=(PatientAccessCode.created_at.desc(), PatientAccessCode.id.desc()),
            ).label("position"),
        )
        .filter(PatientAccessCode.patient_id.in_(patient_ids))
        .subquery()
    )
    latest_codes = {
        code.patient_id: code
        for code in db.query(latest_codes_query).filter(latest_codes_query.c.position == 1).all()
    }

    result = []
    for patient in patients:
        code = latest_codes.get(patient.id)
        result.append({
            "id": patient.id,
            "name": patient.name,
            "patient_code": patient.patient_code,
            "created_at": patient.created_at,
            "last_portal_code": {
                "generated_at": code.generated_at,
                "used": code.redeemed_at is not None,
            } if code else None,
        })
    return result

@router.get("/{patient_id}")
def get_patient(patient: Patient = Depends(require_patient)):
    return _patient_details(patient)


@router.post("/{patient_id}/portal-code")
def create_patient_portal_code(
    patient: Patient = Depends(require_patient),
    db: Session = Depends(get_db),
):
    now = datetime.utcnow()
    db.query(PatientAccessCode).filter(
        PatientAccessCode.patient_id == patient.id,
        PatientAccessCode.redeemed_at.is_(None),
        PatientAccessCode.revoked_at.is_(None),
    ).update({PatientAccessCode.revoked_at: now}, synchronize_session=False)

    raw_code = generate_patient_access_code()
    code = PatientAccessCode(
        patient_id=patient.id,
        token_hash=hash_patient_access_code(raw_code),
        expires_at=now + timedelta(hours=PATIENT_ACCESS_CODE_TTL_HOURS),
    )
    db.add(code)
    db.commit()
    return {
        "code": raw_code,
        "expires_at": code.expires_at.isoformat() + "Z",
    }


@router.post("/{patient_id}/portal-code/revoke")
def revoke_patient_portal_code(
    patient: Patient = Depends(require_patient),
    db: Session = Depends(get_db),
):
    revoked_count = db.query(PatientAccessCode).filter(
        PatientAccessCode.patient_id == patient.id,
        PatientAccessCode.redeemed_at.is_(None),
        PatientAccessCode.revoked_at.is_(None),
    ).update({PatientAccessCode.revoked_at: datetime.utcnow()}, synchronize_session=False)
    db.commit()
    return {"revoked": revoked_count}
