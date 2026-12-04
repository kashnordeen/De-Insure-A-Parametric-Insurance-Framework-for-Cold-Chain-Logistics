"""Reduce private telemetry to the authenticated client's assigned device/window/policy."""
import math
import time


def number(value, low=-float('inf'), high=float('inf')):
    return value if type(value) in {float, int} and math.isfinite(value) and low <= value <= high else None


def policy_binding(policy):
    if (policy.get('connected') and policy.get('deployment_verified')
            and isinstance(policy.get('deployment_id'), str) and len(policy['deployment_id']) == 64
            and type(policy.get('journey_id')) is int):
        return {'deployment_id': policy['deployment_id'], 'journey_id': policy['journey_id']}
    return None


def client_snapshot(client, source, now=None):
    now = time.time() if now is None else now
    def assigned(row):
        stamp = number(row.get('timestamp'), 0)
        return row.get('device_id') == client['device_id'] and stamp is not None and client['starts_at'] <= stamp <= client['ends_at']
    def observation(row):
        lat, lng = number(row.get('lat'), -90, 90), number(row.get('lng'), -180, 180)
        return {'device_id': client['device_id'], 'timestamp': number(row.get('timestamp'), 0),
                'updated': number(row.get('updated'), 0), 'seq': number(row.get('seq'), 0, 2**53-1),
                'temp': number(row.get('temp'), -50, 80), 'hum': number(row.get('hum'), 0, 100),
                'lat': lat if lng is not None else None, 'lng': lng if lat is not None else None}
    records = [observation(row) for row in source.get('records', []) if isinstance(row, dict) and assigned(row)][-180:]
    raw = source.get('reading') or {}
    received = number(raw.get('updated'), 0)
    online = source.get('available') is True and assigned(raw) and raw.get('online') is True and received is not None and 0 <= now - received <= 120
    reading = {**observation(raw), 'online': True} if online else {
        'device_id': client['device_id'], 'online': False, 'temp': None, 'hum': None, 'lat': None, 'lng': None, 'updated': 0}
    decision = source.get('decision') or {}
    matches_decision = (online and decision.get('device_id') == client['device_id']
                        and type(raw.get('seq')) is int and decision.get('seq') == raw['seq'])
    evaluations = []
    if matches_decision:
        for node in decision.get('node_evaluations', [])[:3]:
            if node.get('node_id') in {'ORACLE_A', 'ORACLE_B', 'ORACLE_C'} and type(node.get('vote')) is bool:
                evaluations.append({'node_id': node['node_id'], 'vote': node['vote'], 'reason': str(node.get('reason', ''))[:220]})
    policy = source.get('policy') or {}
    bound = bool(client.get('deployment_id'))
    matches_policy = (bound and policy_binding(policy) is not None
                      and client['deployment_id'] == policy['deployment_id'] and client['journey_id'] == policy['journey_id'])
    visible_policy = {'available': False, 'reason': 'No policy has been assigned yet.' if not bound else 'The assigned policy is not currently available.'}
    if matches_policy:
        visible_policy = {'available': True, **{key: policy.get(key) for key in
            ('state', 'coverage_eth', 'premium_eth', 'native_symbol', 'network_name', 'address', 'journey_id', 'vote_count', 'claim_pending')}}
    last_fix = next((row for row in reversed(records) if row['lat'] is not None and row['lng'] is not None), None)
    location = {'available': False}
    if reading['online'] and reading['lat'] is not None:
        location = {'available': True, 'current': True, 'lat': reading['lat'], 'lng': reading['lng'], 'captured_at': reading['timestamp']}
    elif last_fix:
        location = {'available': True, 'current': False, 'lat': last_fix['lat'], 'lng': last_fix['lng'], 'captured_at': last_fix['timestamp']}
    condition = 'Awaiting fresh readings'
    if online and reading['temp'] is not None:
        condition = 'Within target range' if client['min_temp'] <= reading['temp'] <= client['max_temp'] else 'Temperature needs attention'
    allowed_status = {'MONITORING', 'CLAIM_APPROVED', 'CLAIM_SETTLED', 'POLICY_UNAVAILABLE', 'SETTLEMENT_PENDING', 'SENSOR_UNAVAILABLE', 'INFERENCE_UNAVAILABLE', 'ORACLE_SIGNATURES_REQUIRED', 'JOURNEY_COMPLETED'}
    oracle_status = decision.get('status') if matches_decision and decision.get('status') in allowed_status else 'AWAITING_EVIDENCE'
    if not matches_policy and oracle_status in {'CLAIM_SETTLED', 'SETTLEMENT_PENDING', 'ORACLE_SIGNATURES_REQUIRED', 'JOURNEY_COMPLETED'}:
        oracle_status = 'MONITORING'
    return {'client': {key: client[key] for key in ('name', 'username', 'shipment_ref', 'device_id', 'starts_at', 'ends_at', 'min_temp', 'max_temp')},
            'service_available': source.get('available') is True, 'reading': reading, 'records': records,
            'location': location, 'cargo_status': condition, 'policy': visible_policy,
            'oracle': {'status': oracle_status,
                       'node_evaluations': evaluations, 'onchain_votes': policy.get('vote_count') if matches_policy else None,
                       'claim_mode': decision.get('claim_mode') if matches_decision else None},
            'generated_at': now}
