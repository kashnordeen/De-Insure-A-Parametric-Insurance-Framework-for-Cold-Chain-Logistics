"""Bounded, process-local client sessions for the localhost demonstration portal."""

import re
import secrets
import threading
import time
from http.cookies import SimpleCookie

from eth_account import Account
from eth_account.messages import encode_defunct


class ClientAuth:
    def __init__(self, now=time.time):
        self.now = now
        self.challenges = {}
        self.sessions = {}
        self.attempts = {}
        self.lock = threading.Lock()

    @staticmethod
    def eligible(policy, address):
        return (isinstance(address, str) and re.fullmatch(r"0x[0-9a-fA-F]{40}", address)
                and policy.get("connected") and policy.get("deployment_verified")
                and policy.get("chain_id") == 31337
                and address.lower() == str(policy.get("client", "")).lower())

    def prune(self):
        now = self.now()
        for bucket in (self.challenges, self.sessions):
            for key in list(bucket):
                if bucket[key]["expires"] <= now:
                    del bucket[key]
        self.attempts = {key: value for key, value in self.attempts.items() if value[0] > now - 60}

    def challenge(self, address, origin, policy):
        if not self.eligible(policy, address):
            raise ValueError("Use the client wallet assigned to the verified local policy.")
        with self.lock:
            self.prune()
            key = address.lower()
            started, count = self.attempts.get(key, (self.now(), 0))
            if count >= 5 or len(self.challenges) >= 128:
                raise ValueError("Too many sign-in attempts. Please wait a minute.")
            self.attempts[key] = (started, count + 1)
            nonce = secrets.token_urlsafe(24)
            expires = int(self.now()) + 120
            message = (f"De-Insure client sign-in\nOrigin: {origin}\nAccount: {address}\n"
                       f"Chain ID: 31337\nDeployment: {policy['deployment_id']}\n"
                       f"Nonce: {nonce}\nExpires: {expires}\n"
                       "Sign in to view your local cargo policy. This does not authorize a payment.")
            self.challenges[nonce] = {"message": message, "address": key, "origin": origin,
                                      "deployment": policy["deployment_id"], "expires": expires}
            return {"nonce": nonce, "message": message, "expires": expires}

    def login(self, nonce, signature, origin, policy):
        with self.lock:
            self.prune()
            record = self.challenges.pop(nonce, None) if isinstance(nonce, str) else None
            if (not record or record["origin"] != origin or record["deployment"] != policy.get("deployment_id")
                    or not self.eligible(policy, record["address"])):
                raise ValueError("Sign-in request expired or the policy changed. Please try again.")
            try:
                if not isinstance(signature, str) or not re.fullmatch(r"0x[0-9a-fA-F]{130}", signature):
                    raise ValueError()
                recovered = Account.recover_message(encode_defunct(text=record["message"]), signature=signature)
                if recovered.lower() != record["address"]:
                    raise ValueError()
            except Exception:
                raise ValueError("The wallet signature could not be verified.") from None
            if len(self.sessions) >= 128:
                raise ValueError("Client sessions are busy. Please try again later.")
            token = secrets.token_urlsafe(32)
            self.sessions[token] = {"address": recovered, "origin": origin,
                                    "deployment": record["deployment"], "expires": int(self.now()) + 1800}
            return token

    @staticmethod
    def cookie_token(header):
        try:
            cookie = SimpleCookie()
            cookie.load(header or "")
            return cookie["deinsure_client"].value if "deinsure_client" in cookie else None
        except Exception:
            return None

    def session(self, header, origin, policy):
        with self.lock:
            self.prune()
            token = self.cookie_token(header)
            session = self.sessions.get(token)
            if (not session or session["origin"] != origin or session["deployment"] != policy.get("deployment_id")
                    or not self.eligible(policy, session["address"])):
                if token:
                    self.sessions.pop(token, None)
                return None
            return {"authenticated": True, "address": session["address"], "expires": session["expires"],
                    "deployment_id": session["deployment"], "role": "client"}

    def logout(self, header):
        with self.lock:
            self.sessions.pop(self.cookie_token(header), None)
