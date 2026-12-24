"""Send account verification messages through Brevo's transactional API."""
import json
import os
import urllib.error
import urllib.request


class EmailDeliveryError(Exception):
    """The email service is unavailable or not configured."""


def email_is_configured() -> bool:
    return all(os.getenv(name, "").strip() for name in (
        "BREVO_API_KEY", "BREVO_SENDER_EMAIL",
    ))


def send_auth_code(recipient: str, code: str | None, purpose: str) -> None:
    if not email_is_configured():
        raise EmailDeliveryError("Email service is not configured")
    if purpose not in {"signup", "recovery", "password_changed"}:
        raise ValueError("Unsupported email purpose")
    api_key = os.environ["BREVO_API_KEY"].strip()
    sender_email = os.environ["BREVO_SENDER_EMAIL"].strip()

    action = "verify your email address" if purpose == "signup" else "reset your password"
    subject = "Your Wound-Splat password was changed" if purpose == "password_changed" else "Your Wound-Splat verification code"
    message = ("Your Wound-Splat password was changed. If you did not do this, contact your administrator."
               if purpose == "password_changed" else
               f"Your code to {action} is: {code}\n\nThis code expires in 10 minutes. If you did not request this, you can ignore this email.")
    payload = {
        "sender": {"name": "Wound-Splat", "email": sender_email},
        "to": [{"email": recipient}],
        "subject": subject,
        "textContent": message,
    }
    request = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=json.dumps(payload).encode("utf-8"),
        headers={"api-key": api_key, "Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            result = json.loads(response.read(65536))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        raise EmailDeliveryError("Email delivery failed") from exc
    message_id = result.get("messageId") if isinstance(result, dict) else None
    if not isinstance(message_id, str) or not message_id.strip():
        raise EmailDeliveryError("Email delivery failed")
