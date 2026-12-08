import os

SESSION_COOKIE_NAME = "wound_splat_session"
SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "12"))
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
PATIENT_PORTAL_COOKIE_NAME = "wound_splat_patient_session"
PATIENT_PORTAL_SESSION_TTL_HOURS = int(os.getenv("PATIENT_PORTAL_SESSION_TTL_HOURS", "168"))
PATIENT_ACCESS_CODE_TTL_HOURS = int(os.getenv("PATIENT_ACCESS_CODE_TTL_HOURS", "24"))