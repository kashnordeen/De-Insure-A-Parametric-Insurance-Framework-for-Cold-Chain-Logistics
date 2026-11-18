import unittest

from oracle.consensus_engine import ConsensusEngine
from tests.signing import PUBLIC_KEY, sign_packet


class TestOracleConsensus(unittest.TestCase):
    def test_optimal_shipment_rejected(self):
        result = ConsensusEngine().evaluate_journey_packet(
            sign_packet(device_id="consensus-normal", nonce=500001, temp=4.5),
            [4.2, 4.8, 5.0], PUBLIC_KEY,
        )
        self.assertFalse(result["consensus_reached"])

    def test_critical_spike_approved(self):
        result = ConsensusEngine().evaluate_journey_packet(
            sign_packet(device_id="consensus-spike", nonce=500002, temp=22.5),
            [16.0, 18.5, 20.2], PUBLIC_KEY,
        )
        self.assertTrue(result["consensus_reached"])
        self.assertEqual(result["spoilage_votes"], 2)

    def test_bad_security_gate_blocks_claim(self):
        packet = sign_packet(device_id="consensus-tampered", nonce=500003, temp=22.5)
        packet["sig"] = "00"
        result = ConsensusEngine().evaluate_journey_packet(packet, [22.5], PUBLIC_KEY)
        self.assertFalse(result["consensus_reached"])
        self.assertEqual(len(result["node_evaluations"]), 1)

    def test_humidity_failure_cannot_authorize_claim(self):
        result = ConsensusEngine().evaluate_journey_packet(
            sign_packet(temp=23, hum=None, hum_status="SENSOR_ERROR"), [23, 24], PUBLIC_KEY,
        )
        self.assertFalse(result["consensus_reached"])


if __name__ == "__main__":
    unittest.main()
