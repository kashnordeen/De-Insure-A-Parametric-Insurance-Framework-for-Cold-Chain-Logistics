# Physical-device validation

Software readiness is verified separately from physical-device behavior. The USB preflight does not publish MQTT packets, write telemetry to SQLite, execute ML, send blockchain transactions, or flash firmware. It validates serial packets with the same signature/schema validator used by ingestion. A valid signature establishes that the connected device matches the configured public key; the presence of a local `secrets.h` alone does not establish that.

## Connection point

Connect the assembled ESP32 using a **USB data cable** with its normal sensors connected. Close other serial monitors so they do not hold the port. The board needs its configured Wi-Fi and time synchronization before the current firmware emits signed packets. Leave the existing firmware in place for the first capture.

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
6. After those checks, use an isolated local policy for an end-to-end demonstration. The existing local EVM verifier proves software recovery with generated test packets; it does not establish physical sensor performance.

If the device's installed firmware or key does not match, identify the exact board/port and review the built image before a separate upload. This preflight never uploads automatically.
