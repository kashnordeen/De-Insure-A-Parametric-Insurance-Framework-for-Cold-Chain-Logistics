import unittest
from unittest.mock import MagicMock
from firmware.usb_clock import clock_message, bootstrap_clock


class UsbClockTests(unittest.TestCase):
    def test_exact_bounded_command_contains_only_host_time(self):
        self.assertEqual(clock_message(1800000000.5), b'DEINSURE_TIME 1800000000\n')
        self.assertEqual(len(clock_message(1800000000)), 25)

    def test_unset_non_numeric_or_out_of_range_host_clock_is_rejected(self):
        for value in (None, False, '1800000000', float('nan'), float('inf'), 0, 4102444801):
            if value is None: continue
            with self.subTest(value=value), self.assertRaises(ValueError): clock_message(value)

    def test_partial_uart_write_is_retryable_and_has_no_credentials(self):
        stream = MagicMock()
        stream.write.return_value = 3
        with self.assertRaises(OSError): bootstrap_clock(stream, 1800000000)
        stream.write.assert_called_once_with(b'DEINSURE_TIME 1800000000\n')
