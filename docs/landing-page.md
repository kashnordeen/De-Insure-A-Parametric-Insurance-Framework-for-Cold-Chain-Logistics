# De-Insure landing page

The dashboard now opens on a public-facing project introduction. The navigation's **Admin login** opens a dedicated **Log in to dashboard** screen; monitoring links also require an administrator session. Wallet-based client access remains a separate path through the existing client portal.

## Local preview

From `dashboard/`, run `npm run dev` and open `http://localhost:5173/`.

| Address | Destination |
| --- | --- |
| `/` or `/#home` | Landing page |
| `/#/admin-login` | Administrator username/password sign-in |
| `/#/dashboard` | Monitoring overview after administrator sign-in |
| `/#/client` | Existing wallet-based client login |
| `/#/wallet` | Policy and wallet workspace |
| `/#/system` | Current system readiness |

The monitoring API and verified policy configuration are still required for live readings and authenticated client sessions. Previewing the landing page alone starts neither the backend nor the blockchain.

## Administrator login

The hosted root and allowlisted presentation assets are public so visitors reach the landing page before signing in. Telemetry, policy and wallet/session APIs remain authenticated. The form verifies the existing private gateway username/password on the server. It never accepts a browser-stored authentication flag. Login, session checks and logout use `/api/admin/login`, `/api/admin/session` and `/api/admin/logout`. Sessions expire after 30 minutes, use an HttpOnly/SameSite=Strict cookie (Secure on HTTPS), rotate on sign-in, and are invalidated on logout or gateway restart. Failed logins are rate limited. Administrator session cookies are not forwarded to the telemetry backend.

For local development, run `cloud/web_gateway.py --local --config <private-gateway-config.json>` with the repository virtual environment alongside `npm run dev`. Vite proxies only the administrator endpoints to the local gateway on port 8080. The local gateway explicitly accepts the development/preview origins on ports 5173 and 5174; production accepts its configured origin only. No administrator password belongs in a `VITE_` variable or the frontend source. Existing private gateway access controls remain in place for monitoring and policy API requests.

The local preview was verified with the existing gateway configuration. Invalid credentials show an error and direct dashboard navigation shows the login form. Server tests exercise successful login, cookie authorization, expiry, rotation, logout, malformed requests, cross-origin rejection and rate limiting. The browser's successful credential flow was not exercised with the owner's password.

## Hosted rollout — 4 December 2026

The existing EC2 host at `https://deinsure.13.233.147.186.sslip.io/` was updated with release `web-20261204T105838Z`. The earlier GitHub push had not updated its November 30 build. This rollout installed only the current frontend build and gateway code; it did not migrate telemetry, replace credentials or alter cloud resources. The previous web files are retained at `/opt/deinsure/.web-backups/web-20261204T105838Z`, with an automatic rollback path used by the installer.

Live HTTPS checks confirmed an anonymous 200 response containing the new landing entry, four public entry assets, anonymous 401 responses for telemetry and policy APIs, and the administrator session endpoint. A separate HTTPS check verified successful administrator login, Secure/HttpOnly/SameSite cookie flags, authenticated API access, logout and rejection after logout. Credentials and session tokens were not printed. The backend reported its transport connected during verification; fresh device measurements were not part of this deployment check.

Chrome verification confirmed the hero image, landing heading, Admin login page and hero button destination. The live tab was returned to the landing page. Sixteen gateway/access-control tests passed for the public landing change. Machine-readable verification results and the exact file manifest remain in the ignored local release directory under `.local-appdata/aws-host-20261130/`.

## Design and behavior

- Navy, blue and white extend the existing dashboard identity. Self-hosted Manrope, cargo-terminal imagery and editorial typography introduce the project.
- The hero has a short entrance animation, a drawn sample sensor trace and a scroll prompt. The dashboard import has a real loading fallback; no artificial loading delay blocks the page.
- The evidence walkthrough pairs desktop scrolling with a sticky visualization. On mobile, its three buttons change both the visual and the explanatory text.
- A crisp blue pointer replaces the circular cursor, with a small trailing accent, a tilt on interactive elements and press feedback. It uses pointer events and one scheduled animation frame at a time. It activates only for a fine pointer with hover support and no reduced-motion preference; keyboard navigation, touch input and window blur restore the native cursor.
- Reduced-motion preferences disable animation, smooth scrolling and the custom cursor. Native keyboard focus, menu Escape handling, skip navigation and FAQ disclosure behavior remain available.
- Illustrative telemetry and hardware imagery are labeled. Historical local test settlement is distinguished from pending public-network and real-money capabilities.

## Performance

The initial page fetches no telemetry and does not request wallet access. `Experience.jsx` imports the dashboard on navigation; wallet code and the cargo map are outside the landing page's initial bundle. Responsive WebP hero images, a 24.5 KB font subset and lazy hardware imagery avoid third-party requests during browsing. No animation dependency was added. Walkthrough loops pause outside the viewport or while the document is hidden.

Production-build browser verification on 4 December 2026 used the local in-app Chromium browser, an unthrottled 1280 × 720 viewport, and a fresh asset origin. Browser Performance Observers recorded:

| Measurement | Local result |
| --- | --- |
| First contentful paint | 172 ms |
| Largest contentful paint | 212 ms |
| Cumulative layout shift | 0 |
| Long tasks during the sample | 0 |
| Initial resource transfer | Approximately 652 KB, including 1.5 KB of temporary measurement instrumentation |

These are local synthetic observations, not Lighthouse scores or field Core Web Vitals. Desktop and 390 × 844 mobile checks found no horizontal overflow, broken image requests or missing in-page anchor targets. Mobile menu, keyboard navigation, walkthrough selection, FAQ expansion, monitoring navigation and the client portal's missing-wallet feedback were exercised. Authenticated wallet signing was not tested because the preview had no wallet extension or running policy API. The temporary measurement files are not included in the final build.

Validation: production build passed; all 37 existing dashboard tests passed.

Push verification also built an isolated snapshot of the staged commit, excluding unrelated local prototype changes. Its 24 dashboard tests and 15 gateway/authentication tests passed.

Implementation: `dashboard/src/Experience.jsx`, `dashboard/src/landing/LandingPage.jsx`, and `dashboard/src/landing/landing.css`. Asset sources and the font license are under `dashboard/public/landing/`.
