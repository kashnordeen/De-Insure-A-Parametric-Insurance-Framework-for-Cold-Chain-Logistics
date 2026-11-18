import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from ingestion import db
from ingestion.validator import validate_telemetry_packet
from tests.signing import PUBLIC_KEY, sign_packet


class IngestionRegressionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.database = patch.object(db, "DB_PATH", str(Path(self.folder.name) / "test.db"))
        self.database.start()
        self.addCleanup(self.database.stop)
        db.init_db()

    def validate(self, **values):
        return validate_telemetry_packet(sign_packet(**values), PUBLIC_KEY)

    def test_validation_does_not_consume_packet_before_storage(self):
        packet = sign_packet(device_id="retry-storage", nonce=30001)
        self.assertTrue(validate_telemetry_packet(packet, PUBLIC_KEY)[0])
        self.assertTrue(validate_telemetry_packet(packet, PUBLIC_KEY)[0])

    def test_identity_and_counter_types_are_strict(self):
        for field, value in (("seq", True), ("seq", 1.5), ("nonce", "12"), ("ts", True),
                             ("device_id", "   "), ("temp", True), ("hum_status", [])):
            with self.subTest(field=field, value=value):
                self.assertFalse(self.validate(**{field: value})[0])

    def test_equator_and_prime_meridian_are_valid_coordinates(self):
        accepted, _, data = self.validate(lat=0.0, lng=23.0, gps_status="OK")
        self.assertTrue(accepted)
        self.assertEqual((data["lat"], data["lng"]), (0.0, 23.0))

    def test_nonce_lives_for_entire_future_timestamp_replay_window(self):
        with patch.object(db.time, "time", return_value=1000):
            self.assertTrue(db.reserve_nonce("future-device", 1))
        with patch.object(db.time, "time", return_value=1061):
            self.assertFalse(db.reserve_nonce("future-device", 1))

    def test_acceptance_is_atomic_and_rejects_replayed_or_older_records(self):
        _, _, record = self.validate(device_id="atomic", nonce=50001)
        self.assertEqual(db.accept_telemetry_record(record), (True, "VALID_TELEMETRY"))
        self.assertEqual(db.accept_telemetry_record(record), (False, "REPLAY_ATTACK_DUPLICATE_NONCE"))
        older = {**record, "nonce": 50002, "timestamp": record["timestamp"] - 1}
        self.assertEqual(db.accept_telemetry_record(older), (False, "OUT_OF_ORDER_TELEMETRY"))
        self.assertEqual(len(db.get_latest_telemetry()), 1)

    def test_storage_failure_does_not_burn_nonce(self):
        _, _, record = self.validate(device_id="storage-failure", nonce=50003)
        with patch.object(db, "_insert_telemetry", side_effect=RuntimeError("disk full")):
            with self.assertRaises(RuntimeError):
                db.accept_telemetry_record(record)
        self.assertTrue(db.accept_telemetry_record(record)[0])

    def test_concurrent_duplicate_is_stored_exactly_once(self):
        _, _, record = self.validate(device_id="concurrent", nonce=51000)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(db.accept_telemetry_record, [record, record]))
        self.assertEqual(sum(accepted for accepted, _ in results), 1)
        self.assertEqual(len(db.get_latest_telemetry()), 1)


if __name__ == "__main__":
    unittest.main()
