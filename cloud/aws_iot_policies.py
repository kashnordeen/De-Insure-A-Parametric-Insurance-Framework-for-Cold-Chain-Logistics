"""Generate account-scoped AWS IoT policies locally; never create credentials or cloud resources."""
import argparse
import json
import re
from pathlib import Path


def build_policies(account, region, device_client="ESP32_DeInsure_001", oracle_client="DeInsure_Oracle_Listener", topic="deinsure/telemetry"):
    if not re.fullmatch(r"\d{12}", account):
        raise ValueError("Supply the replacement account's 12-digit account ID")
    if not re.fullmatch(r"[a-z]{2}-[a-z]+-\d", region):
        raise ValueError("Supply an AWS commercial region such as ap-south-1")
    if device_client == oracle_client:
        raise ValueError("Publisher and subscriber need different client IDs")
    for name in (device_client, oracle_client):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", name):
            raise ValueError("Client IDs must be explicit identifiers without wildcards")
    if not re.fullmatch(r"[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*", topic) or len(topic) > 256:
        raise ValueError("Use one exact topic, without MQTT or IAM wildcards")
    base = f"arn:aws:iot:{region}:{account}"
    def policy(client, permissions):
        return {"Version": "2012-10-17", "Statement": [
            {"Effect": "Allow", "Action": "iot:Connect", "Resource": f"{base}:client/{client}"},
            *[{"Effect": "Allow", "Action": action, "Resource": f"{base}:{resource}/{topic}"}
              for action, resource in permissions],
        ]}
    return {"device-publisher": policy(device_client, [("iot:Publish", "topic")]),
            "backend-subscriber": policy(oracle_client, [("iot:Subscribe", "topicfilter"), ("iot:Receive", "topic")])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--account", required=True)
    parser.add_argument("--region", default="ap-south-1")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / ".local-appdata/aws-migration/policies")
    args = parser.parse_args()
    policies = build_policies(args.account, args.region)
    args.output.mkdir(parents=True, exist_ok=True)
    if any((args.output / f"{name}.json").exists() for name in policies):
        raise FileExistsError("A plan already exists here; choose a new output directory to preserve it")
    for name, policy in policies.items():
        destination = args.output / f"{name}.json"
        destination.write_text(json.dumps(policy, indent=2), encoding="utf-8")
    print("Generated two restricted local policies. No AWS resource or credential was created.")


if __name__ == "__main__":
    main()
