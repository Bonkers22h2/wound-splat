from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.db import Doctor, Patient, PatientOwnership
from app.access import owned_patients, require_patient
from app.routes.auth import get_current_doctor
from pydantic import BaseModel, ValidationInfo, field_validator
import uuid

router = APIRouter()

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
    # add a new patient, rejecting duplicate patient codes
    existing = db.query(Patient).filter(
        Patient.patient_code == patient.patient_code
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Patient code already exists")
    
    new_patient = Patient(
        id=str(uuid.uuid4()),
        name=patient.name,
        patient_code=patient.patient_code
    )
    db.add(new_patient)
    db.flush()
    db.add(PatientOwnership(patient_id=new_patient.id, doctor_id=doctor.id))
    db.commit()
    db.refresh(new_patient)
    return new_patient

@router.get("")
def get_all_patients(db: Session = Depends(get_db), doctor: Doctor = Depends(get_current_doctor)):
    patients = owned_patients(db, doctor.id).all()
    return patients

@router.get("/{patient_id}")
def get_patient(patient: Patient = Depends(require_patient)):
    return patient
