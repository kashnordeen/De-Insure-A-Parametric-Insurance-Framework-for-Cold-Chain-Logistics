# Dashboard UI repair

The earlier simplification removed the geographic map and client workspace, and gave too much space to introductory copy. Restore useful operations features without restoring browser-only role selection as authentication.

## Design contract

- A compact top bar holds the current section, service status, alerts, wallet and client entry. A persistent sidebar groups operations, finance and workspace tools; a collapsible drawer serves small screens.
- The overview leads with four readable sensor/status metrics, a large geographic cargo map and shipment detail panel, followed by trends and actionable alerts. Tracking, evidence, policy, client and system each have their own section.
- Use a light canvas, white working surfaces, navy navigation and restrained blue accents. Use a locally available Segoe UI font stack, 14px body text, 12px minimum helper text, tabular measurements and explicit focus styles.
- Map movement must reflect validated coordinates only. Show the ESP32 as a cargo truck; distinguish current, last-known and unavailable GPS. Bundle public-domain Natural Earth boundaries for an offline map. Street tiles are optional, with explicit user opt-in before sending the viewed map area to OpenStreetMap. Preserve attribution. No fabricated route, ETA, cargo identity or GPS fix.
- Restore client entry with an expiring wallet challenge verified by the backend against the current deployment's client address. No pretend password login or browser-controlled privileges. The operator workspace remains local-only; client authentication does not make that operator API a public deployment.
- Keep all existing guarded wallet transactions, real history/CSV, oracle reasons, manual OLED check and honest unavailable states. Animate only short transitions; honor reduced motion. Lazy-load the mapping library.
- Verify build, relevant security tests, real browser interactions and 320/768/1024/1440 layouts. Verify geographic marker behavior with clearly labeled fixtures separately from live hardware data.

## Map source

Natural Earth 1:110m country boundaries, public domain. Geometry and country names only; other source properties removed. Source: https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson . Terms: https://www.naturalearthdata.com/about/terms-of-use/ . Country boundaries are a geographic overview, not navigation data.

## Verification

- 73 Python tests and 24 dashboard tests pass. New cases cover client signature verification, nonce replay/expiry, policy/chain/client binding, throttling, private cookies, logout, origin rejection and valid zero GPS coordinates. Existing API and wallet tests still pass.
- A real local-node message signature passed challenge → signature → same-origin proxy → cookie session → logout against the actual verified policy. This is separate from a browser extension rehearsal; the in-app browser has no wallet extension.
- Live dashboard displays the physical ESP32 over signed USB (23.6°C and approximately 60% humidity during verification), its actual device sequence, policy Created state, and real history. GPS and battery remain unavailable; neither is invented.
- Browser layouts checked at 320, 768, 1024 and 1440 pixels without horizontal document overflow. Client missing-wallet state, section navigation, chart switching, actual alerts, and guarded disabled policy actions checked.
- An isolated, labeled map fixture verified the truck popup, route, current GPS, last-known GPS and no-fix states. Street tiles loaded only after the explicit map choice. No sample GPS was inserted into the live backend or production interface.
- Production build passes with approximately 203 kB initial JavaScript; the map library (159 kB) and ethers (275 kB) are separate chunks. The local map geometry is 260 kB and needs no third-party request. Dashboard dependency audit reports zero findings.

## Authentication boundary

Client sessions are deliberately local and process-bound. The same-origin Vite proxy forwards only `/api/auth` to the local backend; no credential is placed in browser storage. Challenges last two minutes, bind the UI origin, assigned client, chain and deployment, and are consumed once. The server allows five challenges per client per minute and caps outstanding challenges/sessions at 128 each. Cookies are HttpOnly and SameSite=Strict, scoped to `/api/auth`; the local HTTP demo does not use a Secure cookie. Any hosted deployment would require HTTPS, full resource authorization and persistent session infrastructure before exposure. The existing local operator read API is not made private by the client portal.
