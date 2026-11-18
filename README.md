# De-Insure

De-Insure is a cold-chain telemetry and parametric insurance prototype. An ESP32 sends signed measurements through AWS IoT Core or an explicitly selected USB connection. The Python service validates each record, stores accepted records in SQLite, estimates spoilage risk with a PyTorch model, and exposes telemetry to a React dashboard. Local Hardhat settlement requires a validated device record, a positive ML decision, and a positive thermal-policy decision on the same record.

## Start the dashboard locally

Requirements: Node.js 22/24 with npm and Python 3.13 with the project packages. AWS mode requires the existing IoT certificates and an accessible AWS account; USB mode requires the connected, provisioned device and hardware tooling.

```powershell
cd dashboard
npm install
cd ..
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ml\requirements.txt
.\.venv\Scripts\python.exe run_all.py
```

On Windows, `start_deinsure.bat` runs the same launcher using the local virtual environment. It checks dependencies, waits for both services to answer, and opens `http://127.0.0.1:5173/`. The local API serves `/health`, `/telemetry`, `/decision`, and `/contract` on port 5001. It remains available when AWS IoT is offline, reconnects automatically, and clears stale risk scores. The role selector is a local demo view, not authentication.

To use live USB telemetry without an AWS connection:

```powershell
.\.venv\Scripts\python.exe -m pip install -r firmware\requirements.txt
.\.venv\Scripts\python.exe run_all.py --serial-port COM4
```

Select the detected port for your board and close other serial monitors. USB mode does not connect the backend to AWS; it uses the same signature, timestamp, device-identity, replay, storage, inference, and local settlement gates. The dashboard labels its source as USB. It retries a disconnected port and clears live readings while unavailable. The installed firmware still needs its saved Wi-Fi network to obtain valid network time after boot and may continue its own bounded AWS connection attempts. AWS remains the default backend mode.

The Python service reads process environment variables: `DEINSURE_API_PORT` (default `5001`), `DEINSURE_DEVICE_ID` (default `ESP32_DeInsure_001`), `AWS_IOT_ENDPOINT`, and `EVM_RPC_URL` (default `http://127.0.0.1:8545`). The launcher passes the API address to Vite automatically; when running Vite separately, set `VITE_API_BASE_URL` if the API port differs. The root `.env` is used by Hardhat; it is optional for the local Python launcher.

For a local contract demo, start a Hardhat node in a separate terminal, deploy on the **localhost** network, and fund and activate the policy before submitting signed telemetry:

```powershell
cd contracts
npm ci
npx hardhat node --hostname 127.0.0.1
# In another terminal in contracts/:
npx hardhat run scripts/deploy.js --network localhost
npx hardhat run scripts/activate_local.js --network localhost
```

The local node's accounts are public test accounts. Never use them with real funds. Deployment manifests and telemetry databases are local runtime files ignored by Git; after restarting Hardhat, deploy again. Automatic submission is restricted to local Hardhat. A claim starts only when the policy is active and the signed capture timestamp is at or after activation. Missing/inactive policies do not queue evidence for later retroactive coverage.

For an active policy, approved evidence is journaled before submitting votes. An interrupted claim stays `SETTLEMENT_PENDING` and retries the original record, including after a backend restart. The journal is bound to the deployment manifest; a replacement deployment does not inherit earlier evidence or in-memory temperature history. Three positive votes must attest the same record. Healthy observations do not consume later claim votes, and safe completion is blocked while a claim is being attested.

`deploy_testnet.js` uses the same deployment format as `deploy.js` and does not fund escrow. Public-network deployment requires an explicitly supplied client and three oracle addresses (see `.env.example`); automatic public-network oracle settlement remains a later stage.

## Device setup

The firmware in `device/` and `firmware/` reads each folder's ignored `src/secrets.h`. Local headers were created during this repair; `src/secrets.example.h` shows the required names for a fresh checkout. The backend verifies signatures against `ml/certs/device_public.pem`. Provision each physical device with a valid secp256k1 private key and matching public key. The previous signing key in the source was malformed. Credentials previously committed to Git history must be rotated before using this outside a local prototype.

Telemetry is signed over the exact `signed_payload` JSON string. Packets without a verifiable signature, recent Unix timestamp, matching configured device identity, numeric sequence/nonce, and valid sensor values are rejected before storage or inference. Validation has no side effects; ingestion atomically stores each record and its replay marker. Replayed and older records cannot change live decisions. A sensor failure can be displayed, but it cannot authorize a claim. Missing battery readings are sent as `null` with `BATTERY_UNAVAILABLE`; charging detection remains a voltage-based estimate.

Both firmware folders pin `espressif32@8.0.0`. After provisioning `secrets.h`, build each with `python -m platformio run -d device` and `python -m platformio run -d firmware`. The dashboard renders zero latitude/longitude as valid coordinates and adds a chart/log entry once per new packet.

Install hardware tooling with `.\.venv\Scripts\python.exe -m pip install -r firmware\requirements.txt`. Run `.\.venv\Scripts\python.exe firmware\device_preflight.py` to check the local public key and enumerate USB ports without opening one. After connecting the ESP32, add `--monitor --seconds 20` to verify signed packets without flashing or submitting claims. See `docs/device-validation.md` for the physical validation sequence.

## Verify

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -v
cd contracts
npm test
cd ..\dashboard
npm test
npm run build
cd ..
.\.venv\Scripts\python.exe -B tests\verify_local_evm.py
```

The EVM verification owns a temporary localhost node, refuses an occupied port 8545, isolates its database and generated keys, and restores the existing local deployment manifest. It checks healthy readings, invalid signatures, interrupted vote recovery, one exact payout, and replay rejection. It never uses real funds or AWS.

With the provisioned board connected, `tests\verify_local_evm.py --serial-port COM4` instead captures 40 seconds of actual device packets against a fresh active local policy. Close the launcher and other serial monitors first. This mode passes only if actual observations satisfy both the model and thermal policy; healthy readings must not settle a claim. It isolates storage, restores the manifest, and stops its owned test node. See `docs/hardware-check-2026-11-18.md` for the completed physical run.

The saved ML model and scaler were trained on generated data. Preprocessing is fitted within each validation fold, then the matched deployment pair is retrained on the complete synthetic dataset. Retrain with `.\.venv\Scripts\python.exe ml\train.py`. Cross-validation scores describe that synthetic dataset only; physical-device performance, real cargo spoilage prediction, battery life, and latency targets require separate measurements. The dashboard does not estimate remaining shelf life.

See `docs/stabilization-2026-11-18.md` for the repair verification and remaining development-tool advisories.

Both JavaScript projects pin npm 12.2.0 and block dependency lifecycle scripts with `.npmrc`. Use `npm ci --ignore-scripts` for reproducible installs. Explicit commands such as `npm test` and `npm run build` remain available.
