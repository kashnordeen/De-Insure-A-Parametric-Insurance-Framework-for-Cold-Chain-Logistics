import base64
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from cloud.web_gateway import Gateway


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        root = Path(self.folder.name)
        (root / "assets").mkdir()
        (root / "index.html").write_text("<html>De-Insure landing page</html>")
        (root / "assets/app.js").write_text("console.info('ready')")
        self.gateway = Gateway(root, "https://cargo.example.org", "mentor", "a-test-password-with-at-least-24-chars")
        self.auth = "Basic " + base64.b64encode(b"mentor:a-test-password-with-at-least-24-chars").decode()

    def call(self, path="/", *, authenticated=True, **changes):
        environ = {"REQUEST_METHOD": "GET", "PATH_INFO": path, "QUERY_STRING": "",
                   "HTTP_HOST": "cargo.example.org", "REMOTE_ADDR": "127.0.0.1", "wsgi.input": io.BytesIO()}
        if authenticated:
            environ["HTTP_AUTHORIZATION"] = self.auth
        environ.update(changes)
        response = {}
        def start(status, headers):
            response.update(status=status, headers=dict(headers))
        response["body"] = b"".join(self.gateway(environ, start))
        return response

    def test_landing_assets_are_public_and_live_reads_require_authentication(self):
        for path in ("/", "/assets/app.js"):
            self.assertTrue(self.call(path, authenticated=False)["status"].startswith("200"))
        for path in ("/api/health", "/api/telemetry", "/api/contract", "/api/auth/session"):
            response = self.call(path, authenticated=False)
            self.assertTrue(response["status"].startswith("401"))
            self.assertNotIn(b"Private cargo", response["body"])
        response = self.call()
        self.assertTrue(response["status"].startswith("200"))
        self.assertIn("no-store", response["headers"]["Cache-Control"])
        self.assertIn("frame-ancestors 'none'", response["headers"]["Content-Security-Policy"])

    def test_untrusted_host_origin_and_traversal_are_rejected(self):
        for values in ({"HTTP_HOST": "evil.example.org"}, {"HTTP_ORIGIN": "https://evil.example.org"}):
            self.assertTrue(self.call(**values)["status"].startswith("403"))
        for path in ("/../.env", "/assets/../../.env", "/assets\\..\\secret", "/.env", "/api/../health", "/api/admin", "/api/eth_sendTransaction"):
            self.assertTrue(self.call(path)["status"].startswith(("400", "403", "404")))

    def test_shared_link_navigation_opens_public_landing(self):
        navigation = {"HTTP_SEC_FETCH_SITE": "cross-site", "HTTP_SEC_FETCH_MODE": "navigate",
                      "HTTP_SEC_FETCH_DEST": "document"}
        self.assertTrue(self.call(authenticated=False, **navigation)["status"].startswith("200"))
        self.assertTrue(self.call(**navigation)["status"].startswith("200"))
        self.assertTrue(self.call(HTTP_ORIGIN="https://evil.example.org", **navigation)["status"].startswith("403"))

    def test_navigation_exception_does_not_allow_cross_site_api_fetches_or_frames(self):
        for values in ({"HTTP_SEC_FETCH_MODE": "cors", "HTTP_SEC_FETCH_DEST": "empty"},
                       {"HTTP_SEC_FETCH_MODE": "navigate", "HTTP_SEC_FETCH_DEST": "iframe"},
                       {"REQUEST_METHOD": "POST", "HTTP_SEC_FETCH_MODE": "navigate", "HTTP_SEC_FETCH_DEST": "document"}):
            self.assertTrue(self.call(HTTP_SEC_FETCH_SITE="cross-site", **values)["status"].startswith("403"))
        self.assertTrue(self.call("/api/telemetry", HTTP_SEC_FETCH_SITE="cross-site",
                                 HTTP_SEC_FETCH_MODE="navigate", HTTP_SEC_FETCH_DEST="document")["status"].startswith("403"))

    def test_only_fixed_api_routes_are_proxied_and_credentials_are_not_forwarded(self):
        upstream = MagicMock()
        upstream.getresponse.return_value.status = 200
        upstream.getresponse.return_value.read.return_value = b'{"online":true}'
        upstream.getresponse.return_value.getheaders.return_value = [("Content-Type", "application/json"), ("Server", "private-internals")]
        with patch("cloud.web_gateway.http.client.HTTPConnection", return_value=upstream):
            response = self.call("/api/telemetry", HTTP_COOKIE="deinsure_client=opaque")
        self.assertTrue(response["status"].startswith("200"))
        headers = upstream.request.call_args.kwargs["headers"]
        self.assertNotIn("Authorization", headers)
        self.assertEqual(headers["Host"], "127.0.0.1:5001")
        self.assertEqual(headers["Origin"], "https://cargo.example.org")
        self.assertNotIn("Server", response["headers"])

    def test_post_requires_matching_origin_and_bounded_json_body(self):
        self.assertTrue(self.call("/api/auth/challenge", REQUEST_METHOD="POST")["status"].startswith("403"))
        self.assertTrue(self.call("/api/auth/challenge", REQUEST_METHOD="POST", HTTP_ORIGIN="https://cargo.example.org",
                                  CONTENT_LENGTH="4096", CONTENT_TYPE="application/json")["status"].startswith("413"))

    def test_backend_errors_do_not_leak_details(self):
        with patch("cloud.web_gateway.http.client.HTTPConnection", side_effect=OSError("secret credentials")):
            response = self.call("/api/telemetry")
        self.assertTrue(response["status"].startswith("503"))
        self.assertNotIn(b"secret", response["body"])

    def test_brute_force_requests_are_bounded_without_locking_valid_visitors_out(self):
        for _ in range(20):
            self.assertTrue(self.call("/api/telemetry", authenticated=False)["status"].startswith("401"))
        self.assertTrue(self.call("/api/telemetry", authenticated=False)["status"].startswith("429"))
        self.assertTrue(self.call()["status"].startswith("200"))

    def test_public_static_allowlist_does_not_expose_source_or_private_files(self):
        root = Path(self.folder.name)
        (root / "assets/private.json").write_text('{"private":true}')
        (root / "assets/source.py").write_text('private = True')
        (root / "landing").mkdir()
        (root / "landing/image.webp").write_bytes(b'illustrative-image')
        self.assertTrue(self.call("/landing/image.webp", authenticated=False)["status"].startswith("200"))
        for path in ("/assets/private.json", "/assets/source.py", "/cloud/web_gateway.py", "/.env", "/assets/../.env"):
            self.assertTrue(self.call(path, authenticated=False)["status"].startswith(("400", "401")))
        response = self.call("/", authenticated=False, REQUEST_METHOD="HEAD")
        self.assertTrue(response["status"].startswith("200"))
        self.assertEqual(response["body"], b'')

    def test_insecure_or_invalid_public_config_fails_closed(self):
        for origin in ("http://cargo.example.org", "https://cargo.example.org/path", "https://user:pass@cargo.example.org"):
            with self.assertRaises(ValueError):
                Gateway(Path(self.folder.name), origin, "mentor", "a-test-password-with-at-least-24-chars")
        with self.assertRaises(ValueError):
            Gateway(Path(self.folder.name), "https://cargo.example.org", "mentor", "short")

    def admin_login(self, body=None, **changes):
        payload = json.dumps(body if body is not None else {"username": "mentor", "password": "a-test-password-with-at-least-24-chars"}).encode()
        options = {"REQUEST_METHOD": "POST", "HTTP_ORIGIN": "https://cargo.example.org", "CONTENT_TYPE": "application/json",
                   "CONTENT_LENGTH": str(len(payload)), "wsgi.input": io.BytesIO(payload)}
        options.update(changes)
        return self.call("/api/admin/login", authenticated=False, **options)

    def test_admin_login_sets_server_verified_cookie_and_allows_workspace(self):
        self.assertFalse(json.loads(self.call("/api/admin/session", authenticated=False)["body"])["authenticated"])
        response = self.admin_login()
        self.assertTrue(response["status"].startswith("200"))
        cookie = response["headers"]["Set-Cookie"]
        for flag in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=1800"):
            self.assertIn(flag, cookie)
        self.assertNotIn(b"password", response["body"])
        self.assertTrue(json.loads(self.call("/api/admin/session", authenticated=False, HTTP_COOKIE=cookie)["body"])["authenticated"])
        self.assertTrue(self.call(authenticated=False, HTTP_COOKIE=cookie)["status"].startswith("200"))
        self.assertFalse(json.loads(self.call("/api/admin/session", authenticated=False, HTTP_COOKIE="deinsure_admin=forged")["body"])["authenticated"])

    def test_admin_bad_password_origin_and_malformed_requests_fail_closed(self):
        self.assertTrue(self.admin_login({"username": "mentor", "password": "incorrect"})["status"].startswith("401"))
        self.assertTrue(self.admin_login(HTTP_ORIGIN="https://evil.example.org")["status"].startswith("403"))
        self.assertTrue(self.admin_login(HTTP_ORIGIN=None)["status"].startswith("403"))
        self.assertTrue(self.admin_login(HTTP_SEC_FETCH_SITE="cross-site")["status"].startswith("403"))
        self.assertTrue(self.admin_login(CONTENT_LENGTH="9999")["status"].startswith("413"))
        self.assertTrue(self.admin_login(CONTENT_TYPE="text/plain")["status"].startswith("415"))
        for body in ([], {"username": "mentor", "password": "x", "role": "admin"}, {"username": "\ud800", "password": "x"}):
            self.assertTrue(self.admin_login(body)["status"].startswith("400"))

    def test_admin_sessions_rotate_expire_and_logout_rejects_reuse(self):
        old = self.admin_login()["headers"]["Set-Cookie"]
        new = self.admin_login(HTTP_COOKIE=old)["headers"]["Set-Cookie"]
        self.assertFalse(json.loads(self.call("/api/admin/session", authenticated=False, HTTP_COOKIE=old)["body"])["authenticated"])
        self.call("/api/admin/logout", authenticated=False, REQUEST_METHOD="POST", HTTP_ORIGIN="https://cargo.example.org",
                  CONTENT_TYPE="application/json", CONTENT_LENGTH="2", **{"wsgi.input": io.BytesIO(b"{}"), "HTTP_COOKIE": new})
        self.assertFalse(json.loads(self.call("/api/admin/session", authenticated=False, HTTP_COOKIE=new)["body"])["authenticated"])
        with patch("cloud.web_gateway.time.monotonic", return_value=1000):
            expiring = self.admin_login()["headers"]["Set-Cookie"]
        with patch("cloud.web_gateway.time.monotonic", return_value=2801):
            self.assertFalse(json.loads(self.call("/api/admin/session", authenticated=False, HTTP_COOKIE=expiring)["body"])["authenticated"])

    def test_admin_login_attempts_are_rate_limited(self):
        for _ in range(20):
            self.assertTrue(self.admin_login({"username": "mentor", "password": "incorrect"})["status"].startswith("401"))
        self.assertTrue(self.admin_login()["status"].startswith("429"))

    def test_admin_cookie_is_not_forwarded_to_telemetry_backend(self):
        cookie = self.admin_login()["headers"]["Set-Cookie"].split(";", 1)[0]
        upstream = MagicMock()
        upstream.getresponse.return_value.status = 200
        upstream.getresponse.return_value.read.return_value = b'{}'
        upstream.getresponse.return_value.getheaders.return_value = []
        with patch("cloud.web_gateway.http.client.HTTPConnection", return_value=upstream):
            response = self.call("/api/telemetry", authenticated=False, HTTP_COOKIE=cookie + "; deinsure_client=client-session")
        self.assertTrue(response["status"].startswith("200"))
        self.assertEqual(upstream.request.call_args.kwargs["headers"]["Cookie"], "deinsure_client=client-session")

    def test_only_explicit_local_gateway_accepts_local_preview_login_origin(self):
        self.assertTrue(self.admin_login(HTTP_ORIGIN="http://localhost:5173")["status"].startswith("403"))
        self.gateway = Gateway(Path(self.folder.name), "http://127.0.0.1:8080", "mentor", "a-test-password-with-at-least-24-chars", local=True)
        response = self.admin_login(HTTP_HOST="127.0.0.1:8080", HTTP_ORIGIN="http://localhost:5173")
        self.assertTrue(response["status"].startswith("200"))
        self.assertNotIn("Secure", response["headers"]["Set-Cookie"])
