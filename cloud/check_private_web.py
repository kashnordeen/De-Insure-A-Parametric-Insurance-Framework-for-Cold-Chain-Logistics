"""Verify the hosted pilot through HTTPS without printing access credentials."""
import argparse
import base64
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def check(config_path, *, require_settlement=True, landing_only=False):
    config = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
    origin = config["public_origin"]
    if not origin.startswith("https://") or "/" in origin[8:]:
        raise ValueError("An exact HTTPS origin is required")
    authorization = "Basic " + base64.b64encode(f"{config['username']}:{config['password']}".encode()).decode()

    def get(path, *, authenticated=True, headers=None):
        options = {"Authorization": authorization} if authenticated else {}
        options.update(headers or {})
        request = Request(origin + path, headers=options)
        for attempt in range(3):
            try:
                with urlopen(request, timeout=15) as response:
                    return response.status, response.headers, response.read()
            except HTTPError as response:
                return response.code, response.headers, response.read()
            except (URLError, TimeoutError):
                if attempt == 2:
                    raise
                time.sleep(0.5)

    for path in ("/api/telemetry", "/api/contract"):
        assert get(path, authenticated=False)[0] == 401, "Private workspace route must require authentication"
    assert get("/", authenticated=False, headers={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document"})[0] == 200, "Shared links must open the public landing page"
    public_status, _, public_page = get("/", authenticated=False)
    assert public_status == 200 and b"Confidence at every degree" in public_page, "The landing-page release is not deployed"
    status, _, payload = get("/api/admin/session", authenticated=False)
    assert status == 200 and json.loads(payload).get("authenticated") is False, "Administrator session endpoint is missing"
    assert get("/api/telemetry", headers={"Sec-Fetch-Site": "cross-site"})[0] == 403, "Cross-site API access must be blocked"
    status, headers, page = get("/")
    assert status == 200 and b'<div id="root">' in page, "Built dashboard did not load"
    assert "frame-ancestors 'none'" in headers.get("Content-Security-Policy", ""), "Missing security policy"
    assert headers.get("Strict-Transport-Security"), "HTTPS hardening is missing"
    assets = re.findall(r'(?:src|href)="(/[^"#]+)"', page.decode())
    assert any(asset.endswith(".js") for asset in assets), "Built entry module missing"
    for asset in assets:
        asset_status, asset_headers, _ = get(asset, authenticated=False)
        assert asset_status == 200, "Built dashboard asset failed to load"
        if asset.endswith(".js"):
            assert "javascript" in asset_headers.get("Content-Type", ""), "Entry module has an invalid content type"
    assert get("/api/telemetry", headers={"Origin": "https://attacker.example.org"})[0] == 403, "Untrusted origin accepted"
    assert get("/api/eth_sendTransaction")[0] == 404, "Blockchain RPC must never be exposed"
    assert get("/.env")[0] in (400, 404), "Private file path must be rejected"
    assert get("/contracts/deployed_contract.local.json")[0] == 404, "Project source escaped static root"
    if landing_only:
        return {"public_origin": origin, "tls_verified": True, "landing_page_public": True,
                "monitoring_requires_login": True, "admin_session_available": True,
                "built_assets_verified": len(assets), "verification_scope": "landing_and_access_controls",
                "checked_at_unix": time.time()}
    health_status, _, payload = get("/api/health")
    health = json.loads(payload)
    assert health_status == 200 and health["transport_status"] == "CONNECTED", "AWS subscription is not connected"
    status, _, payload = get("/api/telemetry")
    first = json.loads(payload)
    assert status == 200 and first.get("online") and first.get("source") == "aws_iot", "Fresh AWS device telemetry is unavailable"
    time.sleep(6)
    _, _, payload = get("/api/telemetry")
    second = json.loads(payload)
    assert second.get("online") and second["updated"] > first["updated"] and second["seq"] > first["seq"], "Live device sequence did not advance"
    status, _, payload = get("/api/contract")
    policy = json.loads(payload)
    assert status == 200, "Policy status endpoint is unavailable"
    if require_settlement:
        assert policy.get("deployment_verified"), "Policy deployment could not be verified"
    status, _, payload = get("/api/events")
    events = json.loads(payload)
    assert status == 200, "Transaction status endpoint is unavailable"
    if require_settlement:
        assert events.get("available"), "Verified transaction events are unavailable"
    status, _, payload = get("/api/auth/session")
    assert status == 200 and json.loads(payload).get("authenticated") is False, "Wallet sign-in proxy is unavailable"
    return {"public_origin": origin, "tls_verified": True, "private_routes_require_login": True,
            "built_assets_verified": len(assets),
            "source": second["source"], "sequence_before": first["seq"], "sequence_after": second["seq"],
            "device_online": True, "gps_available": second.get("lat") is not None and second.get("lng") is not None,
            "battery_available": second.get("battery") is not None, "ml_advisory": health.get("ml_advisory", {}).get("status"),
            "chain_id": policy.get("chain_id"), "policy_state": policy.get("state"), "oracle_votes": policy.get("vote_count"),
            "event_count": len(events.get("events", [])), "blockchain_rpc_exposed": False,
            "deployment_verified": bool(policy.get("deployment_verified")),
            "verification_scope": "monitoring_and_policy" if require_settlement else "live_monitoring_only",
            "real_money_payout_verified": False, "checked_at_unix": time.time()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--monitoring-only", action="store_true", help="Verify live monitoring; report policy readiness without claiming settlement verification")
    parser.add_argument("--landing-only", action="store_true", help="Verify the public landing release and protected API boundary without requiring a powered device")
    args = parser.parse_args()
    result = check(args.config, require_settlement=not args.monitoring_only, landing_only=args.landing_only)
    args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
