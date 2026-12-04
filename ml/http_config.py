"""Explicit public browser origin; the telemetry listener remains loopback-only."""
from urllib.parse import urlsplit

LOCAL_UI_ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173", "http://127.0.0.1:8080"}


def ui_origins(public_origin=""):
    origins = set(LOCAL_UI_ORIGINS)
    if public_origin:
        parsed = urlsplit(public_origin)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
                or parsed.path or parsed.query or parsed.fragment or parsed.netloc != parsed.hostname):
            raise ValueError("DEINSURE_PUBLIC_ORIGIN must be one exact HTTPS origin without path, port, or credentials")
        origins.add(public_origin)
    return origins


def client_cookie(token, origin, *, logout=False):
    value = "" if logout else token
    cookie = f"deinsure_client={value}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age={0 if logout else 1800}"
    return cookie + ("; Secure" if origin.startswith("https://") else "")
