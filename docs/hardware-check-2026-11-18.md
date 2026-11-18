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

## AWS investigation remains open

The configured device signing key matches the backend public key. The IoT client certificates match their private keys, are within their local validity windows, and the device and backend currently share a certificate.

The host completed a TLS 1.3 handshake with the configured AWS IoT endpoint. A separate MQTT connection using the backend identity disconnected with `Unspecified error` before a successful connection callback. The device also reports MQTT connection failure. TLS success and local certificate dates do **not** establish that the certificate is active in AWS or that its IoT policy allows the client/topic.

No local AWS CLI/IAM management credentials were found, and the available AWS plugin does not manage IoT certificates or policies. The AWS IoT console was opened for user sign-in so certificate status, policy, and service-side failure information can be inspected. No AWS permissions or certificate status have been changed.

Physical battery/voltage-divider configuration and GPS reception still need separate confirmation. MQTT delivery, backend acceptance of actual AWS-delivered packets, and a physical end-to-end local-policy demonstration remain pending.
