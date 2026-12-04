import base64
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cloud.client_accounts import ClientAccounts, ClientAccessError
from cloud.client_snapshot import client_snapshot
from cloud.web_gateway import Gateway

ORIGIN = 'https://cargo.example.org'
ASSIGNMENT = {'name': 'Client One', 'username': 'client.one', 'shipment_ref': 'CARGO-ONE', 'device_id': 'DEVICE-ONE',
              'starts_at': 1800, 'ends_at': 2500, 'min_temp': 2, 'max_temp': 8}
BINDING = {'deployment_id': 'a' * 64, 'journey_id': 1}


def source():
    return {'available': True, 'reading': {'online': True, 'device_id': 'DEVICE-ONE', 'timestamp': 1900,
             'updated': 1999, 'seq': 42, 'temp': 4.8, 'hum': 64, 'lat': 0, 'lng': 0, 'sig': 'not-for-client'},
            'records': [{'device_id': 'DEVICE-ONE', 'timestamp': 1801, 'lat': 0, 'lng': 0, 'temp': 5},
                        {'device_id': 'DEVICE-TWO', 'timestamp': 1920, 'lat': 22, 'lng': 77},
                        {'device_id': 'DEVICE-ONE', 'timestamp': 1700, 'lat': 25, 'lng': 79},
                        {'device_id': 'DEVICE-ONE', 'timestamp': 2600, 'lat': 26, 'lng': 80}],
            'decision': {'device_id': 'DEVICE-ONE', 'seq': 42, 'status': 'MONITORING', 'node_evaluations': [
                {'node_id': 'ORACLE_A', 'vote': True, 'reason': 'Device validated'},
                {'node_id': 'ORACLE_B', 'vote': False, 'reason': 'Trigger not met'}]},
            'policy': {**BINDING, 'connected': True, 'deployment_verified': True, 'state': 'Transit',
                       'coverage_eth': '0.1', 'native_symbol': 'ETH', 'vote_count': 1, 'private_field': 'not-for-client'}}


class ClientAccountTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.clock = [2000]
        self.path = Path(self.folder.name) / 'clients.sqlite3'
        self.store = ClientAccounts(self.path, now=lambda: self.clock[0])
        self.created = self.store.create(ASSIGNMENT, BINDING)
        self.identifier = self.created['client']['id']

    def login(self, password=None):
        return self.store.login('client.one', password or self.created['password'], ORIGIN)

    def test_password_and_session_tokens_are_hashed_and_accounts_survive_restart(self):
        token = self.login()
        self.assertNotIn(self.created['password'].encode(), self.path.read_bytes())
        self.assertNotIn(token.encode(), self.path.read_bytes())
        restarted = ClientAccounts(self.path, now=lambda: self.clock[0])
        self.assertEqual(restarted.session(token, ORIGIN)['shipment_ref'], 'CARGO-ONE')
        self.assertNotIn('password', json.dumps(restarted.list()))
        self.assertNotIn('salt', json.dumps(restarted.list()))

    def test_bad_credentials_disabled_users_forged_tokens_and_expiry_fail_closed(self):
        with self.assertRaises(ClientAccessError): self.login('wrong-password')
        with self.assertRaises(ClientAccessError): self.store.login("' OR 1=1 --", 'password', ORIGIN)
        token = self.login()
        self.assertIsNone(self.store.session('forged', ORIGIN))
        self.assertIsNone(self.store.session(token, 'https://other.example.org'))
        self.clock[0] += 1801
        self.assertIsNone(self.store.session(token, ORIGIN))
        self.store.update(self.identifier, {'action': 'disable'})
        with self.assertRaises(ClientAccessError): self.login()

    def test_password_reset_reassignment_and_disabling_revoke_old_sessions(self):
        token = self.login()
        reset = self.store.update(self.identifier, {'action': 'reset_password'})
        self.assertIsNone(self.store.session(token, ORIGIN))
        with self.assertRaises(ClientAccessError): self.login()
        token = self.login(reset['password'])
        self.store.update(self.identifier, {**ASSIGNMENT, 'device_id': 'DEVICE-TWO', 'action': 'assign'})
        self.assertIsNone(self.store.session(token, ORIGIN))
        self.assertEqual(self.store.list()[0]['device_id'], 'DEVICE-TWO')
        token = self.login(reset['password'])
        self.store.update(self.identifier, {'action': 'disable'})
        self.store.update(self.identifier, {'action': 'enable'})
        self.assertIsNone(self.store.session(token, ORIGIN))

    def test_invalid_assignments_and_duplicate_usernames_do_not_create_accounts(self):
        for changes in ({'starts_at': 2501}, {'min_temp': 9}, {'device_id': '../private'}, {'ends_at': float('nan')}, {'username': 'x; DROP TABLE clients'}):
            with self.assertRaises(ClientAccessError): self.store.create({**ASSIGNMENT, **changes})
        with self.assertRaises(ClientAccessError): self.store.create(ASSIGNMENT)
        self.assertEqual(len(self.store.list()), 1)


class ClientSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.client = {**ASSIGNMENT, **BINDING}

    def test_only_assigned_device_window_and_allowlisted_fields_are_returned(self):
        result = client_snapshot(self.client, source(), now=2000)
        self.assertEqual(len(result['records']), 1)
        self.assertEqual(result['records'][0]['timestamp'], 1801)
        self.assertTrue(result['reading']['online'])
        self.assertEqual(result['location']['lat'], 0)
        self.assertTrue(result['location']['current'])
        self.assertTrue(result['policy']['available'])
        self.assertEqual(result['oracle']['onchain_votes'], 1)
        self.assertNotIn('not-for-client', json.dumps(result))

    def test_other_device_or_stale_evidence_never_appears_as_live(self):
        for changes in ({'device_id': 'DEVICE-TWO'}, {'online': False}, {'updated': 1700}):
            data = source(); data['reading'].update(changes)
            result = client_snapshot(self.client, data, now=2000)
            self.assertFalse(result['reading']['online'])
            self.assertIsNone(result['reading']['temp'])
            self.assertFalse(result['location']['current'])
            self.assertEqual(result['location']['lat'], 0)
            self.assertEqual(result['oracle']['node_evaluations'], [])
        data = source(); data['available'] = False
        self.assertFalse(client_snapshot(self.client, data, now=2000)['reading']['online'])

    def test_policy_journey_changes_and_unbound_clients_cannot_see_other_policy(self):
        for client in ({**self.client, 'journey_id': 2}, {**self.client, 'deployment_id': None}):
            data = source(); data['decision']['status'] = 'CLAIM_SETTLED'
            result = client_snapshot(client, data, now=2000)
            self.assertFalse(result['policy']['available'])
            self.assertIsNone(result['oracle']['onchain_votes'])
            self.assertNotEqual(result['oracle']['status'], 'CLAIM_SETTLED')

    def test_oracle_evidence_must_match_the_current_packet_and_invalid_gps_is_absent(self):
        data = source(); data['decision']['seq'] = 41
        data['reading']['lat'] = float('nan'); data['records'] = []
        result = client_snapshot(self.client, data, now=2000)
        self.assertEqual(result['oracle']['status'], 'AWAITING_EVIDENCE')
        self.assertFalse(result['location']['available'])


class ClientGatewayTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        (self.root / 'assets').mkdir(); (self.root / 'index.html').write_text('<html>Landing</html>')
        self.store = ClientAccounts(self.root / 'clients.sqlite3')
        self.snapshot = source()
        now = __import__('time').time()
        self.snapshot['reading'].update(timestamp=now, updated=now)
        self.gateway = Gateway(self.root, ORIGIN, 'admin', 'a-strong-administrator-password', clients=self.store, client_source=lambda: self.snapshot)
        self.admin = 'Basic ' + base64.b64encode(b'admin:a-strong-administrator-password').decode()

    def call(self, path, body=None, *, admin=False, cookie=None, **changes):
        payload = json.dumps(body).encode() if body is not None else b''
        env = {'REQUEST_METHOD': 'POST' if body is not None else 'GET', 'PATH_INFO': path, 'QUERY_STRING': '',
               'HTTP_HOST': 'cargo.example.org', 'REMOTE_ADDR': '127.0.0.1', 'wsgi.input': io.BytesIO(payload)}
        if body is not None: env.update(HTTP_ORIGIN=ORIGIN, CONTENT_TYPE='application/json', CONTENT_LENGTH=str(len(payload)))
        if admin: env['HTTP_AUTHORIZATION'] = self.admin
        if cookie: env['HTTP_COOKIE'] = cookie
        env.update(changes)
        result = {}
        def start(status, headers): result.update(status=int(status[:3]), headers=dict(headers))
        result['body'] = json.loads(b''.join(self.gateway(env, start)))
        return result

    def create_and_login(self):
        import time
        now = time.time()
        created = self.call('/api/admin/clients', {**ASSIGNMENT, 'starts_at': now - 60, 'ends_at': now + 3600, 'assign_current_policy': True}, admin=True)
        self.assertEqual(created['status'], 201)
        login = self.call('/api/client/login', {'username': 'client.one', 'password': created['body']['password']})
        self.assertEqual(login['status'], 200)
        return created['body'], login['headers']['Set-Cookie'].split(';', 1)[0]

    def test_admin_provisions_client_and_cookie_can_read_only_scoped_dashboard(self):
        account, cookie = self.create_and_login()
        self.assertTrue(self.call('/api/client/session', cookie=cookie)['body']['authenticated'])
        data = self.call('/api/client/dashboard', cookie=cookie)
        self.assertEqual(data['status'], 200)
        self.assertEqual(data['body']['client']['shipment_ref'], 'CARGO-ONE')
        self.assertEqual(self.call('/api/telemetry', cookie=cookie)['status'], 401)
        self.assertEqual(self.call('/api/admin/clients', cookie=cookie)['status'], 401)
        self.assertEqual(self.call('/api/client/dashboard', admin=True)['status'], 401)
        self.assertEqual(self.call('/api/client/dashboard', cookie=cookie, QUERY_STRING='client_id=other')['status'], 400)
        self.assertEqual(self.call('/api/client_snapshot', admin=True)['status'], 404)
        listing = self.call('/api/admin/clients', admin=True)['body']
        self.assertNotIn(account['password'], json.dumps(listing))
        self.assertNotIn('password_hash', json.dumps(listing))

    def test_client_cookie_flags_logout_reset_and_disable_are_enforced(self):
        account, cookie = self.create_and_login()
        result = self.call('/api/client/login', {'username': 'client.one', 'password': account['password']}, cookie=cookie)
        for flag in ('Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/api/client'): self.assertIn(flag, result['headers']['Set-Cookie'])
        self.assertFalse(self.call('/api/client/session', cookie=cookie)['body']['authenticated'])
        cookie = result['headers']['Set-Cookie'].split(';', 1)[0]
        self.call('/api/admin/clients/' + account['client']['id'], {'action': 'disable'}, admin=True)
        self.assertEqual(self.call('/api/client/dashboard', cookie=cookie)['status'], 401)
        self.assertEqual(self.call('/api/client/logout', {}, cookie=cookie)['status'], 200)

    def test_client_auth_rejects_cross_site_posts_role_forgery_and_anonymous_management(self):
        self.assertEqual(self.call('/api/admin/clients', ASSIGNMENT)['status'], 401)
        self.assertEqual(self.call('/api/client/login', {'username': 'client.one', 'password': 'x', 'role': 'admin'})['status'], 400)
        self.assertEqual(self.call('/api/client/logout', {}, HTTP_ORIGIN='https://evil.example.org')['status'], 403)
        self.assertEqual(self.call('/api/client/logout', {}, HTTP_ORIGIN=None)['status'], 403)
        self.assertEqual(self.call('/api/client/session', HTTP_SEC_FETCH_SITE='cross-site')['status'], 403)

    def test_failed_client_login_requests_are_bounded(self):
        with patch.object(self.store, 'login', side_effect=ClientAccessError('Incorrect credentials.', 401)):
            for _ in range(20): self.assertEqual(self.call('/api/client/login', {'username': 'client.one', 'password': 'x'})['status'], 401)
            self.assertEqual(self.call('/api/client/login', {'username': 'client.one', 'password': 'x'})['status'], 429)


if __name__ == '__main__':
    unittest.main()
