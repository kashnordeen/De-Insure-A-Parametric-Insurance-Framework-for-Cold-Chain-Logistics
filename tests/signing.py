import json
import time
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from ingestion import db


class DatabaseTestCase(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        database = patch.object(db, "DB_PATH", str(Path(self.folder.name) / "test.db"))
        database.start()
        self.addCleanup(database.stop)
        db.init_db()

KEY = ec.generate_private_key(ec.SECP256K1())
PUBLIC_KEY = KEY.public_key().public_bytes(
    serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
)


def sign_packet(**values):
    data = {
        "device_id": "test-device", "seq": 1, "nonce": 1,
        "ts": time.time(), "temp": 5.0, "hum": 50.0,
        "gps_status": "GPS_UNAVAILABLE", "bat": 90,
    }
    data.update(values)
    signed_payload = json.dumps(data, separators=(",", ":"))
    signature = KEY.sign(signed_payload.encode(), ec.ECDSA(hashes.SHA256()))
    return {"signed_payload": signed_payload, "sig": signature.hex()}
