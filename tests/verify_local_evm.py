"""Verify real local settlement and interrupted-transaction recovery.

Run from the repository root with .venv/Scripts/python.exe -B tests/verify_local_evm.py.
Requires installed contract packages and model artifacts. Refuses an occupied port
8545, starts its own localhost-only Hardhat node, and restores the local manifest.
Only the deliberate interruption boundary is mocked; crypto, ML, SQLite, and all
three oracle transactions use their actual implementations.
With --serial-port COM4, verify actual device settlement for 40 seconds instead
of the generated recovery fixtures; current readings must satisfy the policy.
"""

import argparse
import json
import errno
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"
MANIFEST = CONTRACTS / "deployed_contract.local.json"
RPC_URL = "http://127.0.0.1:8545"
sys.path.insert(0, str(ROOT))


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def require_free_port():
    with socket.socket() as probe:
        probe.settimeout(0.5)
        status = probe.connect_ex(("127.0.0.1", 8545))
        if status == 0:
            raise RuntimeError("Port 8545 is already occupied; no existing server was changed")
        if status in (errno.EACCES, 10013):
            raise PermissionError("Localhost access is blocked in this execution environment; use a normal local terminal")


def stop_owned_node(node):
    if node is not None and node.poll() is None:
        node.terminate()
        try:
            node.wait(timeout=10)
        except subprocess.TimeoutExpired:
            node.kill()
            node.wait(timeout=10)


def verify_physical_policy(web3, contract, details, folder, port):
    """Use actual device evidence; never synthesize a high-risk observation."""
    from ingestion import db
    from ml import oracle_aws
    from firmware.device_preflight import open_monitor, packet_lines
    from firmware.usb_clock import clocked_serial_chunks

    beneficiary = details["client"]
    before = web3.eth.get_balance(beneficiary)
    with patch.object(db, "DB_PATH", str(folder / "physical.db")), \
         patch.object(oracle_aws, "SOURCE_NAME", "serial"):
        db.init_db()
        oracle_aws.temp_history.clear()
        oracle_aws.HISTORY_DEPLOYMENT = None
        with open_monitor(port) as stream:
            oracle_aws.ingest_serial_lines(packet_lines(clocked_serial_chunks(stream, 40)))
        rows = db.get_latest_telemetry()
        check(bool(rows), "No valid physical-device packets arrived within 40 seconds")
        check(oracle_aws.latest_telemetry.get("source") == "serial", "Expected actual USB source")
        check(contract.functions.currentState().call() == 3,
              "Physical readings did not settle the policy; inspect sensors, model, and temperature without fabricating evidence")
        check(contract.functions.voteCount(1).call() == 3, "Expected three oracle votes")
        check(web3.eth.get_balance(beneficiary) - before == int(details["coverage"]),
              "Expected exactly one coverage payout")
        check(db.get_pending_claim(oracle_aws.deployment_key()) is None, "Claim journal must be cleared")
        return {"source": "physical_usb", "accepted_packets": len(rows), "oracle_votes": 3,
                "policy_state": "Settled", "payout_wei": int(details["coverage"]),
                "battery_available": rows[0]["battery"] is not None,
                "gps_available": rows[0]["lat"] is not None and rows[0]["lng"] is not None}


def run(serial_port=None, wallet=False):
    require_free_port()
    node_executable = shutil.which("node")
    cli = CONTRACTS / "node_modules" / "hardhat" / "internal" / "cli" / "cli.js"
    if not node_executable or not cli.is_file():
        raise RuntimeError("Node.js and installed contracts/node_modules are required")
    original_manifest = MANIFEST.read_bytes() if MANIFEST.is_file() else None
    node = None
    try:
        with tempfile.TemporaryDirectory(prefix="deinsure-evm-") as temporary:
            folder = Path(temporary)
            environment = dict(os.environ)
            environment["APPDATA"] = str(ROOT / ".local-appdata")
            environment["LOCALAPPDATA"] = environment["APPDATA"]
            environment["HARDHAT_DISABLE_TELEMETRY_PROMPT"] = "true"
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            with (folder / "hardhat.log").open("w", encoding="utf-8") as logfile:
                node = subprocess.Popen(
                    [node_executable, str(cli), "node", "--hostname", "127.0.0.1", "--port", "8545"],
                    cwd=CONTRACTS, env=environment, stdout=logfile,
                    stderr=subprocess.STDOUT, creationflags=flags,
                )
                try:
                    with patch.dict(os.environ, {"DEINSURE_DB_PATH": str(folder / "telemetry.db")}):
                        # Import after selecting the isolated DB, including the module's init_db().
                        from web3 import Web3
                        from ingestion import db, validator
                        from ml import oracle_aws
                        from tests.signing import PUBLIC_KEY, sign_packet

                        web3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 2}))
                        deadline = time.monotonic() + 30
                        while not web3.is_connected():
                            if node.poll() is not None:
                                raise RuntimeError("Owned Hardhat node exited before becoming ready")
                            if time.monotonic() > deadline:
                                raise RuntimeError("Owned Hardhat node did not become ready within 30 seconds")
                            time.sleep(0.2)
                        check(node.poll() is None, "Owned node must remain running")
                        check(web3.eth.chain_id == 31337, "Expected a local Hardhat chain")

                        for script in (("deploy.js",) if wallet else ("deploy.js", "activate_local.js")):
                            completed = subprocess.run(
                                [node_executable, str(cli), "run", f"scripts/{script}", "--network", "localhost"],
                                cwd=CONTRACTS, env=environment, stdout=logfile,
                                stderr=subprocess.STDOUT, timeout=90, creationflags=flags,
                            )
                            check(completed.returncode == 0, f"Local {script} failed with exit {completed.returncode}")
                        details = json.loads(MANIFEST.read_text(encoding="utf-8"))
                        contract = web3.eth.contract(address=details["address"], abi=details["abi"])
                        if wallet:
                            completed = subprocess.run([node_executable, str(ROOT / "tests" / "verify_wallet_evm.mjs"), str(MANIFEST)],
                                                       cwd=ROOT, env=environment, timeout=120, creationflags=flags,
                                                       capture_output=True, text=True)
                            print(completed.stdout, flush=True)
                            if completed.returncode:
                                print(completed.stderr, file=sys.stderr, flush=True)
                            check(completed.returncode == 0, "Browser-wallet transaction integration failed")
                            return {"wallet_integration": "PASS", "owned_node_cleanup": True}
                        check(contract.functions.currentState().call() == 2, "Policy must start active")
                        if serial_port:
                            return verify_physical_policy(web3, contract, details, folder, serial_port)
                        beneficiary = Web3.to_checksum_address(details["client"])
                        balance_before = web3.eth.get_balance(beneficiary)
                        coverage = int(details["coverage"])
                        public_key = folder / "device_public.pem"
                        public_key.write_bytes(PUBLIC_KEY)

                        with patch.object(db, "DB_PATH", str(folder / "telemetry.db")), \
                             patch.object(validator, "PUBLIC_KEY_PATH", str(public_key)), \
                             patch.object(oracle_aws, "RPC_URL", RPC_URL), \
                             patch.object(oracle_aws, "EXPECTED_DEVICE_ID", "test-device"), \
                             patch.object(oracle_aws, "DEPLOYMENT", MANIFEST):
                            db.init_db()
                            oracle_aws.temp_history.clear()
                            oracle_aws.HISTORY_DEPLOYMENT = None
                            activation_time = contract.functions.transitStartedAt().call()
                            before_activation = sign_packet(ts=activation_time - 1, temp=30, hum=90)
                            try:
                                oracle_aws.submit_votes(before_activation, details)
                            except RuntimeError as error:
                                check("predates" in str(error), "Old evidence must fail the activation guard")
                            else:
                                raise AssertionError("Pre-activation evidence must never submit a vote")
                            check(contract.functions.voteCount(1).call() == 0, "Old evidence must leave no votes")
                            base_time = max(time.time(), activation_time)
                            healthy = sign_packet(seq=1, nonce=101, ts=base_time, temp=5, hum=50)
                            check(oracle_aws.evaluate_packet(healthy)[0], "Healthy signed record must be accepted")
                            check(oracle_aws.latest_decision["status"] == "MONITORING", "Healthy record must not claim")
                            check(contract.functions.voteCount(1).call() == 0, "Healthy record must not submit a vote")

                            invalid = sign_packet(seq=2, nonce=102, ts=base_time + 1, temp=30, hum=90)
                            invalid["sig"] = "00"
                            check(not oracle_aws.evaluate_packet(invalid)[0], "Invalid signature must be rejected")
                            check(len(db.get_latest_telemetry()) == 1, "Rejected signature must not be stored")
                            spike = sign_packet(seq=3, nonce=103, ts=base_time + 5, temp=30, hum=90)
                            digest = Web3.keccak(text=spike["signed_payload"])

                            def interrupt_after_first_vote(packet, deployment=None):
                                check(packet == spike, "Interruption must receive original spike evidence")
                                tx = contract.functions.submitSpoilageVote(1, True, digest).transact(
                                    {"from": Web3.to_checksum_address(details["oracles"][0])}
                                )
                                receipt = web3.eth.wait_for_transaction_receipt(tx, timeout=15)
                                check(receipt.status == 1, "First real oracle vote must succeed")
                                raise ConnectionError("Deliberate interruption after oracle A")

                            with patch.object(oracle_aws, "submit_votes", side_effect=interrupt_after_first_vote):
                                check(oracle_aws.evaluate_packet(spike)[0], "Spike must pass real crypto/storage/model checks")
                            check(oracle_aws.latest_decision["status"] == "SETTLEMENT_PENDING", "Interrupted claim must stay pending")
                            check(contract.functions.voteCount(1).call() == 1, "Only oracle A should have voted")
                            check(contract.functions.currentState().call() == 2, "A single vote cannot settle")
                            check(web3.eth.get_balance(beneficiary) == balance_before, "Partial vote cannot pay the beneficiary")
                            deployment_key = oracle_aws.deployment_key()
                            check(db.get_pending_claim(deployment_key) == spike, "Original evidence must survive in SQLite")

                            submitted_payloads = []
                            original_submit = oracle_aws.submit_votes

                            def observe_recovery(packet, deployment=None):
                                submitted_payloads.append(packet)
                                return original_submit(packet, deployment)

                            newer = sign_packet(seq=4, nonce=104, ts=base_time + 10, temp=31, hum=90)
                            with patch.object(oracle_aws, "submit_votes", side_effect=observe_recovery):
                                check(oracle_aws.evaluate_packet(newer)[0], "Newer telemetry must be accepted")
                            check(submitted_payloads == [spike], "Recovery must reuse original evidence, never the newer packet")
                            check(contract.functions.journeyTelemetryHash(1).call() == digest, "All votes must bind the original hash")
                            check(contract.functions.voteCount(1).call() == 3, "All three real oracles must have voted")
                            check(all(contract.functions.spoilageVotes(1, address).call() for address in details["oracles"]),
                                  "Every oracle attestation must be recorded")
                            check(contract.functions.currentState().call() == 3, "Recovered claim must settle")
                            payout = web3.eth.get_balance(beneficiary) - balance_before
                            check(payout == coverage, "Beneficiary must receive exactly the configured coverage")
                            check(web3.eth.get_balance(details["address"]) == 0, "Coverage escrow must be empty after payout")
                            check(db.get_pending_claim(deployment_key) is None, "Settlement journal must clear after success")
                            block_after_settlement = web3.eth.block_number
                            check(oracle_aws.evaluate_packet(spike) == (False, "REPLAY_ATTACK_DUPLICATE_NONCE"),
                                  "Accepted evidence must not be replayed")
                            oracle_aws.retry_pending_claim()
                            check(web3.eth.block_number == block_after_settlement, "Replay and retry must create no further transactions")
                            events = contract.events.ClaimSettled().get_logs(from_block=0, to_block="latest")
                            check(len(events) == 1 and events[0]["args"]["amount"] == coverage, "Exactly one payout event is required")
                            return {
                                "result": "PASS", "chain_id": 31337, "accepted_records": len(db.get_latest_telemetry()),
                                "healthy_no_payout": True, "invalid_signature_no_storage": True,
                                "pre_activation_evidence_rejected": True,
                                "partial_vote_recovered": True, "original_evidence_preserved": True,
                                "oracle_votes": 3, "payout_wei": payout, "settlement_events": len(events),
                                "journal_cleared": True, "replay_rejected": True,
                            }
                finally:
                    stop_owned_node(node)
    finally:
        stop_owned_node(node)
        if original_manifest is None:
            MANIFEST.unlink(missing_ok=True)
        else:
            MANIFEST.write_bytes(original_manifest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial-port", help="Use 40 seconds of actual ESP32 evidence instead of generated recovery fixtures")
    parser.add_argument("--wallet", action="store_true", help="Verify browser-wallet transaction code against an owned local test chain")
    args = parser.parse_args()
    try:
        if args.serial_port and args.wallet:
            parser.error("Choose either physical telemetry or wallet verification")
        print(json.dumps(run(args.serial_port, args.wallet), indent=2))
    except (AssertionError, RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        print(f"Local EVM verification failed: {error}", file=sys.stderr)
        raise SystemExit(1)
