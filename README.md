# ORBIT — Personal Achievement System

ORBIT is a small, private achievement system for one person: you define the challenges that
matter to you (school, sport, building things, discipline), earn XP when you actually finish
them, and watch levels, milestones and one long-term reward move forward.

It is a single-page PWA written in plain ES modules — no framework, no tracking. Anyone can use
it: sign in with Google, Apple, a one-time code by email, or a Freebuff account, and you get your
own space, separate from every other visitor. Your data is encrypted on your device with a master
password. Cross-device sync is optional and only needs a code you keep for yourself.

![screens: dashboard, challenges, statistics, milestones](icons/icon-512.png)

## What it does

- **Challenges** — 26 curated templates plus custom ones, with category, difficulty, XP,
  optional deadline and notes. Each one moves through *available → active → completed*, or can
  be cancelled or deleted.
- **Dashboard** — level, XP to the next level, next badge, monthly progress, what is in
  progress and the latest completions.
- **Statistics** — total and monthly XP, completion rate, XP by category and by difficulty,
  a six-month chart, all computed from your real data.
- **Milestones** — six permanent badges from 250 to 5,000 XP.
- **Reward** — one deliberately large goal (a new MacBook at 5,000 XP, three categories and one
  epic challenge). A placeholder to keep the long game visible.
- **Settings** — app name, reduce motion, compact layout, auto-lock, sync, encrypted backup,
  JSON export/import, reset.

## Security model

- **Accounts, one space per person.** The app is public, but the shell is only served to a
  signed-in visitor: everyone else gets a public introduction page (what ORBIT is, how privacy
  and encryption work) with the sign-in buttons, and `/js/*` answers `401`. The only exceptions
  are `GET /manifest.webmanifest` and `GET /icons/*`: they describe ORBIT itself, carry nothing
  personal, and the browser (or a phone adding the app to its home screen) asks for them before a
  session exists — without them the landing page cannot be installed as an app. There are two ways
  in, and neither needs a Freebuff account:
  - **Google, Sign in with Apple or a one-time code by email**, through **WorkOS AuthKit**
    (`worker/accounts.js`). AuthKit hosts the login page and sends the codes itself, so no
    third-party script runs here and the CSP stays `script-src 'self'`. The Worker performs the
    authorization-code exchange with **PKCE** — a client with no secret must prove it started the
    flow — and then mints its *own* session cookie: an HMAC-SHA-256 signature over the account id,
    name, email and expiry, keyed by `ORBIT_SESSION_SECRET`. The WorkOS access and refresh tokens
    are dropped on arrival, so there is no token store to leak. The state and the PKCE verifier
    travel in a sealed, `HttpOnly`, 10-minute cookie, so a replayed or foreign callback is refused
    before any code is exchanged. Deleting `WORKOS_CLIENT_ID` or the secret hides the button and no
    session can be minted.
  - **Sign in with Freebuff** (OpenID Connect with PKCE, Google / GitHub / Apple through Freebuff),
    handled by `@freebuff/auth` in the Worker: no client secret and no session secret, the tokens
    are verified against Freebuff's public keys and never reach page JavaScript.

  Both cookies are `HttpOnly`, `Secure`, `SameSite=Lax` (the AuthKit one lasts 7 days), and the
  Worker never trusts an ID from the request body — the account comes from the verified session.
  Sign-out in Settings → Security seals the vault locally and ends the session, so the device needs
  a sign-in before it can open ORBIT again.
- **Leaving.** *Delete my data* in Settings calls `DELETE /api/account`, which removes every sync
  row the account owns (session + same-origin required, and it can only reach its own rows), then
  clears the local vault and sync code. `GET /privacy` and `GET /terms` are public and linked from
  the landing page. No per-account revocation list is kept: the data is encrypted with a password,
  the session is short-lived, and rotating `ORBIT_SESSION_SECRET` ends every session at once.
- **Encrypted vault.** Everything is stored in IndexedDB sealed with **AES-256-GCM**. The key is
  derived from your master password with **PBKDF2-HMAC-SHA-256**, with the iteration count
  calibrated on the device and clamped between 210,000 and 600,000. The key lives in memory
  only: it is never written anywhere and is dropped on lock or reload.
- **One-time migration.** Data saved by earlier versions in `localStorage` is read, written into
  the vault, decrypted again and compared, and only then is the plaintext copy removed.
- **Auto-lock.** 1 / 5 / 15 / 30 minutes or never (default 5), plus an immediate lock when the
  app goes to the background. A locked app cannot read or write the vault, so a blank state can
  never overwrite real data.
- **Encrypted backup.** A sealed copy of the vault as a JSON file, openable only with the same
  master password.
- **HTTP security headers.** `Content-Security-Policy` (no inline scripts, no third-party
  resources, `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options`,
  `Referrer-Policy: no-referrer` and a restrictive `Permissions-Policy`, served both by the
  Worker and by `_headers` for static assets.
- **Input hardening.** All text is escaped, attribute values go through a dedicated attribute
  escaper, challenge ids must match `^[A-Za-z0-9_-]{1,64}$` (anything else is replaced on load),
  imported text is length-limited, and challenge actions accept only a fixed list of operations
  and valid ids.

## Optional sync

Sync is off until you turn it on. A device generates a random code; another device types the
same code and the two copies are merged.

- **Sealed on the device.** The snapshot is encrypted with AES-256-GCM under a key derived from
  the code with PBKDF2-HMAC-SHA-256 (310,000 iterations, with a salt fixed per sync space and
  carried in the envelope). The server stores that envelope as it is: it holds no key, so it
  cannot read a challenge title.
- **The code never goes on the wire.** Requests carry a lookup id — a SHA-256 of the code with a
  domain prefix — and the record is stored under a hash of that id *and* of the signed-in account,
  so the same code in two accounts is two unrelated records: one account can never read, or even
  discover, another's. The code exists only on your devices, where it is kept sealed with the
  vault key, so `localStorage` never holds it in clear.
  A wrong code, or a copy that was tampered with, fails the authentication tag and is refused
  without touching the stored space.
- **One migration.** A snapshot written by 1.0.0, before payload encryption existed, is read once
  through the old address, merged, replaced by a sealed copy and then deleted. The API refuses
  any new plaintext write.
- Envelopes are capped at 460 KB (about 330 KB of readable data), writes use a revision number
  (optimistic concurrency with a bounded retry and merge), and deletions are carried as tombstones
  so a sync cannot bring a deleted challenge back.
- The API is rate limited per client and per code (60 and 40 requests per minute), answers `429`
  with `retry-after`, and the app shows a plain “Sync is busy — it will try again in Ns.” message.
- Turning sync off leaves the local data untouched.

## Project structure

```
index.html                 app shell
styles.css                 all styling (light cream / purple theme, iOS-first)
manifest.webmanifest       PWA manifest
_headers                   security headers for static assets
js/
  app.js                   navigation, routing, global click handling
  store.js                 state, sanitisation, persistence, selectors, merge
  vault.js                 AES-256-GCM vault, PBKDF2 key derivation, backup
  lock.js                  vault gate screens (create / unlock)
  autolock.js              idle timer and background lock
  sync.js                  optional cross-device sync client
  sync-crypto.js           envelope format, code lookup id, AES-256-GCM seal/open
  ui.js                    shared UI helpers, modals, toasts, challenge flows
  charts.js                SVG donut / area chart / bars
  data.js                  categories, difficulties, levels, milestones, library
  icons.js, art.js         inline SVG icons and decorative art
  views/                   dashboard, challenges, statistics, milestones, reward, settings
worker/index.js            Worker entry: builds both auth instances from env, fails closed
worker/app.js              landing page, session routes, static assets, sync API, headers
worker/accounts.js         WorkOS AuthKit: PKCE start, callback exchange, sealed cookie
sites.manifest.json        deployment manifest (bundled Worker + static assets)
wrangler.local.jsonc       local Worker config with local D1 binding and the dev client
build/                     nothing to edit: `dist/` (assets) and `dist-worker/` (bundle) are built
test/                      Node test suite (access, sync crypto, API, client, migration)
```

## Running it locally

The app itself is static — any web server works:

```bash
python3 -m http.server 3000
```

To run the whole thing, including the sync API and the real headers:

```bash
npm install
npm run preview:worker     # wrangler dev on http://localhost:8787
```

`npm install` (not `npm ci`) is what a fresh clone needs: the committed `package-lock.json` was
written before `@freebuff/auth` and `esbuild` were added as dependencies, so the first install
resolves them and rewrites the lockfile.

`npm run build` assembles the deployable static folder in `dist/` (`index.html`, `styles.css`,
`manifest.webmanifest`, `_headers`, `js/`, `icons/`) and bundles the Worker with `@freebuff/auth`
into `dist-worker/index.js` with esbuild. `npm test` runs the access, accounts and sync suites.

## Deploying

The worker serves the files in `dist/` through an assets binding and handles `/api/sync` with a
D1 database bound as `DB`. `sites.manifest.json` points at the esbuild bundle in
`dist-worker/index.js` and at `dist/`. The assets binding must run the Worker first
(`run_worker_first`), otherwise the asset layer would answer `index.html` before the session
check — without it the sign-in gate is only decoration, which is why the local config sets it.
On Cloudflare, `_headers` is applied to asset responses; responses built by the Worker get the
same headers from `SECURITY_HEADERS` in `worker/app.js` — the two lists must stay in sync.

Any static host can serve the app, but the sync API, the D1 database and the asset-level headers
need the Worker.

Both environments are public, behind accounts: run `sites_enable_auth` for each environment. It
registers the exact callback (`/auth/freebuff/callback`) and the deploy injects
`FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` — public values, no secret to set. The
same provisioning returns a separate development client for `http://localhost:8787`, which is what
`wrangler.local.jsonc` carries. A new custom domain needs the callback registered first, and the
prod client must never be used on localhost (or the reverse).

### Adding Google, Apple and email sign-in

The Freebuff path works with no further configuration. The AuthKit path needs two values, both
stored as environment secrets (Sites → Secrets, or `sites_set_secret`):

| Name | What it is |
| --- | --- |
| `WORKOS_CLIENT_ID` | The Client ID of the WorkOS project (public, but set as a secret so nothing is rebuilt) |
| `ORBIT_SESSION_SECRET` | 32+ random bytes, e.g. `openssl rand -hex 32`. Only ORBIT uses it: it signs this site's session cookie |
| `CONTACT_EMAIL` | Optional. The address shown on `/privacy` and `/terms`; without it they link to the project's issue tracker |

In the WorkOS dashboard, create an AuthKit project and add the redirect URIs
`https://orbit-iha2jb.freebuff.site/auth/workos/callback` (production) and
`https://orbit-iha2jb-preview.freebuff.site/auth/workos/callback` (preview), plus
`http://localhost:8787/auth/workos/callback` if you run the Worker locally. Email codes work out of
the box (WorkOS sends them). Google and Apple have to be enabled under Authentication and need
that provider's own credentials: an OAuth client from Google Cloud (free), and for Apple an Apple
Developer account with a Service ID and key. With neither value set, ORBIT shows only the Freebuff
button.

Locally, pass both values on the command line rather than committing them:

```bash
npx wrangler dev --config wrangler.local.jsonc --port 8787 \
  --var WORKOS_CLIENT_ID:<client id> --var ORBIT_SESSION_SECRET:<random string>
```

## Tested

Manual end-to-end testing in a real browser (Chromium): vault creation and unlock, migration,
auto-lock on idle and on background, challenge lifecycle, XP/levels/badges, statistics, encrypted
backup export, import of a deliberately hostile backup (no attribute or script injection, ids
re-sanitised), sync between two independent browser profiles (initial pull, additions, deletions,
no duplicates, matching XP), and the rate limit (429 + recovery).

Automated tests (`npm test`) cover two layers. Access: no session means the public introduction
and sign-in page instead of the app, assets and `/api/sync` answer `401`, a foreign `Origin` gets `403`, and two accounts
sharing one sync code never see each other's record. Sync: the envelope round-trip, tampering, a
wrong code, the API refusing plaintext and malformed envelopes, revision conflicts, a second
device joining, the one-time migration of an older plaintext space, and the client writing no
readable sync code to storage. Accounts: the AuthKit start redirect (PKCE challenge, state cookie),
the callback exchange, a refused foreign or missing state, a tampered or foreign-signed session
cookie, the account row, sign-out and two AuthKit accounts reaching two sync spaces; plus a
deployment without AuthKit offering only Freebuff; and the delete flow (own rows only, `401`
without a session, `403` from a foreign origin) with the two public pages; and the manifest and icons
readable without a session while the rest of the shell still answers `401`, plus the landing page
carrying the home-screen tags. 41 tests pass. They run the real request
handler against an in-memory D1 and the real sync client with only the browser store and vault replaced; the WorkOS
endpoints and the Freebuff session are stand-ins, since real tokens cannot be minted here. They
are not a substitute for a real browser pass: a complete sign-in with a real provider was verified
only as far as the redirect each provider returns and the signed-out responses.

Not verified: behaviour on a real iPhone (the manifest, the icons and the home-screen tags answer
correctly over HTTP, but no iPhone was used to perform an actual install), and concurrent edits
from two devices within the same second.

## Privacy

No analytics of its own and no third-party scripts. The external parties are the sign-in providers
only: Freebuff, or WorkOS AuthKit on behalf of Google / Apple / email. They confirm who you are and
hand this site a stable account id plus a name and email — never your password. ORBIT keeps no
provider token: the session is its own signed cookie. Data stays in the browser unless
sync is enabled, in which case an end-to-end encrypted snapshot is stored under your account and
your code: the host holds ciphertext it has no key for. Hosting providers still see ordinary
request metadata.

## License

MIT — see [LICENSE](LICENSE).
