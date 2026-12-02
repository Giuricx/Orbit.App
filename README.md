# ORBIT — Personal Achievement System

ORBIT is a small, private achievement system for one person: you define the challenges that
matter to you (school, sport, building things, discipline), earn XP when you actually finish
them, and watch levels, milestones and one long-term reward move forward.

It is a single-page PWA written in plain ES modules — no framework, no bundler, no accounts,
no tracking. Your data is encrypted on your device with a master password. Cross-device sync
is optional and only needs a code you keep for yourself.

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

- The code is the only key. The server stores the snapshot under a SHA-256 hash of the code and
  never sees the code itself.
- Payloads are capped at 300 KB, writes use a revision number (optimistic concurrency with a
  bounded retry and merge), and deletions are carried as tombstones so a sync cannot bring a
  deleted challenge back.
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
  ui.js                    shared UI helpers, modals, toasts, challenge flows
  charts.js                SVG donut / area chart / bars
  data.js                  categories, difficulties, levels, milestones, library
  icons.js, art.js         inline SVG icons and decorative art
  views/                   dashboard, challenges, statistics, milestones, reward, settings
worker/index.js            static assets + sync API + security headers (Cloudflare Worker)
sites.manifest.json        deployment manifest (Worker + static assets)
wrangler.local.jsonc       local Worker config with local D1 binding
```

## Running it locally

The app itself is static — any web server works:

```bash
python3 -m http.server 3000
```

To run the whole thing, including the sync API and the real headers:

```bash
npm ci
npm run preview:worker     # wrangler dev on http://localhost:8787
```

`npm run build` assembles the deployable static folder in `dist/` (`index.html`, `styles.css`,
`manifest.webmanifest`, `_headers`, `js/`, `icons/`).

## Deploying

The worker serves the files in `dist/` through an assets binding and handles `/api/sync` with a
D1 database bound as `DB`. `sites.manifest.json` points at `worker/index.js` and `dist/`.
On Cloudflare, `_headers` is applied to asset responses; responses built by the Worker get the
same headers from `SECURITY_HEADERS` in `worker/index.js` — the two lists must stay in sync.

Any static host can serve the app, but the sync API, the D1 database and the asset-level headers
need the Worker.

## Tested

Manual end-to-end testing in a real browser (Chromium): vault creation and unlock, migration,
auto-lock on idle and on background, challenge lifecycle, XP/levels/badges, statistics, encrypted
backup export, import of a deliberately hostile backup (no attribute or script injection, ids
re-sanitised), sync between two independent browser profiles (initial pull, additions, deletions,
no duplicates, matching XP), and the rate limit (429 + recovery).

Not verified: behaviour on a real iPhone (PWA install, iOS background suspension timing), and
concurrent edits from two devices within the same second.

## Privacy

No accounts, no analytics of its own, no third-party scripts. Data stays in the browser unless
sync is enabled, in which case an encrypted-by-the-client snapshot is stored under your code.
Hosting providers still see ordinary request metadata.

## License

MIT — see [LICENSE](LICENSE).
