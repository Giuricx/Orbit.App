# Changelog

All notable changes to ORBIT are recorded here. The format is loosely based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
