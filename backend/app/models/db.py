from sqlalchemy import (
    Boolean, Column, String, Float, Date, DateTime, Enum, ForeignKey, Text, Integer, UniqueConstraint
)
from sqlalchemy.orm import relationship
from app.database import Base
from datetime import datetime
import enum
import uuid

class ScanStatus(str, enum.Enum):
    QUEUED = "queued"
    PROCESSING = "processing"
    RENDERED = "rendered"
    FAILED = "failed"

class Patient(Base):
    __tablename__ = "patients"
    __table_args__ = (UniqueConstraint("owner_scope", "patient_code", name="uq_patients_owner_scope_patient_code"),)
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    name = Column(String, nullable=False)
    patient_code = Column(String, nullable=False)
    # NULL denotes an unassigned legacy patient, which remains inaccessible.
    owner_scope = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    scans = relationship("Scan", back_populates="patient")
    wounds = relationship("Wound", back_populates="patient")


class Wound(Base):
    """An individual wound site tracked across multiple visits for one patient.

    Patients can have more than one wound (e.g. left plantar ulcer and right
    heel ulcer). Grouping scans under a Wound prevents longitudinal metrics
    from mixing measurements across different anatomical sites.
    """
    __tablename__ = "wounds"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    patient_id = Column(String, ForeignKey("patients.id"), nullable=False, index=True)
    label = Column(String, nullable=False)
    anatomical_location = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    patient = relationship("Patient", back_populates="wounds")
    scans = relationship("Scan", back_populates="wound")
    observations = relationship("DoctorObservation", back_populates="wound")


class Scan(Base):
    __tablename__ = "scans"
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    patient_id = Column(String, ForeignKey("patients.id"), nullable=False)
    wound_id = Column(String, ForeignKey("wounds.id"), nullable=True, index=True)
    video_filename = Column(String, nullable=False)
    video_path = Column(String, nullable=False)
    status = Column(Enum(ScanStatus), default=ScanStatus.QUEUED)
    created_at = Column(DateTime, default=datetime.utcnow)
    assessed_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    output_path = Column(String, nullable=True)
    error_message = Column(Text, nullable=True)

    # progress tracking for the frontend
    current_step = Column(Float, default=0)          # 0-7
    current_step_name = Column(String, nullable=True) # e.g. "Training 3DGS"
    progress_percent = Column(Float, default=0.0)     # 0-100

    # how many frames colmap managed to use
    frames_extracted = Column(Integer, nullable=True)
    frames_registered = Column(Integer, nullable=True)
    registration_rate = Column(Float, nullable=True)

    # real-world scale from a known-size object in the video
    reference_object = Column(String, nullable=True)
    scale_cm_per_unit = Column(Float, nullable=True)   # None means uncalibrated

    wagner_estimated_grade = Column(Integer, nullable=True)
    wagner_estimate_model = Column(String, nullable=True)
    wagner_estimate_frame = Column(String, nullable=True)
    wagner_necrosis_eschar_percent = Column(Float, nullable=True)
    wagner_reviewed_grade = Column(Integer, nullable=True)
    wagner_reviewed_at = Column(DateTime, nullable=True)
    wagner_reviewed_by = Column(String, ForeignKey("doctors.id"), nullable=True)

    patient = relationship("Patient", back_populates="scans")
    wound = relationship("Wound", back_populates="scans")
    measurements = relationship("Measurement", back_populates="scan", uselist=False)
    demo_measurement = relationship("DemoMeasurement", uselist=False)
    tissue_result = relationship("TissueResult", back_populates="scan", uselist=False)
    tissue_analysis_run = relationship(
    "TissueAnalysisRun",
    back_populates="scan",
    uselist=False,
)
    observations = relationship("DoctorObservation", back_populates="scan")

class PatientOwnership(Base):
    """One owner per patient; absent ownership means no clinical access.

    A separate table upgrades existing databases without rewriting patient or
    scan records. Legacy assignment is an explicit administrative operation.
    """
    __tablename__ = "patient_ownership"
    patient_id = Column(String, ForeignKey("patients.id"), primary_key=True)
    doctor_id = Column(String, ForeignKey("doctors.id"), nullable=False, index=True)

class Measurement(Base):
    __tablename__ = "measurements"
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    scan_id = Column(String, ForeignKey("scans.id"), nullable=False)
    surface_area_cm2 = Column(Float, nullable=True)
    volume_cm3 = Column(Float, nullable=True)
    max_depth_mm = Column(Float, nullable=True)
    width_cm = Column(Float, nullable=True)
    height_cm = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    scan = relationship("Scan", back_populates="measurements")

class DemoMeasurement(Base):
    """Synthetic UI-only samples; never calibration, clinical data, or PDF input."""
    __tablename__ = "demo_measurements"
    scan_id = Column(String, ForeignKey("scans.id"), primary_key=True)
    surface_area_cm2 = Column(Float, nullable=False)
    volume_cm3 = Column(Float, nullable=False)
    max_depth_mm = Column(Float, nullable=False)
    width_cm = Column(Float, nullable=False)
    height_cm = Column(Float, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

class TissueResult(Base):
    """Tissue-type breakdown for one scan.

    A separate table, not extra columns on Scan, because the project creates
    tables with Base.metadata.create_all and has no migration tool:
    create_all adds a missing table but never adds a column to an existing
    one. This way the schema appears on its own and the existing scans
    database is left alone.

    Percentages are of wound pixels only, so the three sum to 100 and do not
    change with how large the box was drawn. They are NULL when the box held
    almost no wound - recording that as zeroes would read like a measurement.
    """
    __tablename__ = "tissue_results"
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    scan_id = Column(String, ForeignKey("scans.id"), nullable=False, unique=True)

    # which frame was used, and the box the user drew on it
    frame_filename = Column(String, nullable=False)
    box_left = Column(Integer, nullable=False)
    box_top = Column(Integer, nullable=False)
    box_right = Column(Integer, nullable=False)
    box_bottom = Column(Integer, nullable=False)

    fibrin_percent = Column(Float, nullable=True)
    granulation_percent = Column(Float, nullable=True)
    callus_percent = Column(Float, nullable=True)
    necrosis_eschar_percent = Column(Float, nullable=True)

    # share of the drawn box the model called wound at all; separate from the
    # percentages above, and sensitive to how tightly the box was drawn
    wound_fraction_of_box = Column(Float, nullable=True)
    no_wound_detected = Column(Boolean, default=False, nullable=False)

    overlay_path = Column(String, nullable=True)

    # Audit information about the model that produced this result.
    # Nullable so results created before traceability still work.
    model_checkpoint_filename = Column(String, nullable=True)
    model_checkpoint_sha256 = Column(String, nullable=True)
    model_contract_version = Column(String, nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow)

    scan = relationship("Scan", back_populates="tissue_result")
    
class TissueRunStatus(str, enum.Enum):
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class TissueAnalysisRun(Base):
    """Durable coordination record for one scan's tissue analysis."""

    __tablename__ = "tissue_analysis_runs"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    scan_id = Column(
        String,
        ForeignKey("scans.id"),
        nullable=False,
        unique=True,
        index=True,
    )
    run_id = Column(
        String,
        nullable=False,
        unique=True,
        default=lambda: str(uuid.uuid4()),
    )
    status = Column(
        Enum(TissueRunStatus),
        nullable=False,
        default=TissueRunStatus.RUNNING,
    )
    started_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    finished_at = Column(DateTime, nullable=True)
    error_message = Column(Text, nullable=True)

    scan = relationship("Scan", back_populates="tissue_analysis_run")

class Doctor(Base):
    __tablename__ = "doctors"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    full_name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False, index=True)
    password_hash = Column(String, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    sessions = relationship("AuthSession", back_populates="doctor")
    observations = relationship("DoctorObservation", back_populates="doctor")


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    doctor_id = Column(String, ForeignKey("doctors.id"), nullable=False, index=True)
    token_hash = Column(String, unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    revoked_at = Column(DateTime, nullable=True)
    doctor = relationship("Doctor", back_populates="sessions")


class VerifiedDoctorEmail(Base):
    __tablename__ = "verified_doctor_emails"
    doctor_id = Column(String, ForeignKey("doctors.id"), primary_key=True)
    email = Column(String, nullable=False)
    verified_at = Column(DateTime, nullable=False, default=datetime.utcnow)


class EmailAuthChallenge(Base):
    __tablename__ = "email_auth_challenges"
    email = Column(String, primary_key=True)
    purpose = Column(String, primary_key=True)
    code_hash = Column(String, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    consumed_at = Column(DateTime, nullable=True)


class EmailAuthRateLimit(Base):
    __tablename__ = "email_auth_rate_limits"
    key = Column(String, primary_key=True)
    count = Column(Integer, nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)


class PatientAccessCode(Base):
    __tablename__ = "patient_access_codes"
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    patient_id = Column(String, ForeignKey("patients.id"), nullable=False, index=True)
    token_hash = Column(String, unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    redeemed_at = Column(DateTime, nullable=True)
    revoked_at = Column(DateTime, nullable=True)


class PatientPortalSession(Base):
    __tablename__ = "patient_portal_sessions"
    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    patient_id = Column(String, ForeignKey("patients.id"), nullable=False, index=True)
    token_hash = Column(String, unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    revoked_at = Column(DateTime, nullable=True)


class DoctorObservation(Base):
    """Clinician-recorded note attached to a wound and optionally a single visit.

    Stored in a separate table so Base.metadata.create_all creates it without
    altering existing tables, and authored strictly by the authenticated doctor.
    """
    __tablename__ = "doctor_observations"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    wound_id = Column(String, ForeignKey("wounds.id"), nullable=False, index=True)
    scan_id = Column(String, ForeignKey("scans.id"), nullable=True, index=True)
    doctor_id = Column(String, ForeignKey("doctors.id"), nullable=False, index=True)
    observation_text = Column(Text, nullable=False)
    observed_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    wound = relationship("Wound", back_populates="observations")
    scan = relationship("Scan", back_populates="observations")
    doctor = relationship("Doctor", back_populates="observations")


class DoctorObservationDetails(Base):
    """Optional observation scope metadata, kept separate for safe upgrades."""
    __tablename__ = "doctor_observation_details"

    observation_id = Column(
        String, ForeignKey("doctor_observations.id"), primary_key=True
    )
    observation_type = Column(String, nullable=False)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    scan_ids_json = Column(Text, nullable=False, default="[]")


class DoctorObservationRevision(Base):
    """Prior authored text retained whenever a clinician edits an observation."""
    __tablename__ = "doctor_observation_revisions"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    observation_id = Column(
        String, ForeignKey("doctor_observations.id"), nullable=False, index=True
    )
    doctor_id = Column(
        String, ForeignKey("doctors.id"), nullable=False, index=True
    )
    observation_text = Column(Text, nullable=False)
    revised_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    doctor = relationship("Doctor")
