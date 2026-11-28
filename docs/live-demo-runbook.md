# Monday live demonstration — 30 November 2026

## Before the demo

- Solder and reconnect the OLED with USB/battery power disconnected. Check the actual module's labels and existing wiring before powering up; do not infer its supply voltage from a generic diagram. A Sunday 20:00 India-time reminder is configured.
- Keep the provisioned ESP32 on a stable USB data connection. The tested adapter is COM4. Close serial monitors; only one reader should own the port.
- Use a browser with your wallet extension and separate public Hardhat test accounts. Match the displayed insurer/client addresses. Do not import or expose a real funded wallet or paste private keys into the dashboard.
- Complete the new AWS account procedure if presenting cloud delivery. The USB route already works and does not depend on AWS or Wi-Fi time synchronization with the repaired firmware.

## One-command local start

```powershell
cd D:\Projects\De-Insure\De-Insure\De-Insure
.\start_deinsure.bat --demo-chain --serial-port COM4
```

The launcher owns a fresh local node and a Created policy, preserves existing runtime files, and opens the dashboard. If 8545 is occupied, it refuses to stop another node. Use `--no-browser` to choose a browser manually. An explicitly supplied `DEINSURE_DB_PATH` overrides the isolated demo database.

1. Open **Overview**. Confirm the device is live and real temperature/humidity appear. Use **Live tracking** for the geographic cargo map and **Sensor evidence** for filtering/exporting signed history. The truck appears only at a current or last-known GPS fix; no fix is shown explicitly. Optional street detail asks before sending the viewed area to OpenStreetMap.
2. Open **Policy & wallet**. Confirm chain 31337 and receipt-verified deployment. Connect the configured insurer, review the full contract/signer and fund 0.1 test ETH. Rejecting a wallet request must not be shown as a successful transaction.
3. Switch to the configured client, review and pay the exact 0.01 test ETH premium. Wait for a mined receipt and Transit state.
4. Show actual post-activation observations and the three specialized checks. This prototype's thermal trigger is above 15 °C; ordinary room temperature is therefore a breach demonstration. If actual model and policy checks both approve, show three on-chain votes and the exact 0.1 test ETH payout to the configured client. Do not alter or fabricate readings to force a result.
5. Show **Transaction receipts** and the terminal policy state. Safe completion is a separate healthy-policy demonstration; it returns escrow to the insurer and cannot withdraw coverage after claim attestation begins.
6. Open **System readiness**. Distinguish automatic connection checks from the manual OLED checkbox. That checkbox is your confirmation, not an electrical test.

For the restored **Client portal**, connect the displayed policy client on chain 31337 and approve the sign-in message. This verifies a server-issued, one-use challenge; it sends no payment. The session expires after 30 minutes or becomes invalid when the deployment changes. The client summary links back to tracking and policy management. This localhost client session is separate from production multi-user authentication.

The receipt watcher is pinned to the local chain. A cancelled or changed replacement is not labelled a successful payment; an identical repriced transaction can be confirmed. Unknown outcomes retain their intent/hash, survive navigation/reload, and block repeated submission until checked. Never resend merely because a spinner or wallet popup disappeared.

## Recovery

- **No wallet:** open `http://127.0.0.1:5173/` in the browser containing the extension. The in-app browser may have none.
- **Wrong signer/network:** switch to the policy's displayed participant and local chain. Connecting an arbitrary wallet does not grant insurer/client rights.
- **Device offline:** check the actual detected COM port, data cable, board power and other serial monitors. Run the read-only preflight to enumerate adapters. The USB backend bootstraps an unset clock; the read-only preflight intentionally does not.
- **Missing OLED:** telemetry continues; a software reflash cannot reconnect the display. Power off before soldering.
- **AWS unavailable:** use the verified USB path and describe cloud delivery as pending. Never label USB packets as AWS-delivered.
- **Fresh local node:** always redeploy. Creation receipt/block identity must match; reusing a deterministic address or old manifest is insufficient.
- **Finish:** Ctrl+C stops owned services and restores the previous manifest if still owned. It preserves an externally changed manifest. Start a fresh demo for a new policy; never reuse a settled journey as if it were active.

## Evidence and limits

The 28 November reflash verified six signed packets with functioning temperature/humidity and no watchdog failure; the separate physical settlement run accepted eight actual packets and paid exactly 0.1 test ETH once after three votes. See the ZIP review for hashes and verification details. Browser-wallet approval, new-account MQTT delivery and the soldered display still need final rehearsal. Battery calibration, GPS reception, field accuracy and production authentication remain outside what the passing local tests establish.
