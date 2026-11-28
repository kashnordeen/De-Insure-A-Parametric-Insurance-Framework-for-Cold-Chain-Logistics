import io
import json
import unittest
from unittest.mock import patch

from eth_account import Account
from eth_account.messages import encode_defunct
from ml.client_auth import ClientAuth
from ml import oracle_aws


class ClientAuthTests(unittest.TestCase):
    def setUp(self):
        self.account = Account.create()
        self.time = 1800000000
        self.auth = ClientAuth(now=lambda: self.time)
        self.origin = 'http://127.0.0.1:5173'
        self.policy = {'connected': True, 'deployment_verified': True, 'chain_id': 31337,
                       'deployment_id': 'current-deployment', 'client': self.account.address}

    def sign(self, challenge, account=None):
        return '0x' + (account or self.account).sign_message(encode_defunct(text=challenge['message'])).signature.hex().removeprefix('0x')

    def challenge(self):
        return self.auth.challenge(self.account.address, self.origin, self.policy)

    def test_signed_session_expires_and_is_bound_to_origin_and_deployment(self):
        challenge = self.challenge()
        token = self.auth.login(challenge['nonce'], self.sign(challenge), self.origin, self.policy)
        cookie = f'deinsure_client={token}'
        self.assertTrue(self.auth.session(cookie, self.origin, self.policy)['authenticated'])
        self.assertIsNone(self.auth.session(cookie, 'https://attacker.example', self.policy))
        challenge = self.challenge()
        token = self.auth.login(challenge['nonce'], self.sign(challenge), self.origin, self.policy)
        self.assertIsNone(self.auth.session(f'deinsure_client={token}', self.origin, {**self.policy, 'deployment_id': 'replacement'}))
        challenge = self.challenge()
        token = self.auth.login(challenge['nonce'], self.sign(challenge), self.origin, self.policy)
        self.time += 1801
        self.assertIsNone(self.auth.session(f'deinsure_client={token}', self.origin, self.policy))

    def test_wrong_wallet_chain_and_unverified_deployment_cannot_enter(self):
        for policy, address in [(self.policy, Account.create().address), ({**self.policy, 'chain_id': 1}, self.account.address),
                                ({**self.policy, 'deployment_verified': False}, self.account.address)]:
            with self.assertRaises(ValueError): self.auth.challenge(address, self.origin, policy)
        challenge = self.challenge()
        with self.assertRaises(ValueError):
            self.auth.login(challenge['nonce'], self.sign(challenge, Account.create()), self.origin, self.policy)

    def test_challenge_is_one_use_and_expires(self):
        challenge = self.challenge()
        signature = self.sign(challenge)
        self.auth.login(challenge['nonce'], signature, self.origin, self.policy)
        with self.assertRaises(ValueError): self.auth.login(challenge['nonce'], signature, self.origin, self.policy)
        challenge = self.challenge()
        self.time += 121
        with self.assertRaises(ValueError): self.auth.login(challenge['nonce'], self.sign(challenge), self.origin, self.policy)

    def test_throttling_and_logout(self):
        challenge = self.challenge()
        token = self.auth.login(challenge['nonce'], self.sign(challenge), self.origin, self.policy)
        self.auth.logout(f'deinsure_client={token}')
        self.assertIsNone(self.auth.session(f'deinsure_client={token}', self.origin, self.policy))
        for _ in range(4): self.challenge()
        with self.assertRaises(ValueError): self.challenge()
        self.time += 61
        self.challenge()


def http_request(path, payload=None, origin='http://127.0.0.1:5173', cookie='', host='127.0.0.1:5173', ui_origin=None):
    body = json.dumps(payload).encode() if payload is not None else b''
    method = 'POST' if payload is not None else 'GET'
    headers = f'Host: {host}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\n'
    if origin is not None:
        headers += f'Origin: {origin}\r\n'
    if ui_origin is not None:
        headers += f'X-DeInsure-Origin: {ui_origin}\r\n'
    class Connection:
        output = io.BytesIO()
        def makefile(self, mode, *args):
            return io.BytesIO(f'{method} {path} HTTP/1.0\r\n{headers}\r\n'.encode() + body) if 'r' in mode else self.output
        def sendall(self, value): self.output.write(value)
    connection = Connection()
    oracle_aws.TelemetryHandler(connection, ('127.0.0.1', 1234), None)
    head, body = connection.output.getvalue().split(b'\r\n\r\n', 1)
    return head.decode(), json.loads(body)


class ClientAuthHttpTests(unittest.TestCase):
    setUp = ClientAuthTests.setUp
    sign = ClientAuthTests.sign
    def test_http_sets_private_cookie_and_rejects_untrusted_requests(self):
        with patch.object(oracle_aws, 'get_contract_status', return_value=self.policy), patch.object(oracle_aws, 'CLIENT_AUTH', self.auth):
            self.assertIn('403', http_request('/auth/challenge', {'address': self.account.address}, origin='https://attacker.example')[0])
            self.assertIn('403', http_request('/auth/challenge', {'address': self.account.address}, host='attacker.example')[0])
            _, challenge = http_request('/auth/challenge', {'address': self.account.address})
            head, result = http_request('/auth/login', {'nonce': challenge['nonce'], 'signature': self.sign(challenge), 'role': 'admin'})
            self.assertTrue(result['authenticated'])
            self.assertIn('HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=1800', head)
            cookie = next(line.split(': ', 1)[1].split(';')[0] for line in head.splitlines() if line.startswith('Set-Cookie:'))
            _, session = http_request('/auth/session', cookie=cookie)
            self.assertEqual(session['role'], 'client')
            self.assertNotIn(cookie.split('=')[1], json.dumps(session))
            self.assertIn('403', http_request('/auth/session', origin=None, cookie=cookie)[0])
            self.assertTrue(http_request('/auth/session', origin=None, ui_origin=self.origin, cookie=cookie)[1]['authenticated'])
            self.assertIn('401', http_request('/auth/login', {'nonce': challenge['nonce'], 'signature': self.sign(challenge)})[0])
            http_request('/auth/logout', {})
            http_request('/auth/logout', {}, cookie=cookie)
            self.assertFalse(http_request('/auth/session', cookie=cookie)[1]['authenticated'])
