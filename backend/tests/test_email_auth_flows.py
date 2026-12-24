"""Security contracts for signup verification and password recovery."""
from pathlib import Path
import sys
import json
import re
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.database import Base, get_db
from app.models.db import Doctor, EmailAuthChallenge
from app.security import hash_password
from main import app


@pytest.fixture
def flow(monkeypatch):
    from app.routes import auth

    monkeypatch.setenv("AUTH_CODE_SECRET", "test-only-secret-32-bytes-long!!")
    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")
    mailbox = []
    monkeypatch.setattr(auth, "send_auth_code", lambda email, code, purpose: mailbox.append((email, code, purpose)), raising=False)
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    app.dependency_overrides[get_db] = lambda: db
    api = TestClient(app)
    try:
        yield api, db, mailbox
    finally:
        api.close()
        app.dependency_overrides.pop(get_db, None)
        db.close()
        engine.dispose()


def test_signup_requires_email_code_and_code_is_single_use(flow):
    api, db, mailbox = flow
    data = {"full_name": "Dr Jane", "email": "jane@example.com", "password": "StrongPass123!"}
    assert api.post("/auth/signup", json=data).status_code == 422
    assert api.post("/auth/signup/code", json={"email": data["email"]}).status_code == 202
    code = mailbox[-1][1]
    assert db.get(EmailAuthChallenge, (data["email"], "signup")).code_hash != code
    assert api.post("/auth/signup", json={**data, "code": "00000000" if code != "00000000" else "99999999"}).status_code == 400
    assert api.post("/auth/signup", json={**data, "code": code}).status_code == 201
    assert api.post("/auth/signup", json={**data, "code": code}).status_code != 201
    assert api.post("/auth/login", json={"email": data["email"], "password": data["password"]}).status_code == 200


def test_signup_and_recovery_use_brevo_payloads(flow, monkeypatch):
    from app.routes import auth
    from app.services.auth_email import send_auth_code

    api, _, _ = flow
    sent = []

    class Response:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read(self, size=-1): return b'{"messageId":"<test@example.com>"}'

    def fake_urlopen(request, timeout):
        sent.append(json.loads(request.data))
        return Response()

    monkeypatch.setattr(auth, "send_auth_code", send_auth_code)
    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    email = "doctor@example.com"
    assert api.post("/auth/signup/code", json={"email": email}).status_code == 202
    signup_code = re.search(r"\b\d{8}\b", sent[-1]["textContent"]).group()
    assert api.post("/auth/signup", json={"email": email, "full_name": "Doctor", "password": "StrongPass123!", "code": signup_code}).status_code == 201
    assert api.post("/auth/recovery/code", json={"email": email}).status_code == 202
    recovery_code = re.search(r"\b\d{8}\b", sent[-1]["textContent"]).group()
    assert api.post("/auth/recovery", json={"email": email, "code": recovery_code, "password": "NewPassword123!"}).status_code == 204
    assert "password was changed" in sent[-1]["subject"]
    assert all(message["to"] == [{"email": email}] for message in sent)


def test_recovery_changes_password_and_revokes_existing_sessions(flow):
    api, _, mailbox = flow
    email = "doctor@example.com"
    api.post("/auth/signup/code", json={"email": email})
    code = mailbox[-1][1]
    assert api.post("/auth/signup", json={"email": email, "full_name": "Doctor", "password": "StrongPass123!", "code": code}).status_code == 201
    assert api.post("/auth/login", json={"email": email, "password": "StrongPass123!"}).status_code == 200
    assert api.post("/auth/recovery/code", json={"email": email}).status_code == 202
    code = mailbox[-1][1]
    assert api.post("/auth/recovery", json={"email": email, "code": code, "password": "NewPassword123!"}).status_code == 204
    assert mailbox[-1] == (email, None, "password_changed")
    assert api.get("/auth/me").status_code == 401
    assert api.post("/auth/login", json={"email": email, "password": "StrongPass123!"}).status_code == 401
    assert api.post("/auth/login", json={"email": email, "password": "NewPassword123!"}).status_code == 200
    assert api.post("/auth/recovery", json={"email": email, "code": code, "password": "OtherPassword123!"}).status_code == 400


def test_expired_signup_code_is_not_accepted(flow):
    api, db, mailbox = flow
    email = "expired@example.com"
    api.post("/auth/signup/code", json={"email": email})
    challenge = db.get(EmailAuthChallenge, (email, "signup"))
    challenge.expires_at = datetime.utcnow() - timedelta(seconds=1)
    db.commit()
    assert api.post("/auth/signup", json={"email": email, "full_name": "Doctor", "password": "StrongPass123!", "code": mailbox[-1][1]}).status_code == 400


def test_recovery_code_does_not_work_after_account_is_disabled(flow):
    api, db, mailbox = flow
    email = "inactive@example.com"
    api.post("/auth/signup/code", json={"email": email})
    assert api.post("/auth/signup", json={"email": email, "full_name": "Doctor", "password": "StrongPass123!", "code": mailbox[-1][1]}).status_code == 201
    api.post("/auth/recovery/code", json={"email": email})
    code = mailbox[-1][1]
    db.query(Doctor).filter_by(email=email).update({Doctor.is_active: False})
    db.commit()
    assert api.post("/auth/recovery", json={"email": email, "password": "NewPassword123!", "code": code}).status_code == 400


def test_existing_account_must_verify_email_while_signed_in_before_recovery(flow):
    api, db, mailbox = flow
    email = "legacy@example.com"
    db.add(Doctor(email=email, full_name="Legacy Doctor", password_hash=hash_password("StrongPass123!")))
    db.commit()
    unknown = api.post("/auth/recovery/code", json={"email": "missing@example.com"})
    existing = api.post("/auth/recovery/code", json={"email": email})
    assert existing.status_code == unknown.status_code == 202
    assert existing.json() == unknown.json()
    assert mailbox == []
    assert api.post("/auth/email-verification/code").status_code == 401
    assert api.post("/auth/login", json={"email": email, "password": "StrongPass123!"}).status_code == 200
    assert api.get("/auth/me").json()["email_verified"] is False
    assert api.post("/auth/email-verification/code").status_code == 202
    assert api.post("/auth/email-verification", json={"code": mailbox[-1][1]}).status_code == 204
    assert api.get("/auth/me").json()["email_verified"] is True
    assert api.post("/auth/recovery/code", json={"email": email}).status_code == 202
    assert mailbox[-1][2] == "recovery"


def test_verification_guesses_remain_limited_after_resending(flow):
    api, _, mailbox = flow
    email = "limit@example.com"
    api.post("/auth/signup/code", json={"email": email})
    wrong = "00000000" if mailbox[-1][1] != "00000000" else "99999999"
    data = {"email": email, "full_name": "Doctor", "password": "StrongPass123!", "code": wrong}
    for _ in range(10):
        assert api.post("/auth/signup", json=data).status_code == 400
    assert api.post("/auth/signup/code", json={"email": email}).status_code == 202
    assert api.post("/auth/signup", json={**data, "code": mailbox[-1][1]}).status_code == 429


def test_request_fails_closed_when_secret_is_missing(flow, monkeypatch):
    api, _, mailbox = flow
    monkeypatch.delenv("AUTH_CODE_SECRET")
    assert api.post("/auth/signup/code", json={"email": "doctor@example.com"}).status_code == 503
    assert mailbox == []


@pytest.mark.parametrize("missing", ["BREVO_API_KEY", "BREVO_SENDER_EMAIL"])
def test_request_fails_closed_when_brevo_configuration_is_missing(flow, monkeypatch, missing):
    api, _, mailbox = flow
    monkeypatch.delenv(missing)
    assert api.post("/auth/signup/code", json={"email": "doctor@example.com"}).status_code == 503
    assert api.post("/auth/recovery/code", json={"email": "doctor@example.com"}).status_code == 503
    assert mailbox == []


def test_whitespace_brevo_credentials_do_not_enable_delivery(flow, monkeypatch):
    api, _, mailbox = flow
    monkeypatch.setenv("BREVO_API_KEY", "   ")
    assert api.post("/auth/signup/code", json={"email": "doctor@example.com"}).status_code == 503
    assert mailbox == []


def test_resend_invalidates_the_old_signup_code(flow, monkeypatch):
    api, _, mailbox = flow
    values = iter([12345678, 87654321])
    monkeypatch.setattr("app.routes.auth.secrets.randbelow", lambda _: next(values))
    email = "resend@example.com"
    api.post("/auth/signup/code", json={"email": email})
    old = mailbox[-1][1]
    api.post("/auth/signup/code", json={"email": email})
    current = mailbox[-1][1]
    assert current != old
    data = {"email": email, "full_name": "Doctor", "password": "StrongPass123!"}
    assert api.post("/auth/signup", json={**data, "code": old}).status_code == 400
    assert api.post("/auth/signup", json={**data, "code": current}).status_code == 201


def test_login_does_not_create_session_if_password_changes_during_verification(flow, monkeypatch):
    from app.routes import auth
    api, db, _ = flow
    email = "racing@example.com"
    db.add(Doctor(email=email, full_name="Doctor", password_hash=hash_password("OldPassword123!")))
    db.commit()
    original_verify = auth.verify_password

    def concurrent_reset(password, old_hash):
        result = original_verify(password, old_hash)
        db.query(Doctor).filter_by(email=email).update({Doctor.password_hash: hash_password("NewPassword123!")}, synchronize_session=False)
        db.commit()
        return result

    monkeypatch.setattr(auth, "verify_password", concurrent_reset)
    result = api.post("/auth/login", json={"email": email, "password": "OldPassword123!"})
    assert result.status_code == 401
    assert not result.cookies.get("wound_splat_session")
