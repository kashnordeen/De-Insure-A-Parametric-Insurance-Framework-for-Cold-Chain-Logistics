import time
from pathlib import Path
from unittest.mock import patch

from ingestion import db, validator
from ml import oracle_aws
from tests.signing import PUBLIC_KEY, sign_packet, DatabaseTestCase


class LivePipelineTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        key_path = Path(self.folder.name) / "public.pem"
        key_path.write_bytes(PUBLIC_KEY)
        deployment = Path(self.folder.name) / "deployment.json"
        deployment.write_text('{"network":"localhost","deployedAt":"test"}')
        for target, field, value in ((validator, "PUBLIC_KEY_PATH", str(key_path)),
                                     (oracle_aws, "EXPECTED_DEVICE_ID", "test-device"),
                                     (oracle_aws, "DEPLOYMENT", deployment)):
            setting = patch.object(target, field, value)
            setting.start()
            self.addCleanup(setting.stop)
        oracle_aws.temp_history.clear()
        oracle_aws.HISTORY_DEPLOYMENT = None
        oracle_aws.latest_telemetry = {"updated": 0}
        oracle_aws.latest_decision = {"status": "NO_VALIDATED_TELEMETRY"}
        oracle_aws.last_error = None

    def test_invalid_packet_never_reaches_storage_or_settlement(self):
        packet = sign_packet(temp=25)
        packet["sig"] = "00"
        with patch.object(oracle_aws, "submit_votes") as settle:
            self.assertFalse(oracle_aws.evaluate_packet(packet)[0])
            self.assertEqual(db.get_latest_telemetry(), [])
            settle.assert_not_called()

    def test_valid_spike_settles_only_after_both_risk_checks(self):
        with patch.object(oracle_aws, "predict_spoilage_risk", return_value=(0.9, True)), \
             patch.object(oracle_aws, "get_contract_status", return_value={"state": "Transit"}), \
             patch.object(oracle_aws, "submit_votes", return_value=["test-tx"]):
            self.assertTrue(oracle_aws.evaluate_packet(sign_packet(temp=22.5))[0])
        self.assertEqual(len(db.get_latest_telemetry()), 1)
        self.assertEqual(oracle_aws.latest_decision["status"], "CLAIM_SETTLED")

    def test_negative_ml_vote_cannot_settle_a_thermal_spike(self):
        with patch.object(oracle_aws, "predict_spoilage_risk", return_value=(0.2, False)), \
             patch.object(oracle_aws, "submit_votes") as settle:
            oracle_aws.evaluate_packet(sign_packet(temp=22.5))
        self.assertEqual(oracle_aws.latest_decision["status"], "MONITORING")
        settle.assert_not_called()

    def test_different_device_cannot_authorize_this_policy(self):
        self.assertEqual(oracle_aws.evaluate_packet(sign_packet(device_id="other-device")),
                         (False, "UNEXPECTED_DEVICE"))
        self.assertEqual(db.get_latest_telemetry(), [])

    def test_model_failure_invalidates_previous_decision(self):
        oracle_aws.latest_decision = {"status": "CLAIM_APPROVED", "risk_probability": 0.99}
        with patch.object(oracle_aws, "predict_spoilage_risk", side_effect=RuntimeError("model missing")), \
             patch.object(oracle_aws, "submit_votes") as settle:
            self.assertTrue(oracle_aws.evaluate_packet(sign_packet())[0])
        self.assertEqual(oracle_aws.latest_decision["status"], "INFERENCE_UNAVAILABLE")
        self.assertNotIn("risk_probability", oracle_aws.latest_decision)
        settle.assert_not_called()

    def test_stale_telemetry_hides_previous_risk_and_votes(self):
        oracle_aws.latest_telemetry = {"updated": time.time() - 121}
        oracle_aws.latest_decision = {"status": "MONITORING", "risk_probability": 0.8,
                                      "node_evaluations": [{"vote": True}]}
        decision = oracle_aws.decision_snapshot()
        self.assertEqual(decision["status"], "TELEMETRY_OFFLINE")
        self.assertNotIn("risk_probability", decision)
        self.assertEqual(decision["node_evaluations"], [])

    def test_partial_settlement_retries_original_packet_even_after_new_telemetry(self):
        first = sign_packet(nonce=10, temp=22.5, ts=time.time() - 5)
        second = sign_packet(nonce=11, seq=2, temp=23.5)
        with patch.object(oracle_aws, "predict_spoilage_risk", return_value=(0.9, True)), \
             patch.object(oracle_aws, "get_contract_status", return_value={"state": "Transit"}), \
             patch.object(oracle_aws, "submit_votes", side_effect=[RuntimeError("RPC offline"), ["tx"]]) as submit:
            oracle_aws.evaluate_packet(first)
            self.assertEqual(oracle_aws.latest_decision["status"], "SETTLEMENT_PENDING")
            oracle_aws.evaluate_packet(second)
        self.assertEqual([call.args[0] for call in submit.call_args_list], [first, first])
        self.assertEqual(oracle_aws.latest_decision["status"], "CLAIM_SETTLED")
        self.assertIsNone(db.get_pending_claim(oracle_aws.deployment_key()))

    def test_pending_settlement_can_recover_without_new_telemetry(self):
        packet = sign_packet(temp=23)
        db.queue_claim(oracle_aws.deployment_key(), packet)
        with patch.object(oracle_aws, "get_contract_status", return_value={"state": "Transit"}), \
             patch.object(oracle_aws, "submit_votes", return_value=["recovered-tx"]) as submit:
            oracle_aws.retry_pending_claim()
        self.assertEqual(submit.call_args.args[0], packet)
        self.assertEqual(submit.call_count, 1)
        self.assertEqual(oracle_aws.latest_decision["status"], "CLAIM_SETTLED")

    def test_new_deployment_does_not_reuse_previous_claim(self):
        db.queue_claim(oracle_aws.deployment_key(), sign_packet())
        oracle_aws.DEPLOYMENT.write_text('{"deployedAt":"new-policy"}')
        with patch.object(oracle_aws, "submit_votes") as submit:
            oracle_aws.retry_pending_claim()
        submit.assert_not_called()

    def test_pre_transit_spike_is_not_queued_for_retroactive_coverage(self):
        with patch.object(oracle_aws, "predict_spoilage_risk", return_value=(0.9, True)), \
             patch.object(oracle_aws, "get_contract_status", return_value={"state": "Funded"}), \
             patch.object(oracle_aws, "submit_votes") as submit:
            oracle_aws.evaluate_packet(sign_packet(temp=23))
        self.assertIsNone(db.get_pending_claim(oracle_aws.deployment_key()))
        with patch.object(oracle_aws, "get_contract_status", return_value={"state": "Transit"}):
            oracle_aws.retry_pending_claim()
        submit.assert_not_called()

    def test_delayed_pre_transit_evidence_cannot_start_claim(self):
        now = time.time()
        with patch.object(oracle_aws, "predict_spoilage_risk", return_value=(0.9, True)), \
             patch.object(oracle_aws, "get_contract_status", return_value={"state": "Transit", "transit_started_at": now}), \
             patch.object(oracle_aws, "submit_votes") as submit:
            oracle_aws.evaluate_packet(sign_packet(temp=23, ts=now - 5))
        self.assertIsNone(db.get_pending_claim(oracle_aws.deployment_key()))
        submit.assert_not_called()

    def test_retry_uses_one_deployment_snapshot_if_manifest_changes_mid_attempt(self):
        packet = sign_packet(temp=23)
        db.queue_claim(oracle_aws.deployment_key(), packet)

        def status(*args, **kwargs):
            oracle_aws.DEPLOYMENT.write_text('{"deployedAt":"replacement-policy"}')
            return {"state": "Transit"}

        with patch.object(oracle_aws, "get_contract_status", side_effect=status), \
             patch.object(oracle_aws, "submit_votes", return_value=["tx"]) as submit:
            oracle_aws.retry_pending_claim()
        self.assertEqual(submit.call_args.args[1]["deployedAt"], "test")
