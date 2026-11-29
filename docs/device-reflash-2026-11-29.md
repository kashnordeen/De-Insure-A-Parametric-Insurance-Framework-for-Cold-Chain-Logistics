# ESP32 full erase, R2.1 upload and OLED verification — 29 November 2026

## Flash result

- Result: **PASS**. Same previously identified ESP32 target on COM4.
- Fresh complete recovery backup: 4,194,304 bytes, SHA-256 `1c143c3301c0c9ca1537284253ef245550030468897d14b58426adf9da64d476`. Recovery images contain credentials and remain in the private ignored recovery folder; do not share them.
- Previous application/settings data was present: `{'previous_flash_nonblank': True, 'nvs_region_nonblank': True, 'app_region_nonblank': True}`.
- Full flash-chip erase completed. Blank readbacks verified the partition-table/NVS area, application start and end of flash before upload. All four programmed regions were verified against the reviewed files.
- Firmware: **R2.1**, SHA-256 `a6bc22651ff8d76e01db780f3972cfc7502d87873d3999039201290e366a2331`. Both firmware variants build with espressif32 8.0.0 / Arduino ESP32 3.3.12. The image was unchanged during programming.
- This cleared the ESP32 flash, not the project's host-side telemetry archives. Configured Wi-Fi/signing credentials are deliberately provisioned again by the reviewed firmware; replacement AWS provisioning remains a separate task.

## OLED repair

The previous startup log reported no display on its I2C bus even though the user saw a retained frame. The prior firmware tried display initialization only once. R2.1 allows display startup time, probes 0x3C/0x3D, uses a consistent 100 kHz I2C speed, retries initial detection and retries recovery every five seconds. Successful initialization clears the old display buffer before drawing. The boot screen and telemetry screen include the visible R2.1 identifier. SDA/SCL remain GPIO21/GPIO22; no unknown wiring or voltage assumptions were changed.

Detected and initialized during the post-flash capture: **yes**.

```
De-Insure firmware R2.1 / 2026-11-29
[OLED] Display initialized successfully: SH1106 at 0x3C; firmware R2.1
[OLED] Connection lost; telemetry continues while display recovery retries.
[OLED] Display initialized successfully: SH1106 at 0x3C; firmware R2.1
```

The user separately confirmed: **R2.1 is visible and readings update on the physical OLED**. This is visual confirmation in addition to the software detection check.

## Runtime verification

- Capture: 90 seconds, with one intentional reset at the start.
- Valid signed packets: 14; rejected packets: 0; duplicates: 0.
- Watchdog notices: 0; brownout notices: 0; panic notices: 0.
- Last temperature: 23.3 °C (OK); humidity: 56.6% (OK).
- Battery: None (BATTERY_UNAVAILABLE); GPS fix: False.
- OLED connection-loss events: 1. The display recovery path reinitialized the panel; this transient should still be included in the physical connection check before the demo.
- MQTT connection failures: 12. USB telemetry verification does not establish successful AWS delivery.
- Existing device, sensor-failure, USB clock and serial-ingestion tests: **19 passed**.

## Connection errors encountered

Initial flash-tool sessions had intermittent bootloader synchronization and long-read failures. No erase occurred during those unsuccessful backup attempts. A continuous official esptool Python session with smaller, digest-verified backup reads completed the recovery image. The temporary SDK/runtime and logs are ignored project-local artifacts, not application dependencies. Serial, signature and sensor checks remained enabled.

One erase attempt lost its acknowledgement. A readback showed the application start was blank; a subsequent complete erase returned explicit success before the final blank checks and upload. The final result above is the verified successful attempt, not the earlier timeout.

The initial 90-second diagnostic validated records only after capture and therefore falsely marked its oldest records stale. The monitor was corrected to validate on arrival, and the runtime figures in this report come from the corrected run. The discarded diagnostic is labeled in the private recovery folder.
