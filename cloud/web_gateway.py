"""Public landing assets with a private, single-origin monitoring API.

Serve with Waitress on 127.0.0.1:8080 behind an HTTPS reverse proxy. No route can
proxy arbitrary URLs, source files, private keys, or blockchain RPC methods.
"""
import argparse
import base64
import binascii
import hmac
import http.client
from http import HTTPStatus
import json
import mimetypes
import os
import secrets
from http.cookies import SimpleCookie
from pathlib import Path
import sys
import threading
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ml.http_config import ui_origins

GET_ROUTES = {"/health", "/telemetry", "/decision", "/contract", "/history", "/events", "/auth/session"}
POST_ROUTES = {"/auth/challenge", "/auth/login", "/auth/logout"}
CSP = "; ".join([
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' data: https://tile.openstreetmap.org",
    "connect-src 'self' https://ethereum-sepolia-rpc.publicnode.com https://sepolia-rollup.arbitrum.io https://polygon-amoy.drpc.org",
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'none'",
])


class Gateway:
    def __init__(self, static_root, origin, username, password, *, local=False):
        if not (local and origin == "http://127.0.0.1:8080"):
            if not origin:
                raise ValueError("An exact public HTTPS origin is required")
            ui_origins(origin)
        if not username or ":" in username or len(username) > 64 or len(password) < 24 or len(password) > 128:
            raise ValueError("Configure a username and a unique gateway password of 24 to 128 characters")
        self.root = Path(static_root).resolve(strict=True)
        if not (self.root / "index.html").is_file() or not (self.root / "assets").is_dir():
            raise ValueError("Build dashboard/dist before starting the gateway")
        self.origin = origin
        self.host = urlsplit(origin).netloc
        self.credentials = f"{username}:{password}".encode()
        self.local = local
        self.admin_sessions = {}
        self.failed = {}
        self.lock = threading.Lock()

    def response(self, start, status, body, headers=(), *, head=False):
        if isinstance(body, str):
            body = body.encode()
        defaults = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
                    "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                    "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()"}
        if self.origin.startswith("https:"):
            defaults["Strict-Transport-Security"] = "max-age=31536000"
        # Include multiple Set-Cookie fields without folding them into one header.
        extra = [(name, value) for name, value in headers if name.lower() == "set-cookie"]
        defaults.update((name, value) for name, value in headers if name.lower() != "set-cookie")
        defaults["Content-Length"] = str(len(body))
        start(f"{status} {HTTPStatus(status).phrase}", [*defaults.items(), *extra])
        return [] if head else [body]

    def authenticated(self, environ):
        if self.admin_session(environ):
            return True
        header = environ.get("HTTP_AUTHORIZATION", "")
        if len(header) > 512 or not header.startswith("Basic "):
            return False
        try:
            supplied = base64.b64decode(header[6:], validate=True)
        except (ValueError, binascii.Error):
            return False
        return hmac.compare_digest(supplied, self.credentials)

    @staticmethod
    def admin_token(environ):
        try:
            cookie = SimpleCookie()
            cookie.load(environ.get("HTTP_COOKIE", ""))
            return cookie["deinsure_admin"].value if "deinsure_admin" in cookie else None
        except Exception:
            return None

    def admin_session(self, environ):
        with self.lock:
            now = time.monotonic()
            self.admin_sessions = {token: expiry for token, expiry in self.admin_sessions.items() if expiry > now}
            return self.admin_token(environ) in self.admin_sessions

    def admin_cookie(self, token="", *, logout=False):
        cookie = f"deinsure_admin={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={0 if logout else 1800}"
        return cookie + ("; Secure" if self.origin.startswith("https://") else "")

    def admin_auth(self, environ, start, path):
        reply = lambda status, data, headers=(): self.response(start, status, json.dumps(data), headers)
        method = environ["REQUEST_METHOD"]
        if path == "/api/admin/session" and method == "GET":
            return reply(200, {"authenticated": self.admin_session(environ)})
        if path not in {"/api/admin/login", "/api/admin/logout"}:
            return reply(404, {"message": "Administrator route not found."})
        if method != "POST":
            return reply(405, {"message": "Use a sign-in request."})
        allowed = {self.origin}
        if self.local:
            allowed.update({"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:5174", "http://127.0.0.1:5174"})
        if environ.get("HTTP_ORIGIN") not in allowed:
            return reply(403, {"message": "Sign in from the De-Insure website."})
        try:
            length = int(environ.get("CONTENT_LENGTH", "0"))
        except ValueError:
            return reply(400, {"message": "Invalid sign-in request."})
        if not 0 < length <= 2048:
            return reply(413, {"message": "Sign-in request is too large."})
        if environ.get("CONTENT_TYPE", "").split(";", 1)[0] != "application/json":
            return reply(415, {"message": "A JSON sign-in request is required."})
        try:
            payload = environ["wsgi.input"].read(length)
            if len(payload) != length:
                raise ValueError()
            body = json.loads(payload)
            if not isinstance(body, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return reply(400, {"message": "Invalid sign-in request."})
        if path == "/api/admin/logout":
            with self.lock:
                self.admin_sessions.pop(self.admin_token(environ), None)
            return reply(200, {"authenticated": False}, [("Set-Cookie", self.admin_cookie(logout=True))])
        username, password = body.get("username"), body.get("password")
        if (set(body) != {"username", "password"} or not isinstance(username, str) or not isinstance(password, str)
                or not 0 < len(username) <= 64 or not 0 < len(password) <= 128 or ":" in username):
            return reply(400, {"message": "Enter your administrator username and password."})
        address, now = environ.get("REMOTE_ADDR", "unknown"), time.monotonic()
        try:
            supplied = f"{username}:{password}".encode()
        except UnicodeError:
            return reply(400, {"message": "Invalid sign-in request."})
        with self.lock:
            self.failed = {key: value for key, value in self.failed.items() if value[0] > now - 60}
            attempted, count = self.failed.get(address, (now, 0))
            if count >= 20 or (address not in self.failed and len(self.failed) >= 512):
                return reply(429, {"message": "Too many attempts. Wait a minute before trying again."}, [("Retry-After", "60")])
            if not hmac.compare_digest(supplied, self.credentials):
                self.failed[address] = (attempted, count + 1)
                return reply(401, {"message": "The username or password is incorrect."})
            self.admin_sessions = {token: expiry for token, expiry in self.admin_sessions.items() if expiry > now}
            previous = self.admin_token(environ)
            if previous:
                self.admin_sessions.pop(previous, None)
            if len(self.admin_sessions) >= 128:
                return reply(503, {"message": "Sign-in is busy. Please try again later."})
            token = secrets.token_urlsafe(32)
            self.admin_sessions[token] = now + 1800
            self.failed.pop(address, None)
        return reply(200, {"authenticated": True}, [("Set-Cookie", self.admin_cookie(token))])

    def __call__(self, environ, start):
        method = environ.get("REQUEST_METHOD", "GET")
        path = environ.get("PATH_INFO", "/")
        head = method == "HEAD"
        reply = lambda status, body, headers=(): self.response(start, status, body, headers, head=head)
        origins = {None, self.origin}
        if self.local and path.startswith("/api/admin/"):
            origins.update({"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:5174", "http://127.0.0.1:5174"})
        if environ.get("HTTP_HOST") != self.host or environ.get("HTTP_ORIGIN") not in origins:
            return reply(403, '{"error":"TRUSTED_ORIGIN_REQUIRED"}')
        landing_navigation = (path == "/" and method in {"GET", "HEAD"}
                              and environ.get("HTTP_SEC_FETCH_MODE") == "navigate"
                              and environ.get("HTTP_SEC_FETCH_DEST") == "document")
        if environ.get("HTTP_SEC_FETCH_SITE") == "cross-site" and not landing_navigation:
            return reply(403, '{"error":"SAME_ORIGIN_REQUIRED"}')
        if path == "/healthz" and method in {"GET", "HEAD"}:
            return reply(200, '{"service":"gateway_ready"}')
        if method not in {"GET", "HEAD", "POST"}:
            return reply(405, '{"error":"METHOD_NOT_ALLOWED"}')
        if path.startswith("/api/admin/"):
            return self.admin_auth(environ, start, path)
        if not path.startswith("/") or "\\" in path or "\x00" in path or any(part.startswith(".") for part in path.split("/") if part):
            return reply(400, '{"error":"INVALID_PATH"}')
        # Only the built presentation assets are public. Monitoring reads and
        # wallet/session APIs still pass through the authentication gate.
        public_asset = (path == "/" or path in {"/esp32_hardware_sensors.jpg", "/coldchain_arch_diagram.jpg", "/maps/world.json"}
                        or (path.startswith(("/assets/", "/landing/"))
                            and Path(path).suffix.lower() in {".js", ".css", ".webp", ".woff2", ".svg", ".jpg", ".png"}))
        if method in {"GET", "HEAD"} and public_asset:
            return self.static(environ, start, path)
        # Waitress does not trust public forwarded-client headers. This is a
        # bounded per-proxy credential limiter for a restricted pilot.
        address = environ.get("REMOTE_ADDR", "unknown")
        now = time.monotonic()
        authenticated = self.authenticated(environ)
        with self.lock:
            self.failed = {key: value for key, value in self.failed.items() if value[0] > now - 60}
            attempted, count = self.failed.get(address, (now, 0))
            if not authenticated and (count >= 20 or (address not in self.failed and len(self.failed) >= 512)):
                return reply(429, '{"error":"TOO_MANY_ATTEMPTS"}', [("Retry-After", "60")])
            if not authenticated:
                self.failed[address] = (attempted, count + 1)
                return reply(401, '{"error":"WORKSPACE_LOGIN_REQUIRED"}', [("WWW-Authenticate", 'Basic realm="De-Insure", charset="UTF-8"')])
        if path.startswith("/api/"):
            route = path[4:]
            if (method == "GET" and route in GET_ROUTES) or (method == "POST" and route in POST_ROUTES):
                return self.proxy(environ, start, route)
            return reply(404, '{"error":"ROUTE_NOT_FOUND"}')
        if method not in {"GET", "HEAD"}:
            return reply(405, '{"error":"METHOD_NOT_ALLOWED"}')
        return self.static(environ, start, path)

    def static(self, environ, start, path):
        reply = lambda status, body, headers=(): self.response(start, status, body, headers, head=environ.get("REQUEST_METHOD") == "HEAD")
        target = (self.root / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if not target.is_relative_to(self.root) or not target.is_file():
            return reply(404, '{"error":"NOT_FOUND"}')
        if target.stat().st_size > 12 * 1024 * 1024:
            return reply(413, '{"error":"ASSET_TOO_LARGE"}')
        try:
            return reply(200, target.read_bytes(), [("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")])
        except OSError:
            return reply(503, '{"error":"ASSET_UNAVAILABLE"}')

    def proxy(self, environ, start, route):
        reply = lambda status, body, headers=(): self.response(start, status, body, headers)
        method = environ["REQUEST_METHOD"]
        body = None
        if method == "POST":
            if environ.get("HTTP_ORIGIN") != self.origin:
                return reply(403, '{"error":"TRUSTED_ORIGIN_REQUIRED"}')
            try:
                length = int(environ.get("CONTENT_LENGTH", "0"))
            except ValueError:
                return reply(400, '{"error":"INVALID_BODY"}')
            if not 0 < length <= 2048:
                return reply(413, '{"error":"BODY_TOO_LARGE"}')
            if environ.get("CONTENT_TYPE", "").split(";", 1)[0] != "application/json":
                return reply(415, '{"error":"JSON_REQUIRED"}')
            body = environ["wsgi.input"].read(length)
            if len(body) != length:
                return reply(400, '{"error":"INCOMPLETE_BODY"}')
        query = environ.get("QUERY_STRING", "")
        if len(query) > 1024 or any(character in query for character in "\r\n\x00"):
            return reply(400, '{"error":"INVALID_QUERY"}')
        headers = {"Host": "127.0.0.1:5001", "Origin": self.origin, "X-DeInsure-Origin": self.origin}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if environ.get("HTTP_COOKIE"):
            try:
                cookies = SimpleCookie()
                cookies.load(environ["HTTP_COOKIE"])
                if "deinsure_client" in cookies:
                    headers["Cookie"] = cookies["deinsure_client"].OutputString()
            except Exception:
                pass
        connection = None
        try:
            connection = http.client.HTTPConnection("127.0.0.1", 5001, timeout=8)
            connection.request(method, route + ("?" + query if query else ""), body=body, headers=headers)
            upstream = connection.getresponse()
            payload = upstream.read(1024 * 1024 + 1)
            if len(payload) > 1024 * 1024:
                return reply(502, '{"error":"UPSTREAM_RESPONSE_TOO_LARGE"}')
            allowed = [(name, value) for name, value in upstream.getheaders() if name.lower() in {"content-type", "set-cookie"}]
            return reply(upstream.status, payload, allowed)
        except (OSError, http.client.HTTPException, ValueError):
            return reply(503, '{"error":"MONITORING_SERVICE_UNAVAILABLE"}')
        finally:
            if connection is not None:
                connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local", action="store_true", help="Explicit loopback-only rehearsal on http://127.0.0.1:8080")
    parser.add_argument("--config", type=Path, help="Private JSON file containing public_origin, username and password")
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8-sig")) if args.config else {
        "public_origin": os.environ.get("DEINSURE_PUBLIC_ORIGIN", ""),
        "username": os.environ.get("DEINSURE_WEB_USER", ""), "password": os.environ.get("DEINSURE_WEB_PASSWORD", "")}
    if not isinstance(config, dict) or set(config) != {"public_origin", "username", "password"} or not all(isinstance(value, str) for value in config.values()):
        raise ValueError("Gateway configuration must contain exactly public_origin, username, and password")
    origin = "http://127.0.0.1:8080" if args.local else config["public_origin"]
    app = Gateway(ROOT / "dashboard/dist", origin, config["username"], config["password"], local=args.local)
    from waitress import serve
    print("Private workspace gateway ready on loopback port 8080; HTTPS proxy required for remote access", flush=True)
    serve(app, listen="127.0.0.1:8080", threads=8, channel_timeout=30, connection_limit=100,
          max_request_header_size=16384, max_request_body_size=2048, expose_tracebacks=False,
          clear_untrusted_proxy_headers=True, ident="DeInsure")


if __name__ == "__main__":
    main()
