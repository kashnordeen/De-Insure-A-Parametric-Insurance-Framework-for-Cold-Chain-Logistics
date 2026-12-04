"""Signed telemetry ingestion, risk evaluation, and local dashboard API."""

import argparse
import hashlib
import json
import os
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

import paho.mqtt.client as mqtt
from web3 import Web3

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingestion.db import accept_telemetry_record, queue_claim, get_pending_claim, clear_pending_claim, get_latest_telemetry  # noqa: E402
from ingestion.validator import validate_telemetry_packet  # noqa: E402
from ml.inference import predict_spoilage_risk  # noqa: E402
from ml.client_auth import ClientAuth  # noqa: E402

API_PORT = int(os.getenv("DEINSURE_API_PORT", "5001"))
RPC_URL = os.getenv("EVM_RPC_URL", "http://127.0.0.1:8545")
CERT_DIR = ROOT / "ml" / "certs"
DEPLOYMENT = ROOT / "contracts" / "deployed_contract.local.json"
EXPECTED_DEVICE_ID = os.getenv("DEINSURE_DEVICE_ID", "ESP32_DeInsure_001")
SETTLEMENT_LOCK = threading.Lock()
HISTORY_DEPLOYMENT = None
SOURCE_NAME = "aws_iot"
transport_status = "STARTING"
latest_telemetry = {"online": False, "updated": 0, "temp": None, "hum": None,
                    "battery": None, "lat": None, "lng": None}
latest_decision = {"status": "NO_VALIDATED_TELEMETRY", "node_evaluations": []}
temp_history = deque(maxlen=180)  # 15 minutes at one sample every five seconds.
last_error = None
CLIENT_AUTH = ClientAuth()
UI_ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173"}


def evaluate_packet(packet):
    """The only entry point that can update live state or authorize settlement."""
    global latest_telemetry, latest_decision, last_error, HISTORY_DEPLOYMENT
    accepted, reason, data = validate_telemetry_packet(packet)
    if not accepted:
        last_error = reason
        return False, reason
    if data["device_id"] != EXPECTED_DEVICE_ID:
        last_error = "UNEXPECTED_DEVICE"
        return False, last_error
    data["source"] = SOURCE_NAME  # Receipt metadata; never a substitute for signature validation.
    try:
        accepted, reason = accept_telemetry_record(data)
    except Exception as exc:
        last_error = f"STORAGE_UNAVAILABLE: {exc}"
        return False, "STORAGE_UNAVAILABLE"
    if not accepted:
        last_error = reason
        return False, reason
    latest_telemetry = data
    last_error = None
    try:
        current_deployment = deployment_key()
    except (OSError, ValueError):
        current_deployment = None
    if current_deployment != HISTORY_DEPLOYMENT:
        temp_history.clear()
        HISTORY_DEPLOYMENT = current_deployment
    if data["temp"] is None or data["hum"] is None:
        latest_decision = {"status": "SENSOR_UNAVAILABLE", "node_evaluations": [], "device_id": data['device_id'], "seq": data.get('seq')}
        return True, "VALID_TELEMETRY"

    now = data["timestamp"]
    temp_history.append((now, data["temp"]))
    while temp_history and now - temp_history[0][0] > 900:
        temp_history.popleft()
    temperatures = [temp for _, temp in temp_history]
    try:
        probability, ml_vote = predict_spoilage_risk(
            temperatures, data["hum"], duration_minutes=(now - temp_history[0][0]) / 60,
        )
    except Exception as exc:
        last_error = f"INFERENCE_UNAVAILABLE: {exc}"
        latest_decision = {"status": "INFERENCE_UNAVAILABLE", "node_evaluations": [], "device_id": data['device_id'], "seq": data.get('seq')}
        return True, "VALID_TELEMETRY"
    policy_vote = data["temp"] > 15.0
    approved = bool(ml_vote and policy_vote)
    latest_decision = {
        "device_id": data['device_id'], "seq": data.get('seq'),
        "status": "CLAIM_APPROVED" if approved else "MONITORING",
        "risk_probability": probability,
        "node_evaluations": [
            {"node_id": "ORACLE_A", "vote": True, "reason": "Device signature, timestamp, and nonce validated"},
            {"node_id": "ORACLE_B", "vote": bool(ml_vote), "reason": "ML spoilage risk"},
            {"node_id": "ORACLE_C", "vote": policy_vote, "reason": "Temperature exceeds 15 C"},
        ],
    }
    if approved:
        try:
            deployment, details = deployment_snapshot()
            # Only evidence observed during an active policy can start a claim.
            contract_status = get_contract_status(details, deployment)
            state = contract_status.get("state")
            if state == "Transit" and contract_status.get("deployment_verified", True) and data["timestamp"] >= contract_status.get("transit_started_at", 0):
                queue_claim(deployment, packet)
                retry_pending_claim()
            elif state == "Settled":
                latest_decision["status"] = "CLAIM_SETTLED"
            else:
                latest_decision["status"] = "POLICY_UNAVAILABLE"
                latest_decision["settlement_error"] = "An active local policy is required before claim evidence is queued"
        except Exception as exc:
            latest_decision["status"] = "SETTLEMENT_PENDING"
            latest_decision["settlement_error"] = str(exc)
            last_error = str(exc)
    return True, "VALID_TELEMETRY"


def deployment_key():
    return deployment_snapshot()[0]


def deployment_snapshot():
    # Including deployedAt prevents a local-chain restart from reusing old evidence.
    content = DEPLOYMENT.read_bytes()
    return hashlib.sha256(content).hexdigest(), json.loads(content)


def retry_pending_claim():
    """Resume the same evidence after a partial transaction or a service restart."""
    global latest_decision, last_error
    with SETTLEMENT_LOCK:
        try:
            deployment, details = deployment_snapshot()
            packet = get_pending_claim(deployment)
            if packet is None:
                return
            state = get_contract_status(details, deployment).get("state")
            if state == "Completed":
                clear_pending_claim(deployment)
                latest_decision = {**latest_decision, "status": "JOURNEY_COMPLETED"}
                return
            hashes = [] if state == "Settled" else submit_votes(packet, details)
            clear_pending_claim(deployment)
            latest_decision = {**latest_decision, "status": "CLAIM_SETTLED", "transaction_hashes": hashes}
            latest_decision.pop("settlement_error", None)
            last_error = None
        except FileNotFoundError:
            return
        except Exception as exc:
            latest_decision = {**latest_decision, "status": "SETTLEMENT_PENDING", "settlement_error": str(exc)}
            last_error = str(exc)


def settlement_worker():
    while True:
        retry_pending_claim()
        time.sleep(5)


def decision_snapshot():
    body = dict(latest_decision)
    fresh = latest_telemetry["updated"] > 0 and time.time() - latest_telemetry["updated"] < 120
    if not fresh:
        body.pop("risk_probability", None)
        body["node_evaluations"] = []
        if body.get("status") in {"MONITORING", "CLAIM_APPROVED", "SENSOR_UNAVAILABLE"}:
            body["status"] = "TELEMETRY_OFFLINE"
    return body


def submit_votes(packet, details=None):
    """Submit the same signed record hash from A, B, and C on a local EVM."""
    if RPC_URL not in {"http://127.0.0.1:8545", "http://localhost:8545"}:
        raise RuntimeError("Automatic settlement requires the local Hardhat RPC")
    if details is None:
        _, details = deployment_snapshot()
    if details.get("network") != "localhost":
        raise RuntimeError("Automatic settlement is enabled only for local Hardhat")
    web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 3}))
    if not web3.is_connected() or web3.eth.chain_id != 31337:
        raise RuntimeError("EVM node is offline")
    address = Web3.to_checksum_address(details["address"])
    if not web3.eth.get_code(address):
        raise RuntimeError("Deployed contract address has no code on this node")
    contract = web3.eth.contract(address=address, abi=details["abi"])
    if not deployment_verified(web3, details):
        raise RuntimeError("Redeploy the policy on the current local chain before settlement")
    if contract.functions.currentState().call() != 2:
        raise RuntimeError("Insurance policy is not in active transit")
    captured_at = json.loads(packet["signed_payload"])["ts"]
    if captured_at < contract.functions.transitStartedAt().call():
        raise RuntimeError("Claim evidence predates the active policy")
    journey = contract.functions.currentJourneyId().call()
    digest = Web3.keccak(text=packet["signed_payload"])
    hashes = []
    for address in details["oracles"]:
        account = Web3.to_checksum_address(address)
        if account not in web3.eth.accounts:
            raise RuntimeError("Local Hardhat oracle account is unavailable")
        if contract.functions.spoilageVotes(journey, account).call():
            continue
        tx = contract.functions.submitSpoilageVote(journey, True, digest).transact({"from": account})
        receipt = web3.eth.wait_for_transaction_receipt(tx, timeout=15)
        if receipt.status != 1:
            raise RuntimeError("Oracle transaction reverted")
        hashes.append(web3.to_hex(tx))
    if contract.functions.currentState().call() != 3:
        raise RuntimeError("Claim did not settle")
    return hashes


def deployment_verified(web3, details):
    if not details.get("transactionHash") or not details.get("blockHash"):
        return False
    receipt = web3.eth.get_transaction_receipt(details["transactionHash"])
    return (receipt.status == 1 and receipt.contractAddress.lower() == details["address"].lower()
            and web3.to_hex(receipt.blockHash).lower() == details["blockHash"].lower()
            and details.get("chainId") == web3.eth.chain_id == 31337)


def get_contract_status(details=None, deployment=None):
    if RPC_URL not in {"http://127.0.0.1:8545", "http://localhost:8545"}:
        return {"connected": False, "state": "Unknown"}
    if details is None:
        if not DEPLOYMENT.is_file():
            return {"connected": False, "state": "Unknown"}
        deployment, details = deployment_snapshot()
    if details.get("network") != "localhost":
        return {"connected": False, "state": "Unknown"}
    web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 2}))
    if not web3.is_connected() or web3.eth.chain_id != 31337 or not web3.eth.get_code(details["address"]):
        return {"connected": False, "state": "Unknown"}
    contract = web3.eth.contract(address=details["address"], abi=details["abi"])
    verified = deployment_verified(web3, details)
    state = int(contract.functions.currentState().call())
    return {
        "connected": True, "address": details["address"],
        "state": ["Created", "Funded", "Transit", "Settled", "Completed"][state],
        "coverage_eth": str(web3.from_wei(contract.functions.coverageAmount().call(), "ether")),
        "premium_eth": str(web3.from_wei(contract.functions.premium().call(), "ether")),
        "oracles": [contract.functions.oracleNodes(index).call() for index in range(3)],
        "transit_started_at": contract.functions.transitStartedAt().call(),
        "chain_id": web3.eth.chain_id, "deployment_verified": verified,
        "deployment_tx": details.get("transactionHash"), "deployment_block_hash": details.get("blockHash"),
        "deployment_id": hashlib.sha256(json.dumps(details, sort_keys=True).encode()).hexdigest(),
        "insurer": contract.functions.insurer().call(), "client": contract.functions.client().call(),
        "coverage_wei": str(contract.functions.coverageAmount().call()),
        "premium_wei": str(contract.functions.premium().call()),
        "escrow_eth": str(web3.from_wei(web3.eth.get_balance(details["address"]), "ether")),
        "journey_id": contract.functions.currentJourneyId().call(),
        "vote_count": contract.functions.voteCount(contract.functions.currentJourneyId().call()).call(),
        "code_hash": web3.to_hex(Web3.keccak(web3.eth.get_code(details["address"]))),
        "claim_pending": deployment is not None and get_pending_claim(deployment) is not None,
    }


def contract_events():
    _, details = deployment_snapshot()
    web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 2}))
    if RPC_URL not in {"http://127.0.0.1:8545", "http://localhost:8545"} or not deployment_verified(web3, details):
        return {"events": [], "available": False}
    contract = web3.eth.contract(address=details["address"], abi=details["abi"])
    latest = web3.eth.block_number
    result = []
    for name in ("StateChanged", "OracleVoteSubmitted", "ClaimSettled", "SafeCompletion"):
        for event in getattr(contract.events, name)().get_logs(from_block=max(details["blockNumber"], latest - 2000), to_block=latest):
            result.append({"event": name, "tx_hash": web3.to_hex(event.transactionHash),
                           "block": event.blockNumber, "index": event.logIndex,
                           "args": {key: str(value) if type(value) is int else value for key, value in event.args.items()}})
    return {"events": sorted(result, key=lambda item: (item["block"], item["index"]), reverse=True)[:60], "available": True}


def public_error(value):
    code = str(value or "").split(":", 1)[0]
    allowed = {"STORAGE_UNAVAILABLE", "INFERENCE_UNAVAILABLE", "SERIAL_UNAVAILABLE",
               "INVALID_SIGNATURE_OR_PAYLOAD", "STALE_TIMESTAMP", "UNEXPECTED_DEVICE",
               "REPLAY_ATTACK_DUPLICATE_NONCE", "OUT_OF_ORDER_TELEMETRY", "INVALID_SCHEMA_OR_SENSOR_BOUNDS"}
    return code if code in allowed else "SERVICE_UNAVAILABLE" if value else None


class TelemetryHandler(BaseHTTPRequestHandler):
    server_version = "DeInsure"
    sys_version = ""

    def log_message(self, format, *args):
        pass  # Poll URLs and arbitrary request text do not belong in operational logs.

    def respond(self, body, status=200, cookie=None):
        encoded = json.dumps(body, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        origin = self.headers.get("Origin")
        if origin in {"http://localhost:5173", "http://127.0.0.1:5173"}:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        try:
            self.wfile.write(encoded)
        except ConnectionError:
            pass

    def local_request(self):
        try:
            authority = urlsplit("http://" + self.headers.get("Host", ""))
            host = authority.hostname if authority.username is None and authority.password is None else None
            authority.port  # Reject malformed or out-of-range ports.
        except ValueError:
            host = None
        origin = self.headers.get("Origin")
        if host not in {"127.0.0.1", "localhost", "::1"} or origin not in {None, "http://localhost:5173", "http://127.0.0.1:5173"}:
            self.respond({"error": "LOCAL_ACCESS_REQUIRED"}, 403)
            return False
        return True

    def auth_request(self, method):
        if not self.local_request():
            return
        origin = self.headers.get("Origin")
        # A custom header lets same-origin GETs bind sessions without a referrer.
        # Untrusted browser origins cannot pass a CORS preflight for this header.
        if method == "GET" and origin is None:
            origin = self.headers.get("X-DeInsure-Origin")
        if origin not in UI_ORIGINS:
            self.respond({"error": "TRUSTED_ORIGIN_REQUIRED"}, 403)
            return
        try:
            route = urlsplit(self.path)
            policy = get_contract_status()
            if method == "GET" and route.path == "/auth/session":
                session = CLIENT_AUTH.session(self.headers.get("Cookie"), origin, policy)
                self.respond(session or {"authenticated": False}, 200)
            elif method == "POST":
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 2048 or self.headers.get("Content-Type", "").split(";", 1)[0] != "application/json":
                    raise ValueError("Invalid sign-in request.")
                if hasattr(self.connection, 'settimeout'):
                    self.connection.settimeout(4)
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError("Invalid sign-in request.")
                if route.path == "/auth/challenge":
                    self.respond(CLIENT_AUTH.challenge(payload.get("address"), origin, policy))
                elif route.path == "/auth/login":
                    token = CLIENT_AUTH.login(payload.get("nonce"), payload.get("signature"), origin, policy)
                    self.respond({"authenticated": True}, cookie=f"deinsure_client={token}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=1800")
                elif route.path == "/auth/logout":
                    CLIENT_AUTH.logout(self.headers.get("Cookie"))
                    self.respond({"authenticated": False}, cookie="deinsure_client=; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=0")
                else:
                    self.respond({"error": "NOT_FOUND"}, 404)
            else:
                self.respond({"error": "NOT_FOUND"}, 404)
        except (ValueError, TypeError, KeyError, RecursionError):
            self.respond({"error": "SIGN_IN_REJECTED", "message": "Sign-in could not be verified. Use the assigned client wallet, check the local policy, or retry after a minute."}, 401)
        except Exception:
            self.respond({"error": "AUTH_UNAVAILABLE"}, 503)

    def do_POST(self):
        self.auth_request("POST")

    def do_GET(self):
        if self.path.startswith("/auth/"):
            self.auth_request("GET")
            return
        if not self.local_request():
            return
        try:
            route = urlsplit(self.path)
        except ValueError:
            self.respond({"error": "INVALID_ROUTE"}, 400)
            return
        if route.path == "/health":
            body = {"service": "ready", "last_error": public_error(last_error), "telemetry_source": SOURCE_NAME,
                    "transport_status": transport_status}
        elif route.path == "/telemetry":
            online = latest_telemetry["updated"] > 0 and time.time() - latest_telemetry["updated"] < 120
            body = {**latest_telemetry, "online": online} if online else {
                "online": False, "updated": 0, "temp": None, "hum": None,
                "battery": None, "lat": None, "lng": None,
                "source": SOURCE_NAME,
            }
            body.pop("signed_payload", None)
        elif route.path == '/client_snapshot':
            fresh = latest_telemetry['updated'] > 0 and time.time() - latest_telemetry['updated'] < 120
            reading = {**latest_telemetry, 'online': fresh}
            reading.pop('signed_payload', None)
            try:
                records = list(reversed(get_latest_telemetry(180)))
            except Exception:
                records = []
            try:
                policy = get_contract_status()
            except Exception:
                policy = {'connected': False, 'state': 'Unknown'}
            body = {'reading': reading, 'records': records, 'policy': policy, 'decision': decision_snapshot()}
        elif route.path == "/history":
            try:
                limit = int(parse_qs(route.query).get("limit", ["180"])[0])
                if not 1 <= limit <= 180:
                    raise ValueError()
                body = {"records": list(reversed(get_latest_telemetry(limit)))}
            except (ValueError, TypeError):
                self.respond({"error": "INVALID_LIMIT"}, 400)
                return
            except Exception:
                self.respond({"error": "STORAGE_UNAVAILABLE"}, 503)
                return
        elif route.path == "/decision":
            body = decision_snapshot()
            body.pop("settlement_error", None)
        elif route.path in {"/contract", "/events"}:
            try:
                body = get_contract_status() if route.path == "/contract" else contract_events()
            except Exception:
                body = {"connected": False, "state": "Unknown"} if route.path == "/contract" else {"events": [], "available": False}
        else:
            self.respond({"error": "NOT_FOUND"}, 404)
            return
        self.respond(body)


def ingest_serial_lines(lines):
    """Feed USB packets through exactly the same acceptance gate as MQTT."""
    for line in lines:
        if not line.startswith("{"):
            continue
        try:
            packet = json.loads(line)
        except (ValueError, RecursionError):
            continue
        accepted, reason = evaluate_packet(packet)
        print(f"USB telemetry {'accepted' if accepted else 'rejected'}: {reason}", flush=True)


def run_serial_source(port):
    global last_error, latest_telemetry, transport_status
    from serial import SerialException
    from firmware.device_preflight import open_monitor, packet_lines
    from firmware.usb_clock import clocked_serial_chunks

    while True:
        try:
            with open_monitor(port) as stream:
                transport_status = "CONNECTED"
                print(f"USB telemetry listener ready on {port}", flush=True)

                ingest_serial_lines(packet_lines(clocked_serial_chunks(stream)))
        except (OSError, SerialException):
            if transport_status != "DISCONNECTED":
                print(f"USB port {port} unavailable; retrying", flush=True)
            transport_status = "DISCONNECTED"
            last_error = "SERIAL_UNAVAILABLE"
            latest_telemetry = {**latest_telemetry, "updated": 0, "online": False}
            time.sleep(2)


def main(argv=None):
    global SOURCE_NAME, transport_status
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial-port", help="Read signed USB telemetry instead of connecting to AWS IoT")
    args = parser.parse_args(argv)
    SOURCE_NAME = "serial" if args.serial_port else "aws_iot"
    server = ThreadingHTTPServer(("127.0.0.1", API_PORT), TelemetryHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    threading.Thread(target=settlement_worker, daemon=True).start()
    print(f"Telemetry API ready: http://127.0.0.1:{API_PORT}/health", flush=True)

    if args.serial_port:
        run_serial_source(args.serial_port)
        return

    certs = [Path(os.getenv("DEINSURE_CERT_DIR", str(CERT_DIR))) / name for name in
             ("AmazonRootCA1.pem", "certificate.pem.crt", "private.pem.key")]
    endpoint = os.getenv("AWS_IOT_ENDPOINT", "").strip()
    if not endpoint or not all(path.is_file() for path in certs):
        transport_status = "CONFIGURATION_REQUIRED"
        print("AWS IoT endpoint/certificates missing; API is running without MQTT", flush=True)
        threading.Event().wait()
        return
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=os.getenv("AWS_IOT_CLIENT_ID", "DeInsure_Oracle_Listener"))

    def on_connect(client, userdata, flags, reason_code, properties):
        global transport_status
        if reason_code == 0:
            transport_status = "CONNECTED"
            client.subscribe(os.getenv("AWS_IOT_TOPIC", "deinsure/telemetry"))
            print("AWS IoT MQTT connected", flush=True)
        else:
            transport_status = "DISCONNECTED"
            print(f"AWS IoT MQTT connection failed: {reason_code}", flush=True)

    def on_message(client, userdata, message):
        if len(message.payload) > 8192:
            return
        try:
            accepted, reason = evaluate_packet(json.loads(message.payload))
            print(f"Telemetry {'accepted' if accepted else 'rejected'}: {reason}", flush=True)
        except Exception as exc:
            print(f"Telemetry processing error: {exc}", flush=True)

    client.on_connect = on_connect
    def on_disconnect(client, userdata, flags, reason_code, properties):
        global transport_status
        transport_status = "DISCONNECTED"
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    try:
        client.tls_set(ca_certs=str(certs[0]), certfile=str(certs[1]), keyfile=str(certs[2]))
    except (OSError, ValueError):
        transport_status = "CONFIGURATION_REQUIRED"
        print("AWS TLS configuration is invalid; API remains available", flush=True)
        threading.Event().wait()
        return
    client.reconnect_delay_set(min_delay=1, max_delay=30)
    client.connect_async(endpoint, 8883, keepalive=60)
    client.loop_forever(retry_first_connection=True)


if __name__ == "__main__":
    main()
