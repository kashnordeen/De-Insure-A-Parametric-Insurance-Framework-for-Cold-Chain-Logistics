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

import paho.mqtt.client as mqtt
from web3 import Web3

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingestion.db import accept_telemetry_record, queue_claim, get_pending_claim, clear_pending_claim  # noqa: E402
from ingestion.validator import validate_telemetry_packet  # noqa: E402
from ml.inference import predict_spoilage_risk  # noqa: E402

API_PORT = int(os.getenv("DEINSURE_API_PORT", "5001"))
RPC_URL = os.getenv("EVM_RPC_URL", "http://127.0.0.1:8545")
CERT_DIR = ROOT / "ml" / "certs"
DEPLOYMENT = ROOT / "contracts" / "deployed_contract.local.json"
EXPECTED_DEVICE_ID = os.getenv("DEINSURE_DEVICE_ID", "ESP32_DeInsure_001")
SETTLEMENT_LOCK = threading.Lock()
HISTORY_DEPLOYMENT = None
SOURCE_NAME = "aws_iot"
latest_telemetry = {"online": False, "updated": 0, "temp": None, "hum": None,
                    "battery": None, "lat": None, "lng": None}
latest_decision = {"status": "NO_VALIDATED_TELEMETRY", "node_evaluations": []}
temp_history = deque(maxlen=180)  # 15 minutes at one sample every five seconds.
last_error = None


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
        latest_decision = {"status": "SENSOR_UNAVAILABLE", "node_evaluations": []}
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
        latest_decision = {"status": "INFERENCE_UNAVAILABLE", "node_evaluations": []}
        return True, "VALID_TELEMETRY"
    policy_vote = data["temp"] > 15.0
    approved = bool(ml_vote and policy_vote)
    latest_decision = {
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
            contract_status = get_contract_status(details)
            state = contract_status.get("state")
            if state == "Transit" and data["timestamp"] >= contract_status.get("transit_started_at", 0):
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
            state = get_contract_status(details).get("state")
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


def get_contract_status(details=None):
    if RPC_URL not in {"http://127.0.0.1:8545", "http://localhost:8545"}:
        return {"connected": False, "state": "Unknown"}
    if details is None:
        if not DEPLOYMENT.is_file():
            return {"connected": False, "state": "Unknown"}
        _, details = deployment_snapshot()
    if details.get("network") != "localhost":
        return {"connected": False, "state": "Unknown"}
    web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 2}))
    if not web3.is_connected() or web3.eth.chain_id != 31337 or not web3.eth.get_code(details["address"]):
        return {"connected": False, "state": "Unknown"}
    contract = web3.eth.contract(address=details["address"], abi=details["abi"])
    state = int(contract.functions.currentState().call())
    return {
        "connected": True, "address": details["address"],
        "state": ["Created", "Funded", "Transit", "Settled", "Completed"][state],
        "coverage_eth": str(web3.from_wei(contract.functions.coverageAmount().call(), "ether")),
        "premium_eth": str(web3.from_wei(contract.functions.premium().call(), "ether")),
        "oracles": [contract.functions.oracleNodes(index).call() for index in range(3)],
        "transit_started_at": contract.functions.transitStartedAt().call(),
    }


class TelemetryHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            body = {"service": "ready", "last_error": last_error, "telemetry_source": SOURCE_NAME}
        elif self.path == "/telemetry":
            online = latest_telemetry["updated"] > 0 and time.time() - latest_telemetry["updated"] < 120
            body = {**latest_telemetry, "online": online} if online else {
                "online": False, "updated": 0, "temp": None, "hum": None,
                "battery": None, "lat": None, "lng": None,
                "source": SOURCE_NAME,
            }
        elif self.path == "/decision":
            body = decision_snapshot()
        elif self.path == "/contract":
            try:
                body = get_contract_status()
            except Exception:
                body = {"connected": False, "state": "Unknown"}
        else:
            self.send_error(404)
            return
        encoded = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        origin = self.headers.get("Origin")
        if origin in {"http://localhost:5173", "http://127.0.0.1:5173"}:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        try:
            self.wfile.write(encoded)
        except ConnectionError:
            pass  # A navigating client can cancel an in-flight polling request.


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
    global last_error, latest_telemetry
    from serial import SerialException
    from firmware.device_preflight import open_monitor, packet_lines

    while True:
        try:
            with open_monitor(port) as stream:
                print(f"USB telemetry listener ready on {port}", flush=True)

                def chunks():
                    while True:
                        chunk = stream.read(256)
                        if chunk:
                            yield chunk

                ingest_serial_lines(packet_lines(chunks()))
        except (OSError, SerialException):
            last_error = "SERIAL_UNAVAILABLE"
            latest_telemetry = {**latest_telemetry, "updated": 0, "online": False}
            print(f"USB port {port} unavailable; retrying", flush=True)
            time.sleep(2)


def main(argv=None):
    global SOURCE_NAME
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

    certs = [CERT_DIR / name for name in
             ("AmazonRootCA1.pem", "certificate.pem.crt", "private.pem.key")]
    if not all(path.is_file() for path in certs):
        print("AWS IoT certificates missing; API is running without MQTT", flush=True)
        threading.Event().wait()
        return
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="DeInsure_Oracle_Listener")

    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            client.subscribe("deinsure/telemetry")
            print("AWS IoT MQTT connected", flush=True)
        else:
            print(f"AWS IoT MQTT connection failed: {reason_code}", flush=True)

    def on_message(client, userdata, message):
        try:
            accepted, reason = evaluate_packet(json.loads(message.payload))
            print(f"Telemetry {'accepted' if accepted else 'rejected'}: {reason}", flush=True)
        except Exception as exc:
            print(f"Telemetry processing error: {exc}", flush=True)

    client.on_connect = on_connect
    client.on_message = on_message
    client.tls_set(ca_certs=str(certs[0]), certfile=str(certs[1]), keyfile=str(certs[2]))
    endpoint = os.getenv("AWS_IOT_ENDPOINT", "avlxhxuyvpb4m-ats.iot.eu-north-1.amazonaws.com")
    client.reconnect_delay_set(min_delay=1, max_delay=30)
    client.connect_async(endpoint, 8883, keepalive=60)
    client.loop_forever(retry_first_connection=True)


if __name__ == "__main__":
    main()
