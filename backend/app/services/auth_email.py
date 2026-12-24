"""Send account verification messages through Gmail SMTP."""
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr


class EmailDeliveryError(Exception):
    """The email service is unavailable or not configured."""


def email_is_configured() -> bool:
    return all(os.getenv(name, "").strip() for name in (
        "GMAIL_ADDRESS", "GMAIL_APP_PASSWORD",
    ))


def send_auth_code(recipient: str, code: str | None, purpose: str) -> None:
    if not email_is_configured():
        raise EmailDeliveryError("Email service is not configured")
    if purpose not in {"signup", "recovery", "password_changed"}:
        raise ValueError("Unsupported email purpose")
    sender_email = os.environ["GMAIL_ADDRESS"].strip()
    app_password = "".join(os.environ["GMAIL_APP_PASSWORD"].split())

    action = "verify your email address" if purpose == "signup" else "reset your password"
    subject = "Your Wound-Splat password was changed" if purpose == "password_changed" else "Your Wound-Splat verification code"
    message = ("Your Wound-Splat password was changed. If you did not do this, contact your administrator."
               if purpose == "password_changed" else
               f"Your code to {action} is: {code}\n\nThis code expires in 10 minutes. If you did not request this, you can ignore this email.")
    try:
        email = EmailMessage()
        email["From"] = formataddr(("Wound-Splat", sender_email))
        email["To"] = recipient
        email["Subject"] = subject
        email.set_content(message)
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=10, context=ssl.create_default_context()) as smtp:
            smtp.login(sender_email, app_password)
            refused = smtp.send_message(email)
        if refused:
            raise EmailDeliveryError("Email delivery failed")
    except (smtplib.SMTPException, OSError, ValueError) as exc:
        raise EmailDeliveryError("Email delivery failed") from exc
