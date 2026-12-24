from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import os
import secrets
import uuid
from app.models.db import AuthSession, Doctor, EmailAuthChallenge, EmailAuthRateLimit, VerifiedDoctorEmail
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import insert, literal, select
from app.config import COOKIE_SECURE, SESSION_COOKIE_NAME, SESSION_TTL_HOURS
from app.services.auth_email import send_auth_code, email_is_configured, EmailDeliveryError

from app.database import get_db
from app.security import (
    generate_session_token,
    hash_password,
    hash_session_token,
    verify_password,
)


router = APIRouter()

class SignupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    code: str = Field(pattern=r"^[0-9]{8}$")

    @field_validator("full_name")
    @classmethod
    def normalize_full_name(cls, value:str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("Full name is required")
        return normalized

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

class DoctorResponse(BaseModel):
    id: str
    full_name: str
    email: EmailStr
    created_at: datetime
    email_verified: bool = False


class EmailRequest(BaseModel):
    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class RecoveryRequest(EmailRequest):
    code: str = Field(pattern=r"^[0-9]{8}$")
    password: str = Field(min_length=12, max_length=128)


class VerifyCodeRequest(BaseModel):
    code: str = Field(pattern=r"^[0-9]{8}$")


def _rate_secret():
    secret = os.getenv("AUTH_CODE_SECRET", "")
    if len(secret.encode()) < 32:
        raise HTTPException(status_code=503, detail="Authentication is temporarily unavailable.")
    return secret.encode()


def _secret():
    secret = _rate_secret()
    if not email_is_configured():
        raise HTTPException(status_code=503, detail="Email verification is temporarily unavailable.")
    return secret


def _digest(secret, text):
    return hmac.new(secret, text.encode(), hashlib.sha256).hexdigest()


def _limit(db, secret, category, identifier, maximum, minutes):
    now = datetime.utcnow()
    window = int(datetime.now(timezone.utc).timestamp()) // (minutes * 60)
    key = _digest(secret, f"rate:{category}:{window}:{identifier}")
    expires = now + timedelta(minutes=minutes * 2)
    updated = db.query(EmailAuthRateLimit).filter_by(key=key).filter(EmailAuthRateLimit.count < maximum).update({EmailAuthRateLimit.count: EmailAuthRateLimit.count + 1})
    if not updated:
        try:
            db.add(EmailAuthRateLimit(key=key, count=1, expires_at=expires))
            db.commit()
            return
        except IntegrityError:
            db.rollback()
            updated = db.query(EmailAuthRateLimit).filter_by(key=key).filter(EmailAuthRateLimit.count < maximum).update({EmailAuthRateLimit.count: EmailAuthRateLimit.count + 1})
            if not updated:
                db.rollback()
                raise HTTPException(status_code=429, detail="Too many requests. Please try again later.")
    db.commit()


def _prune_rate_limits(db):
    db.query(EmailAuthRateLimit).filter(EmailAuthRateLimit.expires_at < datetime.utcnow()).delete(synchronize_session=False)
    db.commit()


def _limits(db, request, email, action):
    secret = _secret()
    address = request.client.host if request.client else "unknown"
    _limit(db, secret, f"{action}:ip", address, 30 if action == "send" else 100, 15)
    _limit(db, secret, f"{action}:email", email, 3 if action == "send" else 10, 15)
    _prune_rate_limits(db)
    db.query(EmailAuthChallenge).filter(EmailAuthChallenge.expires_at < datetime.utcnow() - timedelta(days=1)).delete(synchronize_session=False)
    db.commit()
    return secret


def _send_safely(email, code, purpose):
    try:
        send_auth_code(email, code, "signup" if purpose == "verify" else purpose)
    except EmailDeliveryError:
        logging.getLogger(__name__).warning("Authentication email delivery failed")


def _issue(db, secret, email, purpose, background):
    code = f"{secrets.randbelow(100_000_000):08d}"
    digest = _digest(secret, f"code:{purpose}:{email}:{code}")
    challenge = db.get(EmailAuthChallenge, (email, purpose))
    if challenge is None:
        challenge = EmailAuthChallenge(email=email, purpose=purpose, code_hash=digest, expires_at=datetime.utcnow() + timedelta(minutes=10))
        db.add(challenge)
    else:
        challenge.code_hash = digest
        challenge.expires_at = datetime.utcnow() + timedelta(minutes=10)
        challenge.consumed_at = None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=429, detail="Please try again shortly.")
    background.add_task(_send_safely, email, code, purpose)


def _consume(db, secret, email, purpose, code):
    now = datetime.utcnow()
    digest = _digest(secret, f"code:{purpose}:{email}:{code}")
    updated = db.query(EmailAuthChallenge).filter_by(email=email, purpose=purpose, code_hash=digest, consumed_at=None).filter(EmailAuthChallenge.expires_at > now).update({EmailAuthChallenge.consumed_at: now})
    if not updated:
        db.rollback()
        raise HTTPException(status_code=400, detail="Invalid or expired code.")


@router.post("/signup/code", status_code=202)
def signup_code(data: EmailRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    email = str(data.email)
    secret = _limits(db, request, email, "send")
    if not db.query(Doctor).filter_by(email=email).first():
        _issue(db, secret, email, "signup", background)
    return {"message": "If eligible, a code will be sent."}


@router.post("/recovery/code", status_code=202)
def recovery_code(data: EmailRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    email = str(data.email)
    secret = _limits(db, request, email, "send")
    doctor = db.query(Doctor).filter_by(email=email, is_active=True).first()
    if doctor and db.query(VerifiedDoctorEmail).filter_by(doctor_id=doctor.id, email=email).first():
        _issue(db, secret, email, "recovery", background)
    return {"message": "If eligible, a code will be sent."}


@router.post("/recovery", status_code=204)
def recover(data: RecoveryRequest, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    email = str(data.email)
    secret = _limits(db, request, email, "verify")
    doctor = db.query(Doctor).filter_by(email=email, is_active=True).first()
    if not doctor or not db.query(VerifiedDoctorEmail).filter_by(doctor_id=doctor.id, email=email).first():
        raise HTTPException(status_code=400, detail="Invalid or expired code.")
    _consume(db, secret, email, "recovery", data.code)
    doctor.password_hash = hash_password(data.password)
    db.query(AuthSession).filter_by(doctor_id=doctor.id, revoked_at=None).update({AuthSession.revoked_at: datetime.utcnow()})
    db.commit()
    background.add_task(_send_safely, email, None, "password_changed")
    return Response(status_code=204)

@router.post(
    "/signup",
    response_model=DoctorResponse,
    status_code=status.HTTP_201_CREATED,
)
def signup(signup_data: SignupRequest, request: Request, db: Session = Depends(get_db)):
    email = str(signup_data.email)
    secret = _limits(db, request, email, "verify")

    _consume(db, secret, email, "signup", signup_data.code)
    existing_doctor = (
        db.query(Doctor)
        .filter(Doctor.email == email)
        .first()
    )

    if existing_doctor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired code.",
        )

    doctor = Doctor(
        full_name=signup_data.full_name,
        email=email,
        password_hash=hash_password(signup_data.password),
    )

    db.add(doctor)
    db.flush()
    db.add(VerifiedDoctorEmail(doctor_id=doctor.id, email=email))
    db.commit()
    db.refresh(doctor)

    return DoctorResponse(
        id=doctor.id,
        full_name=doctor.full_name,
        email=doctor.email,
        created_at=doctor.created_at,
        email_verified=True,
    )

@router.post("/login", response_model=DoctorResponse)
def login(
    login_data: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    email = str(login_data.email)
    secret = _rate_secret()
    address = request.client.host if request.client else "unknown"
    _limit(db, secret, "login:ip", address, 100, 15)
    _limit(db, secret, "login:email", email, 10, 15)
    _prune_rate_limits(db)

    doctor = (
        db.query(Doctor)
        .filter(Doctor.email == email)
        .first()
    )

    checked_hash = doctor.password_hash if doctor else None
    doctor_id = doctor.id if doctor else None
    if (
        not doctor
        or not doctor.is_active
        or not verify_password(login_data.password, checked_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    raw_token = generate_session_token()
    expires_at = datetime.utcnow() + timedelta(hours=SESSION_TTL_HOURS)

    # The password may have changed between verification and session creation.
    # Lock on databases that support row locks; the conditional write also
    # protects SQLite, where SELECT FOR UPDATE has no effect.
    locked = db.query(Doctor).filter_by(id=doctor_id).with_for_update().populate_existing().first()
    if not locked or not locked.is_active or locked.password_hash != checked_hash:
        db.rollback()
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    new_session = select(
        literal(str(uuid.uuid4())), Doctor.id, literal(hash_session_token(raw_token)),
        literal(expires_at), literal(datetime.utcnow()),
    ).where(Doctor.id == doctor_id, Doctor.password_hash == checked_hash, Doctor.is_active.is_(True))
    inserted = db.execute(
        insert(AuthSession).from_select(
            ["id", "doctor_id", "token_hash", "expires_at", "created_at"], new_session,
        )
    )
    if inserted.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    db.commit()

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_TTL_HOURS * 60 * 60,
        path="/",
    )

    return DoctorResponse(
        id=doctor.id,
        full_name=doctor.full_name,
        email=doctor.email,
        created_at=doctor.created_at,
        email_verified=db.query(VerifiedDoctorEmail).filter_by(doctor_id=doctor.id, email=doctor.email).first() is not None,
    )

def get_current_doctor(
    session_token: str | None = Cookie(
        default=None,
        alias=SESSION_COOKIE_NAME,
    ),
    db: Session = Depends(get_db),
) -> Doctor:
    if not session_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated.",
        )

    auth_session = (
        db.query(AuthSession)
        .filter(
            AuthSession.token_hash == hash_session_token(session_token),
            AuthSession.revoked_at.is_(None),
        )
        .first()
    )

    if not auth_session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid. Please log in again.",
        )

    if auth_session.expires_at <= datetime.utcnow():
        auth_session.revoked_at = datetime.utcnow()
        db.commit()

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid. Please log in again.",
        )

    doctor = (
        db.query(Doctor)
        .filter(
            Doctor.id == auth_session.doctor_id,
            Doctor.is_active.is_(True),
        )
        .first()
    )

    if not doctor:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid. Please log in again.",
        )

    return doctor


@router.post("/email-verification/code", status_code=202)
def legacy_verification_code(request: Request, background: BackgroundTasks, doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    secret = _limits(db, request, doctor.email, "send")
    _issue(db, secret, doctor.email, "verify", background)
    return {"message": "If eligible, a code will be sent."}


@router.post("/email-verification", status_code=204)
def legacy_verification(data: VerifyCodeRequest, request: Request, doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    secret = _limits(db, request, doctor.email, "verify")
    _consume(db, secret, doctor.email, "verify", data.code)
    verified = db.get(VerifiedDoctorEmail, doctor.id)
    if verified:
        verified.email = doctor.email
        verified.verified_at = datetime.utcnow()
    else:
        db.add(VerifiedDoctorEmail(doctor_id=doctor.id, email=doctor.email))
    db.commit()
    return Response(status_code=204)


@router.get("/me", response_model=DoctorResponse)
def get_me(current_doctor: Doctor = Depends(get_current_doctor), db: Session = Depends(get_db)):
    return DoctorResponse(
        id=current_doctor.id,
        full_name=current_doctor.full_name,
        email=current_doctor.email,
        created_at=current_doctor.created_at,
        email_verified=db.query(VerifiedDoctorEmail).filter_by(doctor_id=current_doctor.id, email=current_doctor.email).first() is not None,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    response: Response,
    session_token: str | None = Cookie(
        default=None,
        alias=SESSION_COOKIE_NAME,
    ),
    db: Session = Depends(get_db),
):
    if session_token:
        auth_session = (
            db.query(AuthSession)
            .filter(
                AuthSession.token_hash == hash_session_token(session_token),
                AuthSession.revoked_at.is_(None),
            )
            .first()
        )

        if auth_session:
            auth_session.revoked_at = datetime.utcnow()
            db.commit()

    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
    )
