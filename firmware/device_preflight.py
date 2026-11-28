"""List ESP32 adapters or verify signed USB telemetry without flashing or settling."""

import argparse
import hashlib
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingestion.validator import validate_telemetry_packet  # noqa: E402

ESP32_USB_VENDORS = {0x10C4, 0x1A86, 0x303A, 0x0403}


def select_port(ports, requested=None):
    if requested:
        for port in ports:
            if port.device.casefold() == requested.casefold():
                return port.device
        raise ValueError(f"Requested port {requested} is not detected")
    if not ports:
        raise ValueError("Connect the ESP32 with a USB data cable, then run this check again")
    candidates = [port.device for port in ports if port.vid in ESP32_USB_VENDORS]
    if len(candidates) == 1:
        return candidates[0]
    raise ValueError("Select the ESP32 explicitly with --port; no unique supported USB adapter was found")


def packet_lines(chunks, max_length=8192):
    buffer = b""
    discarding = False
    for chunk in chunks:
        buffer += chunk
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            if not discarding and len(line) <= max_length:
                yield line.rstrip(b"\r").decode("utf-8", errors="replace")
            discarding = False
        if len(buffer) > max_length:
            buffer = b""
            discarding = True


def inspect_packets(lines, public_key, expected_device_id):
    reasons = Counter()
    diagnostics = Counter()
    seen = set()
    valid = duplicates = 0
    last_reading = None
    for line in lines:
        if not line.startswith("{"):
            if "Task watchdog got triggered" in line:
                diagnostics["watchdog_timeout"] += 1
            elif "rst:" in line and "boot:" in line:
                diagnostics["device_reset"] += 1
            elif "ECDSA signing failed" in line or "signing key unavailable" in line:
                diagnostics["signing_unavailable"] += 1
            elif "Telemetry publish failed" in line:
                diagnostics["mqtt_publish_failure"] += 1
            elif "Wi-Fi disconnected; telemetry waiting" in line:
                diagnostics["wifi_unavailable"] += 1
            elif "Network time unavailable; telemetry waiting" in line:
                diagnostics["time_unavailable"] += 1
            elif "AWS MQTT connection failed; will retry" in line:
                diagnostics["mqtt_connect_failure"] += 1
            continue  # Boot/status text is not telemetry and is never executed.
        try:
            packet = json.loads(line)
        except (ValueError, RecursionError):
            reasons["INVALID_JSON"] += 1
            continue
        accepted, reason, data = validate_telemetry_packet(packet, public_key)
        if accepted and data["device_id"] != expected_device_id:
            accepted, reason = False, "UNEXPECTED_DEVICE"
        if not accepted:
            reasons[reason] += 1
            continue
        identity = (data["device_id"], data["nonce"])
        if identity in seen:
            duplicates += 1
            continue
        seen.add(identity)
        valid += 1
        last_reading = {
            "temperature_c": data["temp"], "humidity_percent": data["hum"],
            "battery_percent": data["battery"], "temperature_status": data["temp_status"],
            "humidity_status": data["hum_status"], "battery_status": data["battery_status"],
            "gps_available": data["lat"] is not None and data["lng"] is not None,
        }
    return {"valid_packets": valid, "duplicate_packets": duplicates,
            "rejected_packets": sum(reasons.values()), "rejection_reasons": dict(reasons),
            "diagnostic_counts": dict(diagnostics), "last_reading": last_reading}


def open_monitor(port, serial_factory=None):
    if serial_factory is None:
        from serial import Serial
        serial_factory = Serial
    stream = serial_factory(port=None, baudrate=115200, timeout=1, write_timeout=1)
    # Set these before open; do not intentionally reset or enter the bootloader.
    stream.dtr = False
    stream.rts = False
    stream.port = port
    try:
        stream.open()
    except Exception:
        stream.close()
        raise
    return stream


def serial_chunks(stream, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        chunk = stream.read(256)
        if chunk:
            yield chunk


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--monitor", action="store_true", help="Read and verify signed packets; never flash or submit claims")
    parser.add_argument("--port", help="Explicit serial port, required when adapter selection is ambiguous")
    parser.add_argument("--seconds", type=int, default=20, help="Bounded capture duration (1-300 seconds)")
    args = parser.parse_args(argv)
    if not 1 <= args.seconds <= 300:
        parser.error("--seconds must be between 1 and 300")
    try:
        from serial.tools.list_ports import comports
        from serial import SerialException
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
    except ImportError:
        print("Install the project Python requirements and firmware/requirements.txt before running preflight", file=sys.stderr)
        return 1
    try:
        public_key = (ROOT / "ml/certs/device_public.pem").read_bytes()
        key = serialization.load_pem_public_key(public_key)
        if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256K1):
            raise ValueError("Expected the configured secp256k1 public key")
        ports = sorted(comports(), key=lambda port: port.device)
        report = {
            "configured_public_key": "valid secp256k1",
            "public_key_fingerprint": hashlib.sha256(key.public_bytes(
                serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).hexdigest()[:16],
            "provisioning_headers_present": {name: (ROOT / name / "src/secrets.h").is_file()
                                             for name in ("device", "firmware")},
            "ports": [{"port": port.device, "esp32_candidate": port.vid in ESP32_USB_VENDORS} for port in ports],
        }
        print(json.dumps(report, indent=2), flush=True)
        selected = select_port(ports, args.port)
        if not args.monitor:
            print(f"Detected candidate {selected}; add --monitor to verify physical telemetry")
            return 0
        print(f"Reading {selected} at 115200 baud for {args.seconds} seconds; no writes or claims", flush=True)
        with open_monitor(selected) as stream:
            result = inspect_packets(packet_lines(serial_chunks(stream, args.seconds)), public_key,
                                     os.getenv("DEINSURE_DEVICE_ID", "ESP32_DeInsure_001"))
        print(json.dumps(result, indent=2))
        return 0 if result["valid_packets"] else 3
    except (OSError, ValueError, SerialException) as error:
        print(f"Device preflight: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
