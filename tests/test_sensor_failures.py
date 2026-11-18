import unittest

from ingestion.validator import validate_telemetry_packet
from tests.signing import PUBLIC_KEY, sign_packet


class TestSensorFailures(unittest.TestCase):
    def test_dht22_sensor_error_handling(self):
        packet = sign_packet(device_id="sensor-failure", nonce=400001,
                             temp=None, hum=None, temp_status="SENSOR_ERROR", hum_status="SENSOR_ERROR")
        valid, _, data = validate_telemetry_packet(packet, PUBLIC_KEY)
        self.assertTrue(valid)
        self.assertIsNone(data["temp"])
        self.assertEqual(data["temp_status"], "SENSOR_ERROR")

    def test_gps_unavailable_handling(self):
        packet = sign_packet(device_id="gps-failure", nonce=400002,
                             gps_status="GPS_UNAVAILABLE")
        valid, _, data = validate_telemetry_packet(packet, PUBLIC_KEY)
        self.assertTrue(valid)
        self.assertIsNone(data["lat"])
        self.assertIsNone(data["lng"])


if __name__ == "__main__":
    unittest.main()
