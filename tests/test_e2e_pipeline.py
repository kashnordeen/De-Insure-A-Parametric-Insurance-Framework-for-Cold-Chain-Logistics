import unittest

from ingestion.db import get_latest_telemetry, save_telemetry_record
from ingestion.validator import validate_telemetry_packet
from oracle.consensus_engine import ConsensusEngine
from tests.signing import PUBLIC_KEY, sign_packet, DatabaseTestCase


class TestE2EPipeline(DatabaseTestCase):
    def test_signed_telemetry_to_persisted_consensus(self):
        packet = sign_packet(device_id="ESP32_E2E_NODE_01", nonce=777001,
                             temp=19.8, hum=82.5, bat=92)
        valid, reason, data = validate_telemetry_packet(packet, PUBLIC_KEY)
        self.assertEqual((valid, reason), (True, "VALID_TELEMETRY"))
        save_telemetry_record(data)
        self.assertEqual(get_latest_telemetry(limit=1)[0]["battery"], 92)

        next_packet = sign_packet(device_id="ESP32_E2E_NODE_01", seq=2,
                                  nonce=777002, temp=19.8, hum=82.5, bat=92)
        result = ConsensusEngine().evaluate_journey_packet(
            next_packet, [16.5, 18.0], PUBLIC_KEY
        )
        self.assertTrue(result["consensus_reached"])
        self.assertEqual(result["status"], "CLAIM_APPROVED")


if __name__ == "__main__":
    unittest.main()
