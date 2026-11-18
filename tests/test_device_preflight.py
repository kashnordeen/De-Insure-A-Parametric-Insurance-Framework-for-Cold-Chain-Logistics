import json
import unittest
from types import SimpleNamespace

from firmware.device_preflight import inspect_packets, packet_lines, select_port, open_monitor
from tests.signing import PUBLIC_KEY, sign_packet


class DevicePreflightTests(unittest.TestCase):
    def test_no_device_has_an_actionable_message(self):
        with self.assertRaisesRegex(ValueError, "Connect the ESP32"):
            select_port([])

    def test_one_supported_usb_adapter_is_selected(self):
        ports = [SimpleNamespace(device="COM8", vid=0x10C4),
                 SimpleNamespace(device="COM9", vid=None)]
        self.assertEqual(select_port(ports), "COM8")

    def test_ambiguous_devices_require_an_explicit_port(self):
        ports = [SimpleNamespace(device=name, vid=0x10C4) for name in ("COM8", "COM9")]
        with self.assertRaisesRegex(ValueError, "--port"):
            select_port(ports)
        self.assertEqual(select_port(ports, "com9"), "COM9")

    def test_missing_explicit_port_is_never_opened(self):
        with self.assertRaisesRegex(ValueError, "not detected"):
            select_port([SimpleNamespace(device="COM8", vid=0x10C4)], "COM3")

    def test_fragmented_lines_are_reassembled_and_oversized_lines_discarded(self):
        chunks = [b"boot\r\n{\"a\":", b"1}\n", b"x" * 33, b"tail\nOK\n"]
        self.assertEqual(list(packet_lines(chunks, max_length=32)), ["boot", '{"a":1}', "OK"])

    def test_capture_verifies_signatures_counts_duplicates_and_redacts_precise_gps(self):
        packet = sign_packet(lat=0, lng=23, gps_status="OK")
        corrupt = {**packet, "sig": "00"}
        result = inspect_packets(["boot", json.dumps(packet), json.dumps(packet), json.dumps(corrupt)],
                                 PUBLIC_KEY, "test-device")
        self.assertEqual((result["valid_packets"], result["duplicate_packets"], result["rejected_packets"]), (1, 1, 1))
        self.assertTrue(result["last_reading"]["gps_available"])
        self.assertNotIn("lat", result["last_reading"])
        self.assertNotIn("signed_payload", json.dumps(result))

    def test_unexpected_device_never_counts_as_verified(self):
        result = inspect_packets([json.dumps(sign_packet(device_id="other-device"))], PUBLIC_KEY, "expected-device")
        self.assertEqual(result["valid_packets"], 0)
        self.assertEqual(result["rejection_reasons"], {"UNEXPECTED_DEVICE": 1})

    def test_silent_telemetry_capture_reports_watchdog_without_raw_boot_logs(self):
        lines = ["E (20257) task_wdt: Task watchdog got triggered.",
                 "rst:0xc (SW_CPU_RESET),boot:0x17", "unrelated private boot text"]
        result = inspect_packets(lines, PUBLIC_KEY, "test-device")
        self.assertEqual(result["diagnostic_counts"], {"watchdog_timeout": 1, "device_reset": 1})
        self.assertEqual(result["valid_packets"], 0)
        self.assertNotIn("private boot text", json.dumps(result))

    def test_network_waiting_states_are_reported_without_credentials(self):
        result = inspect_packets(["Wi-Fi disconnected; telemetry waiting",
                                  "Network time unavailable; telemetry waiting",
                                  "AWS MQTT connection failed; will retry"], PUBLIC_KEY, "test-device")
        self.assertEqual(result["diagnostic_counts"], {"wifi_unavailable": 1, "time_unavailable": 1,
                                                       "mqtt_connect_failure": 1})

    def test_monitor_sets_control_lines_before_open_and_does_not_write(self):
        class FakeSerial:
            def __init__(self, **kwargs):
                self.options = kwargs
            def open(self):
                self.open_settings = (self.port, self.dtr, self.rts)

        stream = open_monitor("COM8", FakeSerial)
        self.assertEqual(stream.open_settings, ("COM8", False, False))
        self.assertEqual(stream.options["timeout"], 1)
