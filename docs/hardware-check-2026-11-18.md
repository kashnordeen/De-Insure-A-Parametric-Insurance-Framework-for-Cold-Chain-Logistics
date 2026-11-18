# Connected ESP32 check — 18 November 2026

## Confirmed hardware and repair

- Windows detected a Silicon Labs CP210x USB-to-UART adapter on COM4 after reconnection, with no driver problem.
- The chip identifies as ESP32-D0WD-V3 revision 3.1 with 4 MB flash.
- The installed program repeatedly triggered the task watchdog because `loopTask` did not reset it in time. No signed packets were captured before repair.
- Two long backup transfers stalled. Eight separate 512 KiB reads completed successfully and were combined into a full 4,194,304-byte recovery image. Its SHA-256 is `75a48cdd8d4f214d85f59cd2f463189270f62cb0c0fcfeb1597bbf81f22befdd`.
- After explicit user approval, the built `device/` repair image was uploaded to the same identified COM4 board at 115200 baud. The uploader verified all four written regions. Application image SHA-256: `71ae955d24ba4f8ce12881b40f6a6bc630d374dc7788d8b5d7321bb2070733f2`.
- The recovery image and upload logs are retained under ignored `.local-appdata/` folders. The recovery image can contain credentials and is not a shareable report artifact.

## Observed runtime results

A 90-second capture after the repair reported nine Wi-Fi-unavailable notices and **no watchdog timeouts or resets**. After the user brought the saved network online, a further 40-second capture produced:

| Check | Observation |
|---|---|
| Valid signed packets | 5 |
| Rejected packets / duplicates | 0 / 0 |
| Device identity and timestamp | Passed the configured validator |
| Last temperature | 25.0 °C; sensor status OK |
| Last humidity | 45.9%; sensor status OK |
| Battery | Unavailable; no fabricated percentage |
| GPS | No valid fix reported |
| Network time | Initially unavailable, then valid signed timestamps arrived |
| MQTT | Five device connection failures; cloud delivery not established |

These observations confirm USB transport, live signature verification, sensor availability, and absence of the prior watchdog failure during the captures. They do not establish calibration, battery accuracy, GPS performance, or long-term reliability.

## AWS delivery blocked by account access

The configured device signing key matches the backend public key. The IoT client certificates match their private keys, are within their local validity windows, and the device and backend currently share a certificate.

The host completed a TLS 1.3 handshake with the configured AWS IoT endpoint. A separate MQTT connection using the backend identity disconnected with `Unspecified error` before a successful connection callback. The device also reports MQTT connection failure. TLS success and local certificate dates do **not** establish that the certificate is active in AWS or that its IoT policy allows the client/topic.

No local AWS CLI/IAM management credentials were found, and the available AWS plugin does not manage IoT certificates or policies. After the AWS console was opened, the user reported that the free account is blocked because its credits are exhausted. Cloud delivery remains unestablished. No AWS permissions, account billing, or certificate status have been changed.

## Verified AWS-independent USB path

The optional `run_all.py --serial-port COM4` mode reads the current repair firmware's signed USB packets through the existing backend acceptance gate. It does not need a new firmware upload or an AWS backend connection. The saved Wi-Fi network is still needed for firmware time synchronization after boot.

- A launcher run on API port 5012 with an isolated SQLite database accepted **11 physical-device records**, all labelled `serial` in stored receipt metadata. All four API endpoints and the dashboard returned HTTP 200.
- The last recorded temperature was **25.0 °C**, humidity **45.1%**, both status OK. Battery remained `BATTERY_UNAVAILABLE` and GPS `GPS_UNAVAILABLE`.
- Actual inference and the thermal rule both voted positive at room temperature. This is a prototype model result, not evidence of actual cargo spoilage.
- A separate 40-second physical EVM run accepted **8 actual device packets** against a newly activated temporary local policy. Three oracle votes settled the policy for exactly **100000000000000000 wei (0.1 test ETH)**. The claim journal cleared; subsequent packets did not produce another payout.
- The verification used the real device key, validator, SQLite, saved model, and local transactions. It did not fabricate or replace sensor readings. The previous manifest was restored and the owned test node stopped. Runtime reports remain private under ignored `.local-appdata/`.

## Remaining physical checks

The user confirmed the battery circuit is connected/on but cannot identify its wiring. The code currently assumes GPIO34 and a 100kΩ/100kΩ voltage divider; that has **not** been verified. No divider, pin, calibration, or percentage assumptions were changed. Clear photos of the ESP32 pin connections, battery/charger modules, and any divider resistors are needed before selecting the correct measurement setup. Do not connect battery voltage directly to an ADC pin based on an unverified assumption.

GPS reception/fix and real battery measurement remain pending. Actual device-to-AWS delivery requires restored account access or a separately chosen hosting path. USB-to-local-policy demonstration is now verified; field calibration, long-term stability, and real cargo performance remain unverified.
