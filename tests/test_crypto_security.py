import unittest

from ingestion.validator import validate_telemetry_packet
from tests.signing import PUBLIC_KEY, sign_packet, DatabaseTestCase
from ingestion.db import accept_telemetry_record


class TestCryptoSecurity(DatabaseTestCase):
    def test_valid_telemetry_packet(self):
        valid, reason, data = validate_telemetry_packet(
            sign_packet(device_id="security-valid", nonce=100001, temp=5.4), PUBLIC_KEY
        )
        self.assertEqual((valid, reason, data["temp"]), (True, "VALID_TELEMETRY", 5.4))

    def test_replay_attack_duplicate_nonce(self):
        packet = sign_packet(device_id="security-replay", nonce=999999)
        valid, _, data = validate_telemetry_packet(packet, PUBLIC_KEY)
        self.assertTrue(valid)
        self.assertTrue(accept_telemetry_record(data)[0])
        self.assertEqual(accept_telemetry_record(data)[1],
                         "REPLAY_ATTACK_DUPLICATE_NONCE")


if __name__ == "__main__":
    unittest.main()
