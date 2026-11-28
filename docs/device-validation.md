# Physical-device validation

Software readiness is verified separately from physical-device behavior. The USB preflight does not publish MQTT packets, write telemetry to SQLite, execute ML, send blockchain transactions, or flash firmware. It validates serial packets with the same signature/schema validator used by ingestion. A valid signature establishes that the connected device matches the configured public key; the presence of a local `secrets.h` alone does not establish that.

## Connection point

Connect the assembled ESP32 using a **USB data cable** with its normal sensors connected. Close other serial monitors so they do not hold the port. The firmware needs a valid clock before emitting signed packets. The 28 November repair supports initialization from the trusted USB backend; Wi-Fi/NTP remains available for standalone operation. The read-only preflight does not set the clock. Leave existing firmware in place for the first diagnostic capture unless a reflash has been explicitly requested.

```powershell
.\.venv\Scripts\python.exe firmware\device_preflight.py
.\.venv\Scripts\python.exe firmware\device_preflight.py --monitor --seconds 20
```

If more than one supported adapter is found, add the actual enumerated port, for example `--port COM8`. No port is hardcoded. Unsupported/ambiguous adapters require an explicit selection. The monitor sets DTR/RTS inactive before opening; some USB drivers can still pulse these lines and restart a board. No reset command or firmware upload is sent.

Exit codes: `0` for a detected candidate (list mode) or at least one valid packet (monitor mode); `1` for missing Python dependencies; `2` for missing/ambiguous ports, invalid local public key, or serial access errors; `3` when capture finishes with no valid signed packets. A successful capture can still report individual rejected packets or unavailable sensors; inspect those counts and statuses.

When no signed packets arrive, `diagnostic_counts` identifies recognized watchdog timeouts, resets, signing failures, and MQTT publish failures. It reports counts rather than arbitrary boot text, credentials, or full serial logs.

## Checks requiring the connected board

1. Verify stable serial output, recent timestamps, expected device identity, signature validity, and distinct packet nonces. The summary omits raw payloads, full signatures, and precise GPS coordinates.
2. Check temperature/humidity against a suitable reference and confirm disconnected sensors report unavailable readings. Do not treat room-temperature samples as a cargo-spoilage experiment.
3. Compare battery indication against measured voltage; verify charging behavior with the actual circuit. Charging remains a voltage-based estimate.
4. Check GPS reception with a clear sky view; lack of a fix indoors is not itself proof of faulty wiring.
5. Verify device-to-AWS delivery and backend acceptance using the device's provisioned credentials. USB signature validation alone does not prove MQTT/TLS delivery. Rotate any previously exposed credentials before external use.
6. Use an isolated local policy for an end-to-end demonstration. The default local EVM verifier proves software recovery with generated test packets; `--serial-port COM4` instead checks actual device evidence. A USB demonstration can run while AWS access is blocked; it does not establish cloud delivery or physical sensor accuracy.

## Local USB operation without AWS

Close the preflight monitor, then run `.\.venv\Scripts\python.exe run_all.py --demo-chain --serial-port COM4` (or `start_deinsure.bat --demo-chain --serial-port COM4`). Select the actual detected port. The backend skips its AWS connection, initializes an unset device clock from the trusted host through a bounded command, validates/stores signed records, executes inference, and exposes the USB source accurately. It can settle an active **local** policy through the same gated path as AWS. The clock handler cannot overwrite an already valid clock. Port disconnection clears live readings and retries automatically. Preflight remains read-only; USB bootstrap is an explicit backend/physical-verifier operation.

For an isolated physical settlement check, close the launcher and run `.\.venv\Scripts\python.exe -B tests\verify_local_evm.py --serial-port COM4`. The verifier refuses an existing node on port 8545, creates and activates a temporary local policy, captures 40 seconds, and checks three votes, one exact payout, and a cleared journal. It stops its own node and restores the previous manifest. If actual readings do not satisfy the model and thermal rule, settlement must not occur and this particular demonstration reports failure; do not fabricate readings to force it.

The 18 November connected-device run verified this USB-to-local-policy path; see `hardware-check-2026-11-18.md`. Battery wiring remains unidentified and GPS had no fix. Identify pin/module/resistor connections before changing battery measurement assumptions.

The 28 November complete erase/reflash, trusted-host clock bootstrap, ignored rollback command, working temperature/humidity, absent OLED, and fresh physical local settlement are documented in `teammate-zip-review-2026-11-28.md`. The detached display still requires physical soldering; its absence does not stop telemetry.

If the device's installed firmware or key does not match, identify the exact board/port and review the built image before a separate upload. This preflight never uploads automatically.
