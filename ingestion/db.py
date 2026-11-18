"""
De-Insure Traceable Telemetry Persistence Engine (SQLite)
Stores verifiable telemetry records with sequence IDs, device signatures, and sensor error states.
"""

import sqlite3
import os
import json
import time
from contextlib import closing

from ingestion.validator import MAX_TIMESTAMP_DRIFT_SECONDS

NONCE_RETENTION_SECONDS = 2 * MAX_TIMESTAMP_DRIFT_SECONDS

DB_PATH = os.getenv("DEINSURE_DB_PATH", os.path.join(os.path.dirname(__file__), "telemetry_store.local.db"))

def init_db():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS telemetry_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT NOT NULL,
            seq INTEGER,
            nonce INTEGER,
            timestamp REAL,
            updated REAL,
            temp REAL,
            hum REAL,
            lat REAL,
            lng REAL,
            battery INTEGER,
            temp_status TEXT,
            hum_status TEXT,
            gps_status TEXT,
            battery_status TEXT,
            sig TEXT,
            raw_payload TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS accepted_nonces (
            device_id TEXT NOT NULL,
            nonce INTEGER NOT NULL,
            seen_at REAL NOT NULL,
            PRIMARY KEY (device_id, nonce)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS pending_claims (
            deployment TEXT PRIMARY KEY,
            packet TEXT NOT NULL
        )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS telemetry_device_time ON telemetry_logs(device_id, timestamp)")
    conn.commit()
    conn.close()


def reserve_nonce(device_id, nonce, seen_at=None):
    """Atomically reject a replay, including after a service restart."""
    seen_at = time.time() if seen_at is None else seen_at
    conn = sqlite3.connect(DB_PATH)
    try:
        with conn:
            conn.execute("DELETE FROM accepted_nonces WHERE seen_at < ?", (seen_at - NONCE_RETENTION_SECONDS,))
            cursor = conn.execute(
                "INSERT OR IGNORE INTO accepted_nonces (device_id, nonce, seen_at) VALUES (?, ?, ?)",
                (device_id, nonce, seen_at),
            )
            return cursor.rowcount == 1
    finally:
        conn.close()

def save_telemetry_record(sanitized_data):
    conn = sqlite3.connect(DB_PATH)
    try:
        with conn:
            _insert_telemetry(conn, sanitized_data)
    finally:
        conn.close()


def accept_telemetry_record(data):
    """Commit the record and replay marker together, or commit neither."""
    conn = sqlite3.connect(DB_PATH)
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            now = time.time()
            conn.execute("DELETE FROM accepted_nonces WHERE seen_at < ?", (now - NONCE_RETENTION_SECONDS,))
            inserted = conn.execute(
                "INSERT OR IGNORE INTO accepted_nonces VALUES (?, ?, ?)",
                (data["device_id"], data["nonce"], now),
            )
            if not inserted.rowcount:
                return False, "REPLAY_ATTACK_DUPLICATE_NONCE"
            latest = conn.execute("SELECT MAX(timestamp) FROM telemetry_logs WHERE device_id = ?",
                                  (data["device_id"],)).fetchone()[0]
            if latest is not None and data["timestamp"] <= latest:
                conn.rollback()
                return False, "OUT_OF_ORDER_TELEMETRY"
            _insert_telemetry(conn, data)
        return True, "VALID_TELEMETRY"
    finally:
        conn.close()


def _insert_telemetry(conn, sanitized_data):
    conn.execute("""
        INSERT INTO telemetry_logs (
            device_id, seq, nonce, timestamp, updated, temp, hum, lat, lng, battery,
            temp_status, hum_status, gps_status, battery_status, sig, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        sanitized_data.get("device_id"),
        sanitized_data.get("seq"),
        sanitized_data.get("nonce"),
        sanitized_data.get("timestamp"),
        sanitized_data.get("updated", time.time()),
        sanitized_data.get("temp"),
        sanitized_data.get("hum"),
        sanitized_data.get("lat"),
        sanitized_data.get("lng"),
        sanitized_data.get("battery"),
        sanitized_data.get("temp_status"),
        sanitized_data.get("hum_status"),
        sanitized_data.get("gps_status"),
        sanitized_data.get("battery_status"),
        sanitized_data.get("sig"),
        json.dumps(sanitized_data)
    ))
def get_latest_telemetry(limit=100):
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT device_id, seq, nonce, timestamp, updated, temp, hum, lat, lng, battery,
               temp_status, hum_status, gps_status, battery_status, sig
        FROM telemetry_logs
        ORDER BY id DESC LIMIT ?
    """, (limit,))
    rows = cursor.fetchall()
    conn.close()

    results = []
    for r in rows:
        results.append({
            "device_id": r[0],
            "seq": r[1],
            "nonce": r[2],
            "timestamp": r[3],
            "updated": r[4],
            "temp": r[5],
            "hum": r[6],
            "lat": r[7],
            "lng": r[8],
            "battery": r[9],
            "temp_status": r[10],
            "hum_status": r[11],
            "gps_status": r[12],
            "battery_status": r[13],
            "sig": r[14]
        })
    return results


def queue_claim(deployment, packet):
    """The first approved record stays bound to this deployment until settled."""
    with closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute("INSERT OR IGNORE INTO pending_claims VALUES (?, ?)", (deployment, json.dumps(packet)))


def get_pending_claim(deployment):
    with closing(sqlite3.connect(DB_PATH)) as conn:
        row = conn.execute("SELECT packet FROM pending_claims WHERE deployment = ?", (deployment,)).fetchone()
    return json.loads(row[0]) if row else None


def clear_pending_claim(deployment):
    with closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute("DELETE FROM pending_claims WHERE deployment = ?", (deployment,))

# Initialize database on import
init_db()
