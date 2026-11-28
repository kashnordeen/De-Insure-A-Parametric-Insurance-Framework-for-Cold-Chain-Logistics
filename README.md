# De-Insure

A cold-chain telemetry and parametric-insurance prototype. An ESP32 signs real measurements; the backend verifies identity, signature, timestamp and nonce, stores accepted evidence atomically in SQLite, evaluates model and thermal rules, and submits three same-evidence oracle votes to a local escrow contract. The dashboard shows live observations, policy state, wallet transactions and mined receipts.

## Run the live local demo

On this machine, dependencies and device provisioning already exist. From the repository root:

```powershell
.\start_deinsure.bat --demo-chain --serial-port COM4
```

Use the actual enumerated USB port and close other serial monitors. This starts a loopback-only Hardhat node, deploys a fresh **Created** policy, starts the telemetry API and dashboard, and opens `http://127.0.0.1:5173/`. The demo uses an isolated local database unless `DEINSURE_DB_PATH` is explicitly supplied. Press Ctrl+C to stop owned services and restore the earlier deployment manifest. An existing node on port 8545 is refused rather than restarted. Changes made to the manifest outside the launcher are preserved.

The firmware can initialize its unset clock from the trusted USB host. USB operation therefore does not require AWS or Wi-Fi time synchronization. The bounded clock command cannot change an already valid device clock; normal signature, timestamp and replay checks remain enabled. The standalone USB preflight remains read-only and does not initialize the clock.

Use `--no-browser` for a terminal-only launch. Omit `--demo-chain` to use an already running local node and its current manifest. Omit `--serial-port` to use explicitly configured AWS IoT delivery.

## Wallet flow

Open the dashboard in a browser with an EIP-1193 wallet extension. The in-app browser may not have a wallet extension. Use a separate local-demo wallet with the public Hardhat test accounts; **never use these accounts or private keys with real funds**. The private local Hardhat log identifies its test accounts. The current on-chain insurer and client appear in the wallet view; connecting another account does not change policy ownership.

1. Connect the configured insurer on **Hardhat Localhost, chain 31337**. Review and fund exactly **0.1 test ETH** coverage.
2. Switch to the configured client and review/pay exactly **0.01 test ETH** premium. The policy enters Transit.
3. Actual signed evidence must be captured after activation. If the device check, model decision and thermal policy all approve the same evidence, three oracle votes settle coverage to the configured client. Ordinary room temperature exceeds this prototype's cold-chain trigger; do not describe this as a real cargo-spoilage experiment.
4. Safe completion is a separate healthy-policy path that returns escrow to the insurer. It is blocked after the first positive on-chain claim vote; the UI also blocks while a backend claim is queued. There is an unavoidable off-chain race before the first vote is mined, so queued status alone is not an on-chain lock.

Every wallet write rechecks the signing account, local chain, creation receipt/block identity, bytecode hash, configured participants, current state and exact wei amount. Signing keys remain in the browser wallet. Transaction intent and hashes are saved in session storage until a terminal receipt is reconciled, including across navigation/reload. Repriced transactions must match the reviewed action; cancellations are not shown as successful payments. Unknown outcomes block automatic resubmission.

The local operator workspace includes a separate **Client portal**. Client sign-in verifies an expiring wallet message against the assigned client of the current verified policy; it does not accept browser-selected roles or collect passwords. Sessions use an HttpOnly, SameSite cookie, expire after 30 minutes, and become invalid if the policy deployment changes. The operator read API remains localhost-only; this is not a hosted multi-user service. Contract roles still enforce transaction permissions. No public-network automatic settlement is enabled.

## Dashboard sections

The top bar gives quick access to alerts, wallet and client login. The sidebar separates Overview, Live tracking, Sensor evidence, Alerts, Policy & wallet, Client portal and System readiness. Overview combines live measurements, sensor trends, a geographic cargo map, shipment details and oracle reasons. Sensor evidence retains the bounded signed history, filtering and CSV export.

The cargo map represents the ESP32 as a truck only when a real current or last-known GPS fix exists. With no fix it shows an unlocated-device state, never a made-up route or ETA. Bundled Natural Earth boundaries work without an API key; optional OpenStreetMap street detail requires an explicit in-app choice before sharing the viewed area with the tile provider. Client sign-in requires the configured client wallet on chain 31337 and a running verified local policy. See [UI repair and verification](docs/dashboard-ui-repair.md).

## Fresh checkout setup

Requirements: Node.js 22/24, npm 12.2.0, Python 3.13, and the provisioned ESP32 for physical tests.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ml\requirements.txt -r firmware\requirements.txt
cd contracts
npm ci --ignore-scripts
cd ..\dashboard
npm ci --ignore-scripts
npm run build
cd ..
```

Both JavaScript projects commit lockfiles and `.npmrc` with dependency lifecycle scripts disabled. Explicit test/build commands still run. Runtime databases, deployment manifests, certificates, private keys, build outputs and recovery backups are excluded from Git.

Firmware in `device/` and `firmware/` uses each folder's ignored `src/secrets.h`; templates document the names. A device needs a valid secp256k1 private key matching `ml/certs/device_public.pem`. Both variants share `shared/usb_clock.h`. Build from the complete repository with `python -m platformio run -d device` or `-d firmware`. Do not upload unknown archive binaries or model/pickle files.

## AWS account migration and secrets

The old account is blocked and is no longer a backend endpoint fallback. Set `AWS_IOT_ENDPOINT`, `DEINSURE_CERT_DIR`, `AWS_IOT_CLIENT_ID` and `AWS_IOT_TOPIC` in the backend process environment. Missing/invalid TLS configuration keeps the local API available and reports configuration required. No AWS IAM key belongs in browser code or a `VITE_` variable.

Use distinct publisher/subscriber certificates and exact-scope policies. The account-specific policy generator only writes local plans; it does not create cloud resources or credentials. See [the migration procedure](docs/aws-account-migration.md). New-account console sign-in, provisioning, and actual MQTT acceptance still require verification. The reflashed device's AWS credentials must be replaced separately when the new account is provisioned.

Previously shared or committed private keys must be rotated before external use. Local firmware images and full-flash backups contain credentials and must remain private.

## API and failure behavior

The API listens only on `127.0.0.1:5001`; hosts and origins are allowlisted. It provides read-only `/health`, `/telemetry`, `/decision`, `/contract`, bounded `/history?limit=180`, and `/events`. It sends no-store/security headers and generic public errors. Missing sensors are `null`, never invented values. Offline readings/risk are cleared. Sensor failures cannot approve a claim. The dashboard serves local assets and applies CSP, frame, referrer and permission headers.

Configuration: `DEINSURE_API_PORT`, `DEINSURE_DEVICE_ID`, `DEINSURE_DB_PATH`, and `EVM_RPC_URL`. The launcher propagates the API address to Vite. The root `.env` is read by Hardhat, not automatically by the Python service.

Approved evidence is journaled before sending oracle transactions. Once queued, interrupted claims retry the original record, including after a backend restart. The journal is bound to the deployment, and the relayer requires the actual current deployment receipt on local chain 31337. Evidence before active transit cannot queue a retroactive claim. A failure before approved evidence is journaled is not covered by that retry guarantee.

## Verification

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s tests
cd contracts
npm test
cd ..\dashboard
npm test
npm run build
cd ..
.\.venv\Scripts\python.exe -B tests\verify_local_evm.py
.\.venv\Scripts\python.exe -B tests\verify_local_evm.py --wallet
# Close the launcher/other monitors before physical verification:
.\.venv\Scripts\python.exe -B tests\verify_local_evm.py --serial-port COM4
```

The verifiers own a temporary localhost node, refuse an occupied port, isolate storage and restore the previous manifest. The default verifier checks generated signed evidence, healthy/no payout, invalid signatures, interrupted original-evidence recovery, exact payout once and replay rejection. `--wallet` executes the actual frontend wallet module through a real EIP-1193 RPC adapter, including cancellation/repricing and negative gates; browser-extension approval remains a separate manual rehearsal. Physical mode captures actual signed device packets and passes only if actual readings satisfy the model and policy.

The saved model/scaler were trained on generated data. Synthetic scores do not establish field accuracy, remaining shelf life, calibration or real cargo spoilage. Battery wiring/calibration and GPS reception require physical confirmation. The detached OLED must be soldered and checked on the actual board.

See [ZIP review and current verification](docs/teammate-zip-review-2026-11-28.md), [Monday demo runbook](docs/live-demo-runbook.md), [physical validation](docs/device-validation.md), and the earlier [stabilization record](docs/stabilization-2026-11-18.md).
