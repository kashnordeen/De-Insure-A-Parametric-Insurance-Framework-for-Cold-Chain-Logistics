"""
De-Insure hierarchical oracle decision engine.
The security gate must pass before ML and thermal policy decisions are considered.
"""

import sys
import os
import json
import time

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from oracle.oracle_node import create_oracle_nodes
from ingestion.validator import validate_telemetry_packet

class ConsensusEngine:
    def __init__(self):
        self.nodes = create_oracle_nodes()
        self.votes_log = []

    def evaluate_journey_packet(self, telemetry_packet, temp_history=None, public_key_pem=None):
        """
        Runs a security prerequisite followed by two independent risk checks.
        Returns consensus result: { consensus_reached: bool, yes_votes: int, total_nodes: int, node_votes: list }
        """
        accepted, reason, sanitized = validate_telemetry_packet(telemetry_packet, public_key_pem)
        node_results = [{"node_id": "ORACLE_A", "vote": accepted, "reason": reason}]
        if accepted:
            validated_packet = {"data": sanitized}
            node_results.extend(node.evaluate_telemetry(validated_packet, temp_history)
                                for node in self.nodes[1:])
        yes_count = sum(result["vote"] is True for result in node_results[1:])
        consensus_reached = accepted and yes_count == 2

        consensus_report = {
            "journey_id": 1,
            "timestamp": time.time(),
            "consensus_reached": consensus_reached,
            "spoilage_votes": yes_count,
            "total_oracles": 3,
            "ratio": f"{yes_count}/2 after security gate",
            "node_evaluations": node_results,
            "status": "CLAIM_APPROVED" if consensus_reached else "CLAIM_REJECTED"
        }

        self.votes_log.append(consensus_report)
        return consensus_report

consensus_engine_instance = ConsensusEngine()
