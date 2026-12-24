"""Email delivery fake and verified registration for unrelated API tests."""
from app.routes import auth


def setup_test_email(monkeypatch):
    mailbox = []
    monkeypatch.setenv("AUTH_CODE_SECRET", "test-only-secret-32-bytes-long!!")
    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "test-app-password")
    monkeypatch.setattr(auth, "send_auth_code", lambda email, code, purpose: mailbox.append((email, code, purpose)))
    return mailbox


def verified_signup(api, mailbox, data):
    count = len(mailbox)
    api.post("/auth/signup/code", json={"email": data["email"]})
    code = mailbox[-1][1] if len(mailbox) > count else "00000000"
    return api.post("/auth/signup", json={**data, "code": code})
