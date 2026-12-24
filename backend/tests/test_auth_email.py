"""Brevo delivery boundary for account security messages."""
import json
import sys
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def test_unconfigured_email_fails_closed(monkeypatch):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("BREVO_SENDER_EMAIL", raising=False)
    with pytest.raises(EmailDeliveryError):
        send_auth_code("doctor@example.com", "123456", "signup")


def test_brevo_receives_only_the_security_message(monkeypatch):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")
    sent = []

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, size=-1):
            return b'{"messageId":"<id@example.com>"}'

    def fake_urlopen(request, timeout):
        sent.append((request, timeout))
        return Response()

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    send_auth_code("doctor@example.com", "123456", "signup")
    request, timeout = sent[0]
    payload = json.loads(request.data)
    assert request.full_url == "https://api.brevo.com/v3/smtp/email"
    assert request.get_header("Api-key") == "test-key"
    assert payload["sender"] == {"email": "sender@example.com", "name": "Wound-Splat"}
    assert payload["to"] == [{"email": "doctor@example.com"}]
    assert "123456" in payload["textContent"]
    assert timeout > 0


def test_provider_failure_does_not_expose_provider_response(monkeypatch):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")

    def unavailable(request, timeout):
        raise urllib.error.URLError("sensitive provider detail")

    monkeypatch.setattr("urllib.request.urlopen", unavailable)
    with pytest.raises(EmailDeliveryError) as error:
        send_auth_code("doctor@example.com", "123456", "recovery")
    assert str(error.value) == "Email delivery failed"


def test_rejects_unsupported_message_purpose(monkeypatch):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")
    with pytest.raises(ValueError):
        send_auth_code("doctor@example.com", "123456", "unknown")


def test_email_message_does_not_include_clinical_information(monkeypatch):
    from app.services.auth_email import send_auth_code

    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")
    captured = []

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, size=-1):
            return b'{"messageId":"<id@example.com>"}'

    monkeypatch.setattr("urllib.request.urlopen", lambda request, timeout: (captured.append(json.loads(request.data)) or Response()))
    send_auth_code("doctor@example.com", "123456", "recovery")
    assert "reset your password" in captured[0]["textContent"]
    assert "patient" not in captured[0]["textContent"].lower()


@pytest.mark.parametrize("response_body", [
    b'{"code":"failure","message":"private details"}',
    b'{}',
    b'not-json',
    b'{"messageId":""}',
])
def test_rejected_or_unexpected_brevo_response_fails_closed(monkeypatch, response_body):
    from app.services.auth_email import EmailDeliveryError, send_auth_code

    monkeypatch.setenv("BREVO_API_KEY", "test-key")
    monkeypatch.setenv("BREVO_SENDER_EMAIL", "sender@example.com")

    class Response:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read(self, size=-1): return response_body

    monkeypatch.setattr("urllib.request.urlopen", lambda request, timeout: Response())
    with pytest.raises(EmailDeliveryError, match="Email delivery failed"):
        send_auth_code("doctor@example.com", "123456", "signup")
