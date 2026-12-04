import io
import json
import time
import unittest
from unittest.mock import patch

from ml import oracle_aws


def request(path, host="127.0.0.1:5001", origin=None):
    headers = f"Host: {host}\r\n" + (f"Origin: {origin}\r\n" if origin else "")
    class Connection:
        output = io.BytesIO()
        def makefile(self, mode, *args):
            return io.BytesIO(f"GET {path} HTTP/1.0\r\n{headers}\r\n".encode()) if "r" in mode else self.output
        def sendall(self, value): self.output.write(value)
    connection = Connection()
    with patch.object(oracle_aws.TelemetryHandler, "log_message"):
        oracle_aws.TelemetryHandler(connection, ("127.0.0.1", 1234), None)
    head, body = connection.output.getvalue().split(b"\r\n\r\n", 1)
    return head.decode(), json.loads(body)


class ApiSecurityTests(unittest.TestCase):
    def test_rebinding_host_and_untrusted_origins_are_rejected(self):
        self.assertIn("403", request("/telemetry", host="attacker.example:5001")[0])
        self.assertIn("403", request("/telemetry", origin="https://attacker.example")[0])

    def test_response_is_uncacheable_and_does_not_expose_internal_errors(self):
        with patch.object(oracle_aws, "last_error", "STORAGE_UNAVAILABLE: secret/path/token"):
            head, body = request("/health")
        self.assertIn("Cache-Control: no-store", head)
        self.assertIn("X-Content-Type-Options: nosniff", head)
        self.assertEqual(body["last_error"], "STORAGE_UNAVAILABLE")

    def test_signed_payload_is_not_republished_by_the_read_api(self):
        with patch.object(oracle_aws, "latest_telemetry", {"updated": time.time(), "temp": 5,
                         "signed_payload": "private receipt internals"}):
            _, body = request("/telemetry")
        self.assertNotIn("signed_payload", body)

    def test_history_is_bounded_and_unknown_routes_return_json(self):
        self.assertIn("400", request("/history?limit=100000")[0])
        head, body = request("/missing")
        self.assertIn("404", head)
        self.assertIn("error", body)

    def test_settlement_errors_are_redacted_without_hiding_status(self):
        with patch.object(oracle_aws, "latest_decision", {"status": "SETTLEMENT_PENDING",
                         "settlement_error": "credentials and file paths"}):
            _, body = request("/decision")
        self.assertEqual(body["status"], "SETTLEMENT_PENDING")
        self.assertNotIn("settlement_error", body)

    def test_history_storage_errors_return_a_generic_retryable_response(self):
        with patch.object(oracle_aws, "get_latest_telemetry", side_effect=OSError("secret path")):
            head, body = request("/history")
        self.assertIn("503", head)
        self.assertEqual(body, {"error": "STORAGE_UNAVAILABLE"})

    def test_internal_client_snapshot_redacts_payload_and_survives_unavailable_dependencies(self):
        with patch.object(oracle_aws, 'latest_telemetry', {'updated': time.time(), 'temp': 5,
                         'device_id': 'assigned-device', 'seq': 9, 'signed_payload': 'private signature'}), \
             patch.object(oracle_aws, 'get_latest_telemetry', side_effect=OSError('private path')), \
             patch.object(oracle_aws, 'get_contract_status', side_effect=OSError('private credentials')):
            head, body = request('/client_snapshot')
        self.assertIn('200', head)
        self.assertTrue(body['reading']['online'])
        self.assertEqual(body['reading']['device_id'], 'assigned-device')
        self.assertNotIn('signed_payload', body['reading'])
        self.assertEqual(body['records'], [])
        self.assertFalse(body['policy']['connected'])
        self.assertIn('403', request('/client_snapshot', host='attacker.example:5001')[0])
