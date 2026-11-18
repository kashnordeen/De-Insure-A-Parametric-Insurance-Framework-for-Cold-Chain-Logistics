# Prototype stabilization — 18 November 2026

Scope: repair the existing local prototype and review the accumulated uncommitted work. Public-network settlement, real authentication, multi-shipment workflows, field model validation, and hosted deployment remain separate work.

## Repairs

- Signature validation is side-effect free. SQLite commits each accepted record and its replay marker together, protects the full timestamp window, serializes competing inserts, and rejects older device records.
- The configured device identity gates the policy. Missing temperature/humidity cannot authorize a claim in either evaluation path. Model failures and stale telemetry remove the prior displayed risk.
- Claim evidence must be captured during active transit. A deployment-bound journal retains the original record across partial submissions and backend restarts. Status checks and transactions use one manifest snapshot, and transaction submission rechecks the on-chain activation timestamp.
- The contract requires three positive votes on the same evidence. Healthy observations do not block later votes, and safe completion cannot withdraw escrow during attestation.
- Training uses fold-local scalers and a separate full-data final fit. Window statistics are consistent, training is reproducible, and the saved model/scaler were regenerated together. Synthetic metrics do not establish field accuracy.
- The dashboard handles sensor errors, explicit offline state, zero-coordinate GPS, 0%/missing battery, repeated polls, mute changes, independent API failures, and wallet account/network changes. It uses actual policy premiums/oracles and distinguishes safe completion from a paid claim.
- Both firmware variants report unavailable sensors honestly, preserve telemetry during estimated charging, handle failed OLED/crypto initialization, bound connection waits, and reconfigure the watchdog. Local secrets are preserved and excluded from commits.
- The launcher uses the local environment, starts Vite directly, propagates the API port, and cleans up owned servers. Setup logging is dispatched to the Tk main thread.
- Runtime database/deployment artifacts are no longer tracked; their local files are preserved. The public signing key and provisioning templates are tracked.

## Verification

| Check | Result |
|---|---|
| Python unit/integration suite | 40 passed |
| Solidity contract suite | 14 passed; fresh Solidity 0.8.24 compilation |
| Dashboard Node suite | 16 passed |
| Dashboard production build | Passed on Vite 6.4.6; initial JavaScript ~275 kB |
| Device and firmware PlatformIO builds | Both passed on espressif32 8.0.0; no hardware flash |
| Real local EVM pipeline | Healthy/no payout, invalid signature/no storage, interrupted first vote, original-evidence recovery, three votes, exact 0.1 test ETH payout once, cleared journal, replay rejection |
| Browser runtime | Chrome: failed sensors, 0% battery, zero latitude, deduplicated logs, offline clearing, missing risk with contract still available, muted spikes still logged, 390 px layout without horizontal overflow |
| Launcher smoke | All four API endpoints and dashboard returned HTTP 200; owned servers stopped cleanly |
| Mutation checks | Preprocessing leakage and duplicate-packet mutations made their regression tests fail; source restored |

The browser used isolated fixtures with generated test keys and a temporary database. The real EVM harness uses actual cryptography, inference, SQLite, and local transactions; only the deliberate interruption boundary is patched. It refuses an occupied port and restores the existing local deployment manifest.

## Dependency audit

The dashboard moved from Vite 5.4.21 to patched Vite 6.4.6 with a compatible React plugin. This fixes the reported development-server file-access/Windows editor advisories. `npm run dev` binds to loopback. The unused aggregate Hardhat toolbox was replaced by the two plugins used by this repository, removing 387 packages; Hardhat remains on compatible version 2.29.2. The missing direct `dotenv` dependency is now declared.

`npm audit --omit=dev` reports **zero production dependency vulnerabilities** in both JavaScript projects. The complete audit is **not clean**: dashboard tooling reports 4 high findings through the unpatched `picomatch` glob chain; contract tooling reports 22 findings (13 low, 3 moderate, 6 high), down from 62 including one critical. Remaining roots include `picomatch`, `elliptic`, `cookie`, `tmp`, and Mocha serialization/glob dependencies. These are development dependencies; do not expose local tooling to untrusted projects or glob patterns. No forced major upgrade or advisory suppression was applied. A separately verified Hardhat 3 migration and upstream patches remain maintenance work.

## Limits

Physical sensor calibration, real battery/charging behavior, actual device-to-AWS operation, credential rotation, and real cargo performance have not been established by these software checks. Previously committed credentials must be rotated before external use. No public deployment, real-money transaction, or hardware flashing was performed.

The local `graphify-out/` map and report persist as ignored analysis artifacts. The report discloses missing Solidity structural parsing, unresolved external references, self-loops, and collapsed edges; it is a navigation aid rather than evidence that the application is correct. Semantic token usage was unavailable and is recorded as unmeasured.
