import json
import time
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from ingestion.validator import validate_telemetry_packet
from ingestion import db
from tests.signing import DatabaseTestCase


class SecureIngestionTests(DatabaseTestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = ec.generate_private_key(ec.SECP256K1())
        cls.public_key = cls.key.public_key().public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo,
        )

    def packet(self, **changes):
        data = {
            "device_id": "test-device", "seq": 1, "nonce": 123456,
            "ts": time.time(), "temp": 5.0, "hum": 60.0,
            "gps_status": "GPS_UNAVAILABLE", "bat": 78,
        }
        data.update(changes)
        signed_payload = json.dumps(data, separators=(",", ":"))
        signature = self.key.sign(signed_payload.encode(), ec.ECDSA(hashes.SHA256()))
        return {"signed_payload": signed_payload, "sig": signature.hex()}

    def test_accepts_signed_packet_and_preserves_battery(self):
        valid, reason, data = validate_telemetry_packet(self.packet(), self.public_key)
        self.assertEqual((valid, reason, data.get("battery")), (True, "VALID_TELEMETRY", 78))

    def test_rejects_bad_signature(self):
        packet = self.packet(nonce=123457)
        packet["sig"] = "00"
        self.assertFalse(validate_telemetry_packet(packet, self.public_key)[0])

    def test_rejects_modified_measurement(self):
        packet = self.packet(nonce=123460)
        packet["signed_payload"] = packet["signed_payload"].replace('"temp":5.0', '"temp":25.0')
        self.assertEqual(validate_telemetry_packet(packet, self.public_key)[1],
                         "INVALID_SIGNATURE_OR_PAYLOAD")

    def test_rejects_stale_packet(self):
        self.assertFalse(validate_telemetry_packet(
            self.packet(nonce=123458, ts=time.time() - 3600), self.public_key
        )[0])

    def test_rejects_out_of_range_sensor(self):
        self.assertEqual(validate_telemetry_packet(
            self.packet(nonce=123461, temp=120), self.public_key
        )[1], "INVALID_SCHEMA_OR_SENSOR_BOUNDS")

    def test_rejects_replay(self):
        packet = self.packet(nonce=123459)
        valid, _, data = validate_telemetry_packet(packet, self.public_key)
        self.assertTrue(valid)
        self.assertTrue(db.accept_telemetry_record(data)[0])
        self.assertEqual(db.accept_telemetry_record(data)[1],
                         "REPLAY_ATTACK_DUPLICATE_NONCE")

    def test_nonce_reservation_survives_new_database_connection(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[1]) as folder, \
             patch.object(db, "DB_PATH", str(Path(folder) / "telemetry.db")):
            db.init_db()
            self.assertTrue(db.reserve_nonce("device", 123))
            self.assertFalse(db.reserve_nonce("device", 123))


if __name__ == "__main__":
    unittest.main()
