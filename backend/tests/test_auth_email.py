"""Gmail SMTP delivery boundary for account security messages."""
import smtplib
import ssl
import sys
from email.utils import parseaddr
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def test_unconfigured_email_fails_closed(monkeypatch):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.delenv("GMAIL_ADDRESS", raising=False)
    monkeypatch.delenv("GMAIL_APP_PASSWORD", raising=False)
    with pytest.raises(EmailDeliveryError):
        send_auth_code("doctor@example.com", "12345678", "signup")


@pytest.mark.parametrize("purpose,content", [
    ("signup", "verify your email address"),
    ("recovery", "reset your password"),
    ("password_changed", "password was changed"),
])
def test_gmail_sends_correct_message_over_verified_tls(monkeypatch, purpose, content):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "test-app-password")
    calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout, context):
            calls.append(("connect", host, port, timeout, context))

        def __enter__(self): return self
        def __exit__(self, *args): pass
        def login(self, username, password): calls.append(("login", username, password))
        def send_message(self, message):
            calls.append(("message", message))
            return {}

    monkeypatch.setattr("smtplib.SMTP_SSL", FakeSMTP)
    send_auth_code("doctor@example.com", "12345678" if purpose != "password_changed" else None, purpose)
    _, host, port, timeout, context = calls[0]
    assert (host, port) == ("smtp.gmail.com", 465)
    assert timeout > 0
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    assert calls[1] == ("login", "sender@gmail.com", "test-app-password")
    message = calls[2][1]
    assert parseaddr(message["From"])[1] == "sender@gmail.com"
    assert parseaddr(message["To"])[1] == "doctor@example.com"
    assert content in (str(message["Subject"]) + message.get_content()).lower()
    if purpose != "password_changed":
        assert "12345678" in message.get_content()
    assert "patient" not in message.get_content().lower()


@pytest.mark.parametrize("failure", [OSError("private detail"), smtplib.SMTPAuthenticationError(535, b"private detail")])
def test_smtp_failure_does_not_expose_provider_response(monkeypatch, failure):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "test-app-password")
    def unavailable(*args, **kwargs): raise failure
    monkeypatch.setattr("smtplib.SMTP_SSL", unavailable)
    with pytest.raises(EmailDeliveryError, match="Email delivery failed"):
        send_auth_code("doctor@example.com", "12345678", "recovery")


def test_rejected_recipient_is_reported_as_delivery_failure(monkeypatch):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "test-app-password")
    class FakeSMTP:
        def __init__(self, *args, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def login(self, *args): pass
        def send_message(self, message): return {"doctor@example.com": (550, b"rejected")}
    monkeypatch.setattr("smtplib.SMTP_SSL", FakeSMTP)
    with pytest.raises(EmailDeliveryError, match="Email delivery failed"):
        send_auth_code("doctor@example.com", "12345678", "signup")


def test_app_password_can_be_pasted_with_google_display_spaces(monkeypatch):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "abcd efgh ijkl mnop")
    credentials = []
    class FakeSMTP:
        def __init__(self, *args, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def login(self, username, password): credentials.append((username, password))
        def send_message(self, message): return {}
    monkeypatch.setattr("smtplib.SMTP_SSL", FakeSMTP)
    send_auth_code("doctor@example.com", "12345678", "signup")
    assert credentials == [("sender@gmail.com", "abcdefghijklmnop")]


def test_rejects_unsupported_message_purpose(monkeypatch):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("GMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "test-app-password")
    with pytest.raises(ValueError):
        send_auth_code("doctor@example.com", "12345678", "unknown")
