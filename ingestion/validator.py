"""Validate device telemetry before it can affect risk or settlement."""

import json
import math
import os
import time
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec


MAX_TIMESTAMP_DRIFT_SECONDS = 60.0
PUBLIC_KEY_PATH = os.path.join(os.path.dirname(__file__), "..", "ml", "certs", "device_public.pem")


def validate_telemetry_packet(raw_payload, public_key_pem=None):
    """Verify without side effects; ingestion atomically persists replay protection."""
    if not isinstance(raw_payload, dict):
        return False, "INVALID_SCHEMA", {}
    signed_payload = raw_payload.get("signed_payload")
    signature_hex = raw_payload.get("sig")
    if not isinstance(signed_payload, str) or not isinstance(signature_hex, str):
        return False, "MISSING_SIGNATURE", {}
    if len(signed_payload) > 4096 or len(signature_hex) > 160:
        return False, "INVALID_SIGNATURE_OR_PAYLOAD", {}
    try:
        data = json.loads(signed_payload)
        if not isinstance(data, dict):
            raise ValueError("Expected object")
        signature = bytes.fromhex(signature_hex.removeprefix("0x"))
        key_data = public_key_pem if public_key_pem is not None else Path(PUBLIC_KEY_PATH).read_bytes()
        key = serialization.load_pem_public_key(key_data)
        if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256K1):
            return False, "INVALID_DEVICE_KEY", {}
        key.verify(signature, signed_payload.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
    except (ValueError, TypeError, OSError, InvalidSignature, RecursionError):
        return False, "INVALID_SIGNATURE_OR_PAYLOAD", {}

    try:
        device_id = data["device_id"]
        seq = data["seq"]
        nonce = data["nonce"]
        ts = _sensor(data["ts"], 0, 1e12)
        if (not isinstance(device_id, str) or not device_id.strip() or len(device_id) > 128
                or type(seq) is not int or not 0 <= seq <= 0xFFFFFFFF
                or type(nonce) is not int or not 0 <= nonce <= 0xFFFFFFFF):
            raise ValueError("Invalid identity")
        if not math.isfinite(ts) or abs(time.time() - ts) > MAX_TIMESTAMP_DRIFT_SECONDS:
            return False, "STALE_TIMESTAMP", {}
        temp_status = data.get("temp_status", "OK")
        hum_status = data.get("hum_status", "OK")
        gps_status = data.get("gps_status", "OK")
        battery_status = data.get("battery_status", "OK")
        for status, allowed in ((temp_status, ("OK", "SENSOR_ERROR")),
                                (hum_status, ("OK", "SENSOR_ERROR")),
                                (gps_status, ("OK", "GPS_UNAVAILABLE")),
                                (battery_status, ("OK", "BATTERY_UNAVAILABLE", "SENSOR_ERROR"))):
            if not isinstance(status, str) or status not in allowed:
                raise ValueError("Unknown sensor status")
        temp = _sensor(data.get("temp"), -50, 80) if temp_status == "OK" else None
        hum = _sensor(data.get("hum"), 0, 100) if hum_status == "OK" else None
        battery = _sensor(data.get("bat", data.get("battery")), 0, 100) if battery_status == "OK" else None
        lat = lng = None
        if gps_status == "OK":
            lat = _sensor(data.get("lat"), -90, 90)
            lng = _sensor(data.get("lng"), -180, 180)
    except (KeyError, TypeError, ValueError, OverflowError):
        return False, "INVALID_SCHEMA_OR_SENSOR_BOUNDS", {}

    return True, "VALID_TELEMETRY", {
        "device_id": device_id, "seq": seq, "nonce": nonce, "timestamp": ts,
        "updated": time.time(), "temp": temp, "hum": hum, "lat": lat, "lng": lng,
        "battery": int(battery) if battery is not None else None,
        "temp_status": temp_status, "hum_status": hum_status,
        "gps_status": gps_status, "battery_status": battery_status,
        "sig": signature_hex, "signed_payload": signed_payload, "online": True,
    }


def _sensor(value, minimum, maximum):
    if type(value) not in (int, float):
        raise ValueError("Expected a numeric sensor value")
    number = float(value)
    if not math.isfinite(number) or not minimum <= number <= maximum:
        raise ValueError("Sensor out of bounds")
    return number
