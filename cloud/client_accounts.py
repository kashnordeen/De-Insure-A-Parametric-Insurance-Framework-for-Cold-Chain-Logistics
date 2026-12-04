"""Persistent administrator-issued client access; no plaintext passwords or tokens."""
from contextlib import contextmanager
import hashlib
import hmac
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time


class ClientAccessError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def password_hash(password, salt):
    return hashlib.scrypt(password.encode('utf-8'), salt=salt, n=32768, r=8, p=3,
                          dklen=32, maxmem=64 * 1024 * 1024)


def text(value, label, maximum=80):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= maximum or any(ord(c) < 32 for c in value):
        raise ClientAccessError(f'Enter a valid {label}.')
    return value.strip()


def assignment(values, now):
    device = text(values.get('device_id'), 'cargo device ID', 96)
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]*', device):
        raise ClientAccessError('Use the registered cargo device ID.')
    start, end = values.get('starts_at', now), values.get('ends_at', now + 7 * 86400)
    low, high = values.get('min_temp', 2), values.get('max_temp', 8)
    if any(type(n) not in {int, float} or not math.isfinite(n) for n in (start, end, low, high)):
        raise ClientAccessError('Enter valid shipment dates and temperature limits.')
    if not 0 <= start < end or end - start > 366 * 86400:
        raise ClientAccessError('The shipment window must end after it starts and span at most one year.')
    if not -50 <= low < high <= 80:
        raise ClientAccessError('Enter a valid target temperature range.')
    return {'name': text(values.get('name'), 'client name'), 'shipment_ref': text(values.get('shipment_ref'), 'shipment reference'),
            'device_id': device, 'starts_at': start, 'ends_at': end, 'min_temp': low, 'max_temp': high}


class ClientAccounts:
    def __init__(self, path, *, now=time.time):
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.now, self.lock = now, threading.RLock()
        self.dummy_salt = secrets.token_bytes(16)
        with self.database() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS clients (
                    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                    shipment_ref TEXT NOT NULL, device_id TEXT NOT NULL,
                    starts_at REAL NOT NULL, ends_at REAL NOT NULL,
                    min_temp REAL NOT NULL, max_temp REAL NOT NULL,
                    deployment_id TEXT, journey_id INTEGER,
                    salt BLOB NOT NULL, password_hash BLOB NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1,
                    created_at REAL NOT NULL, updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS client_sessions (
                    token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id),
                    version INTEGER NOT NULL, origin TEXT NOT NULL, expires REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS client_session_owner ON client_sessions(client_id);
            ''')
        os.chmod(self.path, 0o600)

    @contextmanager
    def database(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def public(row):
        keys = ('id', 'username', 'name', 'shipment_ref', 'device_id', 'starts_at', 'ends_at',
                'min_temp', 'max_temp', 'deployment_id', 'journey_id', 'created_at', 'updated_at')
        return {**{key: row[key] for key in keys}, 'enabled': bool(row['enabled'])}

    def list(self):
        with self.database() as db:
            return [self.public(row) for row in db.execute('SELECT * FROM clients ORDER BY created_at DESC')]

    def create(self, values, binding=None):
        username = text(values.get('username'), 'username', 48).lower()
        if not re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,47}', username):
            raise ClientAccessError('Use 3–48 letters, numbers, dots, hyphens or underscores for the username.')
        details = assignment(values, self.now())
        password, salt = secrets.token_urlsafe(18), secrets.token_bytes(16)
        digest = password_hash(password, salt)
        identifier, now = secrets.token_urlsafe(12), self.now()
        binding = binding or {}
        try:
            with self.lock, self.database() as db:
                if db.execute('SELECT COUNT(*) FROM clients').fetchone()[0] >= 256:
                    raise ClientAccessError('Client capacity has been reached.', 409)
                db.execute('''INSERT INTO clients (id, username, name, shipment_ref, device_id, starts_at, ends_at,
                    min_temp, max_temp, deployment_id, journey_id, salt, password_hash, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                    (identifier, username, details['name'], details['shipment_ref'], details['device_id'], details['starts_at'],
                     details['ends_at'], details['min_temp'], details['max_temp'], binding.get('deployment_id'),
                     binding.get('journey_id'), salt, digest, now, now))
                row = db.execute('SELECT * FROM clients WHERE id=?', (identifier,)).fetchone()
        except sqlite3.IntegrityError:
            raise ClientAccessError('That username is already assigned. Choose another.', 409) from None
        return {'client': self.public(row), 'password': password}

    def update(self, identifier, values, binding=None):
        action = values.get('action')
        if action not in {'enable', 'disable', 'reset_password', 'assign'}:
            raise ClientAccessError('Choose a valid client action.')
        new_password = secrets.token_urlsafe(18) if action == 'reset_password' else None
        salt = secrets.token_bytes(16) if new_password else None
        digest = password_hash(new_password, salt) if new_password else None
        details = assignment(values, self.now()) if action == 'assign' else None
        with self.lock, self.database() as db:
            if not db.execute('SELECT id FROM clients WHERE id=?', (identifier,)).fetchone():
                raise ClientAccessError('Client not found.', 404)
            if details:
                binding = binding or {}
                db.execute('''UPDATE clients SET name=?, shipment_ref=?, device_id=?, starts_at=?, ends_at=?,
                    min_temp=?, max_temp=?, deployment_id=?, journey_id=? WHERE id=?''',
                    (details['name'], details['shipment_ref'], details['device_id'], details['starts_at'], details['ends_at'],
                     details['min_temp'], details['max_temp'], binding.get('deployment_id'), binding.get('journey_id'), identifier))
            elif new_password:
                db.execute('UPDATE clients SET salt=?, password_hash=? WHERE id=?', (salt, digest, identifier))
            else:
                db.execute('UPDATE clients SET enabled=? WHERE id=?', (int(action == 'enable'), identifier))
            db.execute('UPDATE clients SET version=version+1, updated_at=? WHERE id=?', (self.now(), identifier))
            db.execute('DELETE FROM client_sessions WHERE client_id=?', (identifier,))
            row = db.execute('SELECT * FROM clients WHERE id=?', (identifier,)).fetchone()
        return {'client': self.public(row), **({'password': new_password} if new_password else {})}

    def login(self, username, password, origin):
        if (not isinstance(username, str) or not isinstance(password, str) or not 1 <= len(password) <= 128
                or not re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,47}', username.lower())):
            raise ClientAccessError('The username or password is incorrect.', 401)
        with self.database() as db:
            row = db.execute('SELECT * FROM clients WHERE username=?', (username.lower(),)).fetchone()
        try:
            supplied = password_hash(password, row['salt'] if row else self.dummy_salt)
        except UnicodeError:
            raise ClientAccessError('The username or password is incorrect.', 401) from None
        valid = row and hmac.compare_digest(supplied, row['password_hash']) and row['enabled']
        if not valid:
            raise ClientAccessError('The username or password is incorrect.', 401)
        token, now = secrets.token_urlsafe(32), self.now()
        with self.lock, self.database() as db:
            latest = db.execute('SELECT * FROM clients WHERE id=?', (row['id'],)).fetchone()
            if not latest or not latest['enabled'] or latest['version'] != row['version']:
                raise ClientAccessError('The username or password is incorrect.', 401)
            db.execute('DELETE FROM client_sessions WHERE expires<=?', (now,))
            if db.execute('SELECT COUNT(*) FROM client_sessions').fetchone()[0] >= 256:
                raise ClientAccessError('Sign-in is busy. Please try again later.', 503)
            db.execute('INSERT INTO client_sessions VALUES (?, ?, ?, ?, ?)',
                       (hashlib.sha256(token.encode()).hexdigest(), row['id'], row['version'], origin, now + 1800))
        return token

    def session(self, token, origin):
        if not isinstance(token, str) or len(token) > 128:
            return None
        with self.database() as db:
            row = db.execute('''SELECT c.* FROM client_sessions s JOIN clients c ON c.id=s.client_id
                WHERE s.token_hash=? AND s.origin=? AND s.expires>? AND c.enabled=1 AND c.version=s.version''',
                (hashlib.sha256(token.encode()).hexdigest(), origin, self.now())).fetchone()
        return self.public(row) if row else None

    def logout(self, token):
        if isinstance(token, str) and len(token) <= 128:
            with self.lock, self.database() as db:
                db.execute('DELETE FROM client_sessions WHERE token_hash=?', (hashlib.sha256(token.encode()).hexdigest(),))
