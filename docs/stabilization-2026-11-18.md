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
- Optional USB ingestion uses the same acceptance and settlement gates as AWS. It retries disconnected ports, clears stale live readings, and labels the dashboard source accurately. AWS remains the default; USB backend mode does not establish an AWS connection.
- Runtime database/deployment artifacts are no longer tracked; their local files are preserved. The public signing key and provisioning templates are tracked.

## Verification

| Check | Result |
|---|---|
| Python unit/integration suite | 54 passed, including 10 USB preflight tests and 4 USB ingestion/disconnect tests |
| Solidity contract suite | 14 passed; fresh Solidity 0.8.24 compilation |
| Dashboard Node suite | 17 passed |
| Dashboard production build | Passed on Vite 6.4.6; initial JavaScript ~275 kB |
| Device and firmware PlatformIO builds | Both passed on espressif32 8.0.0; device repair image later flashed with explicit approval |
| Real local EVM pipeline | Healthy/no payout, invalid signature/no storage, interrupted first vote, original-evidence recovery, three votes, exact 0.1 test ETH payout once, cleared journal, replay rejection |
| Physical USB pipeline | 11 signed ESP32 records stored; all API endpoints and dashboard HTTP 200; real inference completed |
| Physical USB to local EVM | 8 actual device packets; three oracle votes; exactly 0.1 test ETH payout; journal cleared; manifest restored and owned node stopped |
| Browser runtime | Chrome: failed sensors, 0% battery, zero latitude, deduplicated logs, offline clearing, missing risk with contract still available, muted spikes still logged, 390 px layout without horizontal overflow |
| Launcher smoke | All four API endpoints and dashboard returned HTTP 200; owned servers stopped cleanly |
| Mutation checks | Preprocessing leakage and duplicate-packet mutations made their regression tests fail; source restored |

The browser used isolated fixtures with generated test keys and a temporary database. The real EVM harness uses actual cryptography, inference, SQLite, and local transactions; only the deliberate interruption boundary is patched. It refuses an occupied port and restores the existing local deployment manifest.

## Dependency audit

The dashboard moved from Vite 5.4.21 to patched Vite 6.4.6 with a compatible React plugin. This fixes the reported development-server file-access/Windows editor advisories. `npm run dev` binds to loopback. The unused aggregate Hardhat toolbox was replaced by the two plugins used by this repository, removing 387 packages; Hardhat remains on compatible version 2.29.2. The missing direct `dotenv` dependency is now declared.

`npm audit --omit=dev` reports **zero production dependency vulnerabilities** in both JavaScript projects. The complete audit is **not clean**: dashboard tooling reports 4 high findings through `picomatch`; contract tooling now reports 13 findings (7 low, 6 high), down from 22 after the first repair and 62 including one critical originally. The remaining root advisories are `picomatch` (high, GHSA-fc5q-39xc-vjpf) and `elliptic` (low, GHSA-848j-6mx2-7j84). As checked on 18 November 2026, the registry's latest versions are still within the affected ranges. Most findings are dependent packages inheriting those two advisories.

Follow-up patches use overrides scoped beneath Hardhat: Sentry's `cookie` 0.7.2; Mocha's `diff` 8.0.3, `glob` 14.0.6, `minimatch` 11.0.9, `serialize-javascript` 7.1.4; solc's `tmp` 0.2.7. The consumed APIs remain compatible in the normal and parallel contract suites and the real local EVM verification. These overrides do not suppress advisory reporting or replace cryptographic implementations.

Both independent JavaScript projects declare npm 12.2.0 and commit `.npmrc` with `ignore-scripts=true`. Clean `npm ci --ignore-scripts` installs passed; the contract suite and dashboard suite/build passed afterward. No dependency lifecycle script needs blanket approval for these checks.

Registry verification also passed: all 233 audited contract-tool packages and all 82 audited dashboard packages have verified registry signatures. Attestations were verified for 46 and 35 packages respectively.

Remaining advisory reachability: glob patterns come from trusted local project/test configuration and tooling commands, not the telemetry API; the elliptic path is Hardhat's development dependency on ethers v5, while application transactions use ethers v6/Web3. Keep development tooling on loopback and do not process untrusted projects/glob patterns or use public local-test keys with real funds. No forced major upgrade was applied. Review these deferrals by **18 December 2026**, or earlier when patched upstream releases appear.

## Limits

The later connected-device session repaired and flashed the watchdog-failing program after explicit approval. Physical USB signing, temperature/humidity ingestion, inference, and local policy settlement were confirmed; see `hardware-check-2026-11-18.md` for the image/backup hashes and observed results. AWS delivery is blocked by the user-reported account restriction after credits ran out. Battery wiring is unknown, so its measurement assumptions were left unchanged. Calibration, real battery/charging behavior, GPS reception, actual device-to-AWS delivery, credential rotation, and real cargo performance remain unverified. Previously committed credentials must be rotated before external use. No public deployment or real-money transaction was performed.

The local `graphify-out/` map and report persist as ignored analysis artifacts. The report discloses missing Solidity structural parsing, unresolved external references, self-loops, and collapsed edges; it is a navigation aid rather than evidence that the application is correct. Semantic token usage was unavailable and is recorded as unmeasured.
