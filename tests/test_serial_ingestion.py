import json
from pathlib import Path
from unittest.mock import patch, MagicMock

from ingestion import db, validator
from ml import oracle_aws
from firmware import device_preflight
from tests.signing import PUBLIC_KEY, sign_packet, DatabaseTestCase


class SerialIngestionTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        key = Path(self.folder.name) / "public.pem"
        key.write_bytes(PUBLIC_KEY)
        for target, name, value in ((validator, "PUBLIC_KEY_PATH", str(key)),
                                     (oracle_aws, "EXPECTED_DEVICE_ID", "test-device"),
                                     (oracle_aws, "SOURCE_NAME", "serial"),
                                     (oracle_aws, "DEPLOYMENT", Path(self.folder.name) / "missing.json")):
            setting = patch.object(target, name, value)
            setting.start()
            self.addCleanup(setting.stop)
        oracle_aws.temp_history.clear()
        oracle_aws.latest_telemetry = {"updated": 0}
        oracle_aws.latest_decision = {"status": "NO_VALIDATED_TELEMETRY"}

    def test_serial_records_use_the_real_storage_and_inference_gate(self):
        packet = sign_packet(temp=5, hum=50)
        oracle_aws.ingest_serial_lines(["boot", "{broken json}", json.dumps(packet)])
        self.assertEqual(len(db.get_latest_telemetry()), 1)
        self.assertEqual(oracle_aws.latest_telemetry["temp"], 5)
        self.assertEqual(oracle_aws.latest_telemetry["source"], "serial")
        self.assertEqual(oracle_aws.latest_decision["status"], "MONITORING")

    def test_invalid_signatures_and_duplicates_cannot_enter_twice(self):
        packet = sign_packet(temp=5)
        invalid = {**packet, "sig": "00"}
        with patch.object(oracle_aws, "submit_votes") as submit:
            oracle_aws.ingest_serial_lines([json.dumps(invalid), json.dumps(packet), json.dumps(packet)])
        self.assertEqual(len(db.get_latest_telemetry()), 1)
        self.assertEqual(oracle_aws.last_error, "REPLAY_ATTACK_DUPLICATE_NONCE")
        submit.assert_not_called()

    def test_serial_sensor_failure_is_displayable_but_cannot_claim(self):
        packet = sign_packet(temp=None, hum=None, temp_status="SENSOR_ERROR", hum_status="SENSOR_ERROR")
        with patch.object(oracle_aws, "submit_votes") as submit:
            oracle_aws.ingest_serial_lines([json.dumps(packet)])
        self.assertEqual(oracle_aws.latest_decision["status"], "SENSOR_UNAVAILABLE")
        submit.assert_not_called()

    def test_disconnect_clears_live_readings_and_risk_before_retry(self):
        stream = MagicMock()
        stream.__enter__.return_value = stream
        stream.write.side_effect = len
        stream.read.side_effect = [(json.dumps(sign_packet(temp=5)) + "\n").encode(), OSError("disconnected")]
        with patch.object(device_preflight, "open_monitor", return_value=stream), \
             patch.object(oracle_aws.time, "sleep", side_effect=KeyboardInterrupt), \
             self.assertRaises(KeyboardInterrupt):
            oracle_aws.run_serial_source("COM-test")
        self.assertEqual(len(db.get_latest_telemetry()), 1)
        self.assertEqual(oracle_aws.latest_telemetry["updated"], 0)
        self.assertEqual(oracle_aws.last_error, "SERIAL_UNAVAILABLE")
        self.assertNotIn("risk_probability", oracle_aws.decision_snapshot())
        stream.__exit__.assert_called_once()
