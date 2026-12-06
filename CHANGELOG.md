# Changelog

All notable changes to ORBIT are recorded here. The format is loosely based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.6.1] — 2026-12-06

ORBIT can now be installed from the page you land on, before signing in.

### Fixed

- **`GET /manifest.webmanifest` and `GET /icons/*` no longer need a session.** They are branding
  files with nothing personal in them, and the browser (and the phone, when adding ORBIT to the
  home screen) asks for them before the app shell loads. A 401 there meant Android could not offer
  to install the app at all until the visitor had signed in. Reads only: the same paths still
  refuse anything but `GET`/`HEAD`, and the rest of the shell stays behind the session.
- **The public landing page is installable.** It now links the manifest and carries the Apple
  home-screen tags (`apple-touch-icon`, `apple-mobile-web-app-*`), so "Add to Home Screen" on iOS
  gives the ORBIT icon and a full-screen window instead of a plain bookmark with a screenshot icon.
  The 403 seen on these files in the preview was the preview tunnel, not the Worker; it does not
  happen on the published site.

## [1.6.0] — 2026-12-06

Leaving is as easy as joining, and the rules are readable before signing in.

### Added

- **Delete my data** (Settings → Danger zone). `DELETE /api/account` erases every sync row the
  signed-in account owns — it needs a session and a same-origin request, and it can only ever reach
  its own rows. The page then clears its local vault and sync code and returns to the public page.
  The server copy goes first: if the request fails, nothing local is touched.
- **`/privacy` and `/terms`**, public and readable without an account, linked from the landing
  page footer. They describe what stays encrypted on the device, what reaches the server (account
  id, name, email, the sealed sync snapshot, host logs), what is never collected (analytics, ads,
  third-party scripts), retention, the two necessary cookies and how to delete or export everything.
  The contact is `CONTACT_EMAIL` when set, otherwise the project's issue tracker.

### Changed

- The sign-in session lasts **7 days** instead of 30, so a device left behind stops being a way in
  on its own. The master password still guards the data itself.

### Notes

- No per-account session revocation list was added on purpose: checking one would cost a database
  read on every request for an app whose data is already encrypted with a password. Signing out on
  the device, the short cookie and rotating `ORBIT_SESSION_SECRET` cover it.

### Tests

- `test/access.test.mjs` adds the delete flow (own rows only, `401` without a session, `403` from a
  foreign origin) and the two public pages. 39 tests pass.

## [1.5.0] — 2026-12-06

Sign in without Freebuff: Google, Apple or a one-time code by email.

### Added

- **WorkOS AuthKit accounts** (`worker/accounts.js`). `/auth/workos/start` sends the visitor to the
  AuthKit hosted page, where Google, Sign in with Apple and a one-time code by email are all
  available; `/auth/workos/callback` exchanges the authorization code with **PKCE** and mints
  ORBIT's own session: an `HttpOnly`, `Secure`, `SameSite=Lax` cookie signed with HMAC-SHA-256 over
  the account id, name, email and a 30-day expiry. The state and the PKCE verifier live in a
  sealed, 10-minute cookie, so a replayed or foreign callback is refused before any code is
  exchanged, and WorkOS's access and refresh tokens are discarded on arrival.
- **Two ways in, one account space each.** Sign in with Freebuff stays available as the option that
  needs no other account; the landing page shows the AuthKit call to action and a Freebuff link.
  A WorkOS account and a Freebuff account never share a sync row (the ids are namespaced).
- **`GET /auth/session`** returns the signed-in name, email and provider for the Settings account
  row; **`POST /auth/signout`** clears the AuthKit session cookie.
- Settings → Security signs out of whichever provider is active.

### Changed

- The Worker entry point builds both providers and needs only one of them configured to serve the
  app; with no provider at all it still fails closed with `503`.
- The landing page copy now describes the three ways to sign in and states that ORBIT never sees
  the provider password.

### Configuration

- `WORKOS_CLIENT_ID` and `ORBIT_SESSION_SECRET` are new, both optional. Without them the AuthKit
  button is hidden and nothing else changes. README → *Adding Google, Apple and email sign-in* has
  the redirect URIs and provider steps.

### Tests

- `test/accounts.test.mjs` (10 tests): the start redirect with its PKCE challenge and sealed state
  cookie, the callback exchange and the session it mints, a foreign state, a callback without the
  pending cookie, a tampered and a foreign-signed session, the account row, sign-out, two AuthKit
  accounts in separate sync spaces, and a deployment without AuthKit. 36 tests pass.

## [1.4.1] — 2026-12-06

A public introduction in front of the sign-in.

### Added

- **Landing page for signed-out visitors.** Instead of a bare sign-in card, `/` now opens with a
  short presentation: what ORBIT is (define your own challenges, earn XP for finishing them,
  levels, milestones and one long-term reward), what you get (challenges and XP, statistics,
  milestones), and a *Privacy & encryption* section — your own account space, AES-256-GCM in the
  vault under a PBKDF2-SHA-256 key that stays in memory, sync storing an envelope the server has no
  key for, and no tracking, ads or third-party scripts. The sign-in button is in the hero and in the
  header, and the page is plain HTML and CSS with no script.

### Tests

- `test/access.test.mjs` also asserts the introduction renders the privacy explanation (AES-256-GCM,
  PBKDF2) before any session.

## [1.4.0] — 2026-12-06

Public release: real accounts instead of one shared password.

### Added

- **Sign in with Freebuff.** The app is open to anyone with a Freebuff account (Google, GitHub or
  Apple through Freebuff) and every person gets their own space. The Worker wraps its handler with
  `@freebuff/auth`: it serves `/auth/freebuff/{signin,callback,signout,session}`, keeps the session
  fresh, and exposes the verified visitor to the request handler. No client secret or session
  secret lives in this project, and the client ID and origin are public configuration injected on
  deploy; a missing client ID fails closed with `503`.
- **Per-account sync.** A stored snapshot is now addressed by the signed-in account *and* by the
  hash of the sync code (`orbit-sync-row-v1:`), so the same code in two accounts is two unrelated
  records. `owner_id` is a new column on `orbit_sync`; a row written before accounts existed is
  adopted by the first signed-in device that presents its code, so already-synced progress is not
  lost and the API never lists one account's rows to another.
- **Same-origin check** on `/api/sync` (`isSameOriginRequest`), on top of the session check, so a
  page on another origin cannot drive a write.
- **Sign out** in Settings → Security now seals the vault and posts to `/auth/freebuff/signout`;
  the row also shows the signed-in account name when Freebuff provides one.

### Changed

- The access gate is gone: no `ORBIT_PASS` secret, no `orbit_gate` cookie, no `/__gate` routes.
  Signed-out navigations get a small sign-in page and every other request answers `401`.
- `npm run build` now also bundles the Worker and its dependency with esbuild into
  `dist-worker/index.js`, which is what `sites.manifest.json` deploys (the deploy manifest does not
  build source).
- The local Worker config carries the public *development* client for `localhost:8787` and sets
  `run_worker_first`, so the asset layer cannot serve `index.html` before the session check.

### Tests

- `test/gate.test.mjs` is replaced by `test/access.test.mjs`: sign-in page without a session,
  `401` for assets and the API, `403` for a foreign origin, two accounts isolated with the same
  code, adoption of a pre-account record, and `405` outside `POST`.
- The sync client and API suites now sign in through a stand-in session (`test/support/auth.mjs`)
  and assert the account-scoped record key. 26 tests pass.

## [1.3.0] — 2026-12-05

Lock a device that was already unlocked.

### Added

- **Sign out of this device.** A new row in Settings → Security posts to `/__gate/logout`; the Worker
  answers `303` to `/` and expires the `orbit_gate` cookie (`Max-Age=0`), so the next visit on that
  device shows the access-password page instead of the app. A form navigation is used, so it works
  even if the app script stops halfway through.
- The endpoint is `POST` only (`405` otherwise), so a link or image on another site cannot lock a
  device out of the app.

### Tests

- Two new cases in `test/gate.test.mjs`: signing out clears the cookie and the following visit gets
  the unlock form, and a `GET` on the logout path changes nothing.

## [1.2.0] — 2026-12-03

Private deployment: the site is reachable only after entering a passphrase.

### Added

- **Access gate in the Worker.** Every request — HTML, JS, icons, `manifest.webmanifest` and
  `/api/sync` — requires the `orbit_gate` cookie issued after the passphrase is submitted at
  `/__gate`. Locked visitors get only the unlock form; asset requests get `401` and the sync API
  answers `{ ok: false, error: 'unauthorized' }`. The passphrase is read from the `ORBIT_PASS`
  secret, an unset secret fails closed with `503`, the cookie is `HttpOnly`/`Secure`/`SameSite=Lax`
  and holds a SHA-256 derivative rather than the text, and wrong attempts are throttled per client.
- **Gate tests** in `test/gate.test.mjs` (locked page, refused assets and API, wrong and right
  password, forged cookie, unset secret, off-site redirect target).

## [1.1.0] — 2026-12-03

Security fix: sync payloads are encrypted on the device, as the README already claimed.

### Fixed

- **The sync snapshot travelled in clear.** `js/sync.js` uploaded the canonical payload as JSON and
  `worker/index.js` stored that text in D1, so the host could read every challenge. The payload is
  now sealed with AES-256-GCM before it leaves the device, with a key derived by
  PBKDF2-HMAC-SHA-256 (310,000 iterations) from the sync code and a per-space salt carried in the
  envelope. The Worker checks only the public envelope shape and refuses a plaintext write
  (`unencrypted_payload`).
- **The sync code reached the server in clear.** Requests used to send the raw code for the Worker
  to hash, so anyone able to read a request or the database could derive the key. Clients now send
  a lookup id — the SHA-256 of the code with a domain prefix — and the code itself never leaves the
  device.
- **The sync code was kept in clear in `localStorage`.** It is now sealed with the vault key
  (`sealSecret` / `openSecret` in `js/vault.js`) and read back on the next unlock, before the first
  render. A config saved by 1.0.0 is read once and rewritten sealed.
- A snapshot that cannot be authenticated (wrong code, tampered copy) is refused and the stored
  space is left untouched; a failed pull never pushes over the real data.

### Changed

- New `js/sync-crypto.js`: envelope format, code lookup id, seal/open helpers.
- Payload cap raised to 460 KB to account for base64 expansion (about 330 KB of readable data).
- Settings explains the “cannot open this sync space” case instead of a generic network error.
- README and this changelog now describe what the code actually does.

### Compatibility

- Existing sync spaces keep working: the plaintext record is read once through its old address,
  merged, replaced by a sealed copy and deleted on the server.
- A device still running the 1.0.0 client cannot write any more (the API refuses plaintext); its
  local progress is untouched.

### Tests

- New `test/` suite, run with `npm test`: 17 cases covering the envelope round-trip, tampering, a
  wrong code, plaintext and malformed pushes, revision conflicts, a second device joining, the
  one-time migration, and the client never writing the sync code in clear. The real Worker handler
  runs against an in-memory D1, and the real sync client runs with only the browser store and vault
  replaced.

## [1.0.0] — 2026-12-02

First released version: the personal achievement system plus the full security-hardening pass
done in five phases (A–E). No breaking change for existing data: a plaintext `localStorage` copy
is migrated once into the encrypted vault, verified, and only then removed.

### The app

- Dashboard with level, XP to the next level, next badge, monthly progress, in-progress list and
  recent completions.
- Challenges: 26 curated templates and custom challenges, each with category, difficulty, XP,
  optional deadline and notes; lifecycle available → active → completed, plus cancel and delete.
- XP, six levels, six permanent milestones, one long-term reward (5,000 XP, three categories and
  one epic challenge).
- Statistics computed from real data: totals, completion rate, XP by category and difficulty,
  six-month chart.
- Settings: app name, reduce motion, compact layout, auto-lock, sync, backups, import/export,
  reset.
- iOS-first PWA: manifest, icons, `apple-mobile-web-app-*` meta tags, safe-area layout.

### Phase A — encrypted vault

- **New `js/vault.js`**: AES-256-GCM payload in IndexedDB with PBKDF2-HMAC-SHA-256 key derivation
  (iterations calibrated on the device and clamped to 210,000–600,000), key kept in memory only,
  one-time verified migration from the old plaintext store, encrypted backup export.
- **New `js/lock.js`**: the vault gate (create vault, unlock, “forgot password” explanation).
- `js/store.js`: reads and writes go through the vault, plaintext only for pre-migration data,
  guarded so a blank state can never overwrite a real vault.
- `js/app.js`: nothing renders and no state is read before the vault is unlocked.
- `js/views/settings.js`: encrypted backup row and vault information.

### Phase B — auto-lock and background lock

- **New `js/autolock.js`**: idle timer with 1 / 5 / 15 / 30 minutes or never (default 5), immediate
  lock when the app goes to the background, `lockNow()`, timer reset on activity.
- `js/store.js`: `clearSensitiveState()`, `resumeFromVault()`, `isLocked()`, `hasVaultSession()`.
- `js/lock.js`: lock screen messaging and “Lock now”.
- `js/views/settings.js`: Security section — auto-lock selector, “Lock when I leave the app”
  toggle, lock button.
- `js/app.js`: auto-lock initialised after unlock, re-render on resume.
- `js/sync.js`: never sync while locked (a locked app has nothing to send).
- `styles.css`: lock screen and security-list styling.

### Phase C — HTTP security headers

- **New `_headers`**: CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`
  for every static asset.
- `worker/index.js`: `CSP`, `SECURITY_HEADERS`, `harden()` — the same headers on Worker-built
  responses (`/api/sync`, SPA fallback), including correct handling of 204/304.
- `package.json`: build now copies `_headers` into `dist/`.

### Phase D — escaping and id validation

- `js/ui.js`: `escAttr()` with a shared escape table, used for every value inside an attribute
  (`data-id`, `value`, …); `handleChallengeAction` accepts only known operations and well-formed
  ids.
- `js/store.js`: `SAFE_ID` / `isSafeId()`, ids and template ids validated on load and import
  (invalid ones are replaced by a fresh id), deleted-id list filtered the same way.
- `js/views/dashboard.js`, `js/views/challenges.js`, `js/views/settings.js`: attribute values
  escaped with `escAttr`.

### Phase E — sync end to end and rate limiting

- `worker/index.js`: fixed-window rate limit in D1 (`orbit_sync_rate`, hashed buckets), 60
  requests/minute per client and 40/minute per sync code, `429` with `Retry-After`, best-effort
  pruning of old windows, and a declared-size guard (`413`) checked before the limiter.
- `js/sync.js`: sync retries a conflicting push up to three times (merging each time) instead of
  silently dropping it; friendly messages for `rate_limited` and `conflict`.
- `js/store.js`: merged payloads now share one `createdAt` and pick settings deterministically on
  equal timestamps, so two devices converge instead of pushing the same difference forever.

### Fixed during the hardening work

- A deletion could be lost when two devices wrote within the same sync round, because a double
  conflict was not retried — now retried and escalated instead of ignored.
- Endless re-pushing between two devices caused by per-device `createdAt` values.
- `_headers` had to be duplicated in the Worker because static assets are served before the
  Worker runs; both lists are kept identical on purpose.
