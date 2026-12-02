# Changelog

All notable changes to ORBIT are recorded here. The format is loosely based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
