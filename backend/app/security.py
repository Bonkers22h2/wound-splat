from pwdlib import PasswordHash
import hashlib
import secrets

password_hasher = PasswordHash.recommended()
PATIENT_ACCESS_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password: str, stored_hash: str) -> bool:
    return password_hasher.verify(password, stored_hash)

def generate_session_token() -> str:
    return secrets.token_urlsafe(32)

def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_patient_access_code() -> str:
    value = "".join(secrets.choice(PATIENT_ACCESS_CODE_ALPHABET) for _ in range(16))
    return "-".join(value[index:index + 4] for index in range(0, len(value), 4))


def normalize_patient_access_code(code: str) -> str:
    return "".join(code.upper().replace("-", "").split())


def hash_patient_access_code(code: str) -> str:
    return hashlib.sha256(normalize_patient_access_code(code).encode("utf-8")).hexdigest()