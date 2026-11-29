# ESP32 Wi-Fi repair and live AWS check - 29 November 2026

R2.2 is installed on the previously identified COM4 ESP32. The board successfully joined the configured **Admin** network and delivered fresh signed sensor readings through the replacement AWS account to the running dashboard API.

## Repair

The old retry path called WiFi.begin repeatedly while association was still in progress; startup logs reported `sta is connecting, cannot set config`. Both firmware variants now configure Wi-Fi once, enable automatic reconnection and retry saved configuration at bounded intervals. Wi-Fi state changes and cloud authentication are reported separately. The shared OLED recovery code remains in place, with R2.2 visible on screen.

The supplied Wi-Fi credentials are provisioned only in ignored private headers. The replacement AWS endpoint, client certificate and key from the concurrent AWS setup were preserved; certificate/key matching and unchanged device-signing material were checked before upload. Private headers, images and recovery logs must remain outside version control.

## Verification

- Both firmware variants built successfully with Arduino ESP32 3.3.12 / espressif32 8.0.0.
- Firmware SHA-256: `db56d316c85555288fbb8ed80b8376d14574c8d1d67851d62e5d9cc4fe2e84ad`. All 4 programmed regions were hash verified; the reviewed image was unchanged during upload.
- The earlier complete 4 MB recovery backup was checked. A second full-chip erase was unnecessary for this Wi-Fi update.
- One USB upload was interrupted during application transfer. Its log is preserved privately; the subsequent complete upload passed all four verification checks.
- First runtime check: 75 seconds; 13 valid signed packets, 0 rejected, 0 duplicates, 0 repeated-configuration errors. Connected signal: -63 dBm.
- Independent normal restart: 50 seconds, no host clock supplied; 4 fresh signed packets, 0 rejected. Wi-Fi reconnected at -51 dBm and no network-time wait notices occurred.
- Both checks detected and initialized the SH1106 OLED at 0x3C. Only the intentional reset was recorded in each capture; no watchdog timeout was reported.
- After the independent restart, `/health` reported ready, AWS transport CONNECTED, and `/telemetry` reported online with source `aws_iot`. The captured reading was 2.13 seconds old: 23.3 C, 60.4% RH, both sensor statuses OK.
- Relevant device, sensor-failure, USB clock and serial-ingestion tests: **19 passed**. Private headers/recovery files are ignored by Git.

## Remaining physical limits

GPS still has no fix and battery measurement remains unavailable because wiring/calibration is unconfirmed. These fields remain unavailable rather than displaying invented values. This check establishes device Wi-Fi and real AWS telemetry delivery; it does not establish wallet payout, production deployment or long-duration stability. Keep the configured network available on 2.4 GHz with internet access. The serial monitor is closed after verification.
