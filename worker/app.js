/* ORBIT — request handling: accounts, static assets and the sync API.

   Access is a real account now, Sign in with Freebuff (OpenID Connect with PKCE,
   no secrets in this project): a visitor without a session gets a sign-in page
   instead of the app, and the sync API answers 401. The auth routes, the session
   cookie and the refreshes are all handled by @freebuff/auth, which wraps this
   handler (see worker/index.js).

   The app itself is fully client-side. Sync stays opt-in and sealed on the
   device: the payload is an AES-256-GCM envelope whose key is derived from the
   sync code, so this Worker stores and returns an opaque blob it has no key for.
   A record is addressed by the signed-in account AND by a hash of the code, so
   one account cannot reach another account's record even with the same code. */

import { isSameOriginRequest } from '@freebuff/auth';

/* The limit applies to the stored text. A sealed envelope is base64, so this is
   roughly 330 KB of readable data — the ceiling the client asks for. */
const MAX_PAYLOAD_BYTES = 460000;
const MIN_ENVELOPE_ITERATIONS = 210000;
const MAX_ENVELOPE_ITERATIONS = 600000;

/* Simple fixed-window rate limit on the sync API, stored in D1 so it holds
   across isolates and colo restarts. Normal use is a couple of requests per
   sync every few minutes; these ceilings only stop abuse and code guessing. */
const RATE_WINDOW_MS = 60000;
const RATE_IP_LIMIT = 60;
const RATE_CODE_LIMIT = 40;
const RATE_CLEANUP_AFTER_MS = 10 * 60000;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

/* Security headers for every response (assets and API).
   The app is a single-origin static PWA: no external scripts, fonts, images or
   endpoints. Styles are generated in JS with inline style attributes, so
   style-src has to allow inline styles; scripts stay 'self' only. Blob/data
   URLs are used for local backups of the vault, never for remote loading. */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

const SECURITY_HEADERS = {
  'content-security-policy': CSP,
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy':
    'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), ' +
    'geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), ' +
    'usb=(), fullscreen=(self)',
};

/* Responses (asset hits, SPA fallbacks, 304s, API JSON) are rebuilt so the
   headers are added on top of whatever the asset layer returned. */
function harden(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  const body = response.status === 204 || response.status === 304 ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function rateLimited(retryAfter) {
  const response = json({ ok: false, error: 'rate_limited', retryAfter }, 429);
  response.headers.set('retry-after', String(retryAfter));
  return response;
}

function normalizeCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length < 12 || raw.length > 64) return '';
  return raw;
}

/* The shape js/sync-crypto.js produces. Everything here is public structure:
   salt, IV and ciphertext. Nothing in it is readable without the code. */
function isEnvelope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Number(value.v) !== 1 || value.kind !== 'sync') return false;
  const kdf = value.kdf;
  const cipher = value.cipher;
  if (!kdf || kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256') return false;
  const iterations = Number(kdf.iterations);
  if (!Number.isInteger(iterations)) return false;
  if (iterations < MIN_ENVELOPE_ITERATIONS || iterations > MAX_ENVELOPE_ITERATIONS) return false;
  if (typeof kdf.salt !== 'string' || !/^[A-Za-z0-9+/]{20,}={0,2}$/.test(kdf.salt)) return false;
  if (!cipher || cipher.name !== 'AES-GCM') return false;
  if (typeof cipher.iv !== 'string' || !/^[A-Za-z0-9+/]{16}={0,2}$/.test(cipher.iv)) return false;
  if (typeof value.data !== 'string') return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value.data) && value.data.length >= 24;
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* The address the server indexes a record by: a hash of the code, and of the
   account that owns it. Neither is reversible, and the code never travels. */
async function codeHash(code) {
  return sha256(`orbit-sync-v1:${code}`);
}

async function ownerKey(owner, key) {
  return sha256(`orbit-sync-row-v1:${owner}:${key}`);
}

let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS orbit_sync (
       code_hash TEXT PRIMARY KEY,
       payload TEXT NOT NULL,
       rev INTEGER NOT NULL,
       updated_at TEXT NOT NULL,
       size INTEGER NOT NULL,
       owner_id TEXT
     )`,
  ).run();
  /* The table predates accounts: add the column, ignore "already exists". */
  try {
    await env.DB.prepare('ALTER TABLE orbit_sync ADD COLUMN owner_id TEXT').run();
  } catch { /* already there */ }
  /* Counters are hashed (never the raw IP or sync code) and pruned as they age. */
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS orbit_sync_rate (
       bucket TEXT PRIMARY KEY,
       window_start INTEGER NOT NULL,
       count INTEGER NOT NULL
     )`,
  ).run();
  schemaReady = true;
}

/* Count one hit in the current window and report whether the ceiling is passed. */
async function rateHit(env, name, limit) {
  const now = Date.now();
  const windowStart = now - (now % RATE_WINDOW_MS);
  const key = await sha256(`orbit-rate-v1:${name}`);

  await env.DB.prepare(
    `INSERT INTO orbit_sync_rate (bucket, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN excluded.window_start > orbit_sync_rate.window_start
                    THEN 1 ELSE orbit_sync_rate.count + 1 END,
       window_start = CASE WHEN excluded.window_start > orbit_sync_rate.window_start
                    THEN excluded.window_start ELSE orbit_sync_rate.window_start END`,
  ).bind(key, windowStart).run();

  const row = await env.DB
    .prepare('SELECT count, window_start FROM orbit_sync_rate WHERE bucket = ?')
    .bind(key)
    .first();
  const count = row ? Number(row.count) : 1;
  const start = row ? Number(row.window_start) : windowStart;
  return {
    limited: count > limit,
    retryAfter: Math.max(1, Math.ceil((start + RATE_WINDOW_MS - now) / 1000)),
  };
}

/* Old windows are useless: drop them now and then instead of on a schedule. */
async function pruneRateRows(env) {
  if (Math.random() > 0.02) return;
  try {
    await env.DB.prepare('DELETE FROM orbit_sync_rate WHERE window_start < ?')
      .bind(Date.now() - RATE_CLEANUP_AFTER_MS)
      .run();
  } catch { /* cleanup is best effort */ }
}

/* A record written before accounts existed has no owner. The first signed-in
   device that presents its code adopts it, so nothing synced until today is
   lost. The code is the secret: only its holder can find the row at all. */
async function claimLegacyRow(env, owner, key, scoped) {
  const legacy = await env.DB
    .prepare('SELECT payload, rev, updated_at FROM orbit_sync WHERE code_hash = ? AND owner_id IS NULL')
    .bind(key)
    .first();
  if (!legacy) return null;
  try {
    await env.DB
      .prepare('UPDATE orbit_sync SET code_hash = ?, owner_id = ? WHERE code_hash = ? AND owner_id IS NULL')
      .bind(scoped, owner, key)
      .run();
  } catch {
    /* Another device of the same account claimed it first — read it as ours. */
  }
  return legacy;
}

async function findRow(env, owner, key, scoped) {
  const row = await env.DB
    .prepare('SELECT payload, rev, updated_at FROM orbit_sync WHERE code_hash = ? AND owner_id = ?')
    .bind(scoped, owner)
    .first();
  if (row) return row;
  const claimed = await claimLegacyRow(env, owner, key, scoped);
  return claimed;
}

async function handleSync(request, env, user) {
  /* No CORS and no cookie-only trust: the session is checked by the caller, and
     a state-changing call must also come from this origin. JSON bodies force a
     preflight anyway, so a foreign page cannot write. */
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }
  if (!env.DB) return json({ ok: false, error: 'sync_unavailable' }, 503);

  /* Never parse an oversized body: the limit is for the payload, not the request. */
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_PAYLOAD_BYTES + 4000) {
    return json({ ok: false, error: 'too_large' }, 413);
  }

  await ensureSchema(env);

  /* Per-client ceiling first, so junk bodies cannot reach the database freely. */
  const clientIp = request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
  const perClient = await rateHit(env, `ip:${clientIp}`, RATE_IP_LIMIT);
  if (perClient.limited) return rateLimited(perClient.retryAfter);
  await pruneRateRows(env);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  const code = normalizeCode(body && body.code);
  if (!code) return json({ ok: false, error: 'invalid_code' }, 400);

  /* A second ceiling per code keeps a single leaked code from being hammered. */
  const perCode = await rateHit(env, `code:${code}`, RATE_CODE_LIMIT);
  if (perCode.limited) return rateLimited(perCode.retryAfter);

  const owner = user.sub;
  const key = await codeHash(code);
  const scoped = await ownerKey(owner, key);
  const action = body.action;

  if (action === 'pull') {
    /* A record written before payload encryption is returned as it is, so the
       client can read it once and replace it with a sealed copy. */
    const row = await findRow(env, owner, key, scoped);
    if (!row) return json({ ok: true, found: false, rev: 0 });
    let payload = null;
    try { payload = JSON.parse(row.payload); } catch { payload = null; }
    return json({ ok: true, found: true, rev: row.rev, updatedAt: row.updated_at, payload });
  }

  if (action === 'push') {
    const payload = body.payload;
    /* Only sealed envelopes are writable: the API can never be used to store a
       readable snapshot. Older clients are refused and keep their local copy. */
    if (!isEnvelope(payload)) {
      return json({ ok: false, error: 'unencrypted_payload' }, 400);
    }
    const text = JSON.stringify(payload);
    const size = new TextEncoder().encode(text).length;
    if (size > MAX_PAYLOAD_BYTES) return json({ ok: false, error: 'too_large' }, 413);

    const row = await findRow(env, owner, key, scoped);
    const baseRev = Number(body.baseRev) || 0;

    if (row && Number(row.rev) !== baseRev) {
      let current = null;
      try { current = JSON.parse(row.payload); } catch { current = null; }
      return json({ ok: false, conflict: true, rev: row.rev, payload: current });
    }

    const nextRev = (row ? Number(row.rev) : 0) + 1;
    const now = new Date().toISOString();
    await env.DB
      .prepare(
        `INSERT INTO orbit_sync (code_hash, payload, rev, updated_at, size, owner_id)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(code_hash) DO UPDATE SET
           payload = excluded.payload,
           rev = excluded.rev,
           updated_at = excluded.updated_at,
           size = excluded.size,
           owner_id = excluded.owner_id`,
      )
      .bind(scoped, text, nextRev, now, size, owner)
      .run();
    return json({ ok: true, rev: nextRev, updatedAt: now });
  }

  if (action === 'delete') {
    await env.DB.prepare('DELETE FROM orbit_sync WHERE code_hash = ?').bind(scoped).run();
    /* An unclaimed pre-account copy with the same code goes too. */
    await env.DB
      .prepare('DELETE FROM orbit_sync WHERE code_hash = ? AND owner_id IS NULL')
      .bind(key)
      .run();
    return json({ ok: true });
  }

  return json({ ok: false, error: 'unknown_action' }, 400);
}

/* ---------------------------- public landing page ----------------------------
   A visitor without a session sees this instead of the app: a short public
   introduction (what ORBIT is, how privacy and encryption work) and the sign-in
   buttons. No HTML app shell, no script, nothing to cache.

   Two ways in: AuthKit (Google, Apple or a one-time code by email) when it is
   configured, and Freebuff as the alternative that needs no other account. */

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function landingPage(returnTo, accounts = null) {
  const next = String(returnTo || '/');
  const freebuffHref = `/auth/freebuff/signin?returnTo=${escapeAttribute(next)}`;
  const workosHref = accounts && accounts.configured ? accounts.signInHref(next) : '';
  const primaryHref = workosHref || freebuffHref;
  const cta = workosHref
    ? `<a class="cta" href="${escapeAttribute(workosHref)}">Continue with Google, Apple or email</a>
    <p class="note">One-time code by email, no password to remember — or
      <a class="alt" href="${escapeAttribute(freebuffHref)}">continue with Freebuff</a>.</p>`
    : `<a class="cta" href="${escapeAttribute(freebuffHref)}">Sign in with Freebuff</a>
    <p class="note">Free, and it takes a moment. Google, GitHub or Apple through Freebuff.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0b0d10">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" sizes="180x180" href="/icons/icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="ORBIT">
<meta name="description" content="ORBIT is a small, private achievement system: define your own challenges, earn XP for finishing them, and keep everything encrypted on your device.">
<title>ORBIT — Personal Achievement System</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html{color-scheme:dark}
  body{margin:0;min-height:100dvh;padding:28px 20px 48px;background:#0b0d10;color:#e8ecf1;
       font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif}
  .wrap{width:100%;max-width:720px;margin:0 auto}
  .top{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:44px}
  .brand{margin:0;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:#7f8c9c}
  .top a{color:#9aa7b6;font-size:13px;text-decoration:none;border-bottom:1px solid #2b3540;padding-bottom:1px}
  .top a:hover{color:#e8ecf1}
  h1{margin:0 0 14px;font-size:32px;line-height:1.15;font-weight:600;letter-spacing:-.02em;max-width:20ch}
  .lead{margin:0 0 26px;font-size:16px;color:#a6b3c2;max-width:56ch}
  .cta{display:inline-block;padding:13px 22px;border-radius:11px;background:#3b82f6;color:#fff;
       font-weight:600;text-decoration:none}
  .cta:active{transform:translateY(1px)}
  .note{margin:12px 0 0;font-size:13px;color:#7f8c9c}
  .alt{color:#9aa7b6;text-decoration:none;border-bottom:1px solid #2b3540}
  .alt:hover{color:#e8ecf1}
  h2{margin:44px 0 14px;font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:#7f8c9c;font-weight:600}
  .grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));margin:0;padding:0;list-style:none}
  .grid li{padding:16px 16px 18px;border-radius:14px;background:#14181d;border:1px solid #232a33}
  .grid b{display:block;margin-bottom:4px;font-size:14px;font-weight:600}
  .grid span{font-size:13px;color:#8b98a8}
  .privacy{padding:20px 20px 8px;border-radius:16px;background:#14181d;border:1px solid #232a33}
  .privacy p{margin:0 0 14px;font-size:13px;color:#9aa7b6;max-width:60ch}
  .list{margin:0 0 16px;padding:0;list-style:none;font-size:13px;color:#8b98a8}
  .list li{position:relative;margin:0 0 10px;padding-left:18px}
  .list li::before{content:"";position:absolute;left:2px;top:8px;width:5px;height:5px;border-radius:50%;background:#3b82f6}
  .list b{color:#dbe3ec;font-weight:600}
  footer{margin-top:40px;font-size:12px;color:#6d7a8a}
  .legal{margin:14px 0 0;font-size:12px}
  .legal a{color:#7f8c9c;text-decoration:none;border-bottom:1px solid #232a33}
  .legal a:hover{color:#e8ecf1}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <p class="brand">ORBIT</p>
    <a href="${escapeAttribute(primaryHref)}">Sign in</a>
  </div>

  <main>
    <h1>Turn what you finish into progress you can see.</h1>
    <p class="lead">ORBIT is a small, private achievement system for one person: you define the
      challenges that matter to you — school, sport, building things, discipline — earn XP when you
      actually finish them, and watch levels, milestones and one long-term reward move forward.
      No feed, no followers, nobody to perform for.</p>
    ${cta}

    <h2>What you get</h2>
    <ul class="grid">
      <li><b>Challenges &amp; XP</b><span>26 ready-made challenges plus your own, each with a category, difficulty and XP.</span></li>
      <li><b>Statistics</b><span>XP over time, completion rate, and where your effort actually goes.</span></li>
      <li><b>Milestones</b><span>Permanent badges from 250 to 5,000 XP, and one deliberately large reward.</span></li>
    </ul>

    <h2>Privacy &amp; encryption</h2>
    <div class="privacy">
      <p>ORBIT is not a social network and it has nothing to sell. Your progress belongs to you,
        and it is readable only by you.</p>
      <ul class="list">
        <li><b>Your own space.</b> Signing in gives you a private account; nothing you write is
          visible to other visitors. Use Google, Apple, a one-time code by email or Freebuff —
          ORBIT never sees that password.</li>
        <li><b>Encrypted on your device.</b> Everything is sealed with AES-256-GCM under a key
          derived from your master password (PBKDF2-SHA-256). That key stays in memory only.</li>
        <li><b>The server cannot read it.</b> Optional sync stores an encrypted envelope it holds
          no key for: the sync code never leaves your devices, and even the server sees only
          ciphertext and a one-way hash.</li>
        <li><b>No tracking.</b> No analytics, no ads, no third-party scripts, no external fonts —
          one app, one origin.</li>
      </ul>
    </div>
  </main>

  <footer>Sign-in is handled by your provider or by a one-time email code: ORBIT never sees that
    password. If you forget your master password, no one — including the server — can recover
    your encrypted data.
    <p class="legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
  </footer>
</div>
</body>
</html>`;
}

/* ------------------------------ legal pages ------------------------------
   Public, no session needed: someone deciding whether to sign in should be able
   to read what happens to their data first. The contact address is
   configuration (CONTACT_EMAIL); without it the project's tracker is used, so
   the page never shows a placeholder. A plain draft, not legal advice. */

function contactLink(env) {
  const email = String((env && env.CONTACT_EMAIL) || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return `<a href="mailto:${escapeAttribute(email)}">${escapeAttribute(email)}</a>`;
  }
  return '<a href="https://github.com/Giuricx/Orbit.App/issues" rel="noreferrer">the project\u2019s issue tracker</a>';
}

function legalPage(title, body) {
  return html(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#0b0d10">
<title>ORBIT — ${escapeAttribute(title)}</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html{color-scheme:dark}
  body{margin:0;padding:32px 20px 64px;background:#0b0d10;color:#e8ecf1;
       font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif}
  main{max-width:660px;margin:0 auto}
  .brand{margin:0 0 26px;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:#7f8c9c}
  h1{margin:0 0 6px;font-size:26px;letter-spacing:-.01em;font-weight:600}
  .stamp{margin:0 0 26px;font-size:13px;color:#7f8c9c}
  h2{margin:28px 0 8px;font-size:16px;font-weight:600}
  p,li{color:#a6b3c2}
  ul{padding-left:20px;margin:8px 0}
  li{margin:0 0 6px}
  a{color:#7fb0ff}
  .back{display:inline-block;margin-top:34px;font-size:13px;color:#9aa7b6}
</style>
</head>
<body>
<main>
  <p class="brand">ORBIT</p>
  <h1>${escapeAttribute(title)}</h1>
  <p class="stamp">Last updated 6 December 2026</p>
  ${body}
  <a class="back" href="/">Back to ORBIT</a>
</main>
</body>
</html>`);
}

function privacyPage(env) {
  return legalPage('Privacy', `
<h2>What ORBIT is</h2>
<p>ORBIT is a personal achievement tracker. You write your own challenges, mark them complete, and
watch XP, levels and badges add up. It is a personal project, not a company, and it has nothing to
sell.</p>

<h2>What stays on your device</h2>
<p>Every challenge, note and XP total is stored in this browser, encrypted with AES-256-GCM under a
key derived from your master password. That key is never written anywhere and is gone as soon as
the app locks or the page reloads. Nobody can read it without you.</p>

<h2>What reaches the server</h2>
<ul>
  <li><strong>Your account.</strong> When you sign in, the provider (Google, Apple or Freebuff, or a
  one-time email code through WorkOS) tells ORBIT a stable account identifier plus the name and
  email address it holds for you.</li>
  <li><strong>Your synced copy</strong>, only if you turn sync on: an encrypted snapshot, a revision
  number and a timestamp. It is stored by computing infrastructure (Cloudflare) and cannot be
  decrypted by the operator or by Cloudflare.</li>
  <li><strong>Ordinary request data.</strong> The host keeps technical logs — IP address, user agent,
  time — for security and abuse prevention. Sign-in providers keep their own logs, which ORBIT does
  not control.</li>
</ul>

<h2>What ORBIT never collects</h2>
<p>No analytics, no advertising, no third-party scripts, no fonts or images loaded from elsewhere,
no tracking pixels, no profiling. Nobody can be shown what challenges you write.</p>

<h2>Why it is processed</h2>
<p>To provide the service you asked for — your account and, if you enable it, sync — and to keep the
site secure and available.</p>

<h2>How long it stays</h2>
<p>Until you delete it. <em>Delete my data</em> in Settings removes this device\u2019s copy and your
account\u2019s synced snapshot immediately. To remove the account itself, delete it at the sign-in
provider; ORBIT then holds nothing linked to you.</p>

<h2>Cookies</h2>
<p>Two, both strictly necessary and neither used for tracking: a sign-in session cookie (HttpOnly,
up to 7 days) and a 10-minute cookie that protects the sign-in redirect. No consent banner is
needed, because nothing else is stored.</p>

<h2>Your rights</h2>
<p>You can export your data from Settings at any time (readable JSON or an encrypted backup), delete
it, or ask what is held about you: ${contactLink(env)}. In the EU you can also complain to your
local data protection authority.</p>

<h2>Children</h2>
<p>ORBIT is not intended for people under 16.</p>

<h2>Changes</h2>
<p>If this page changes, the date at the top changes with it.</p>`);
}

function termsPage(env) {
  return legalPage('Terms', `
<h2>The service</h2>
<p>ORBIT is provided free, as it is, without warranty of any kind. Keep your own backups now and then
(<em>Encrypted backup</em> or <em>Export backup</em> in Settings): hosting is shared and free, so
availability is best effort and there are usage limits.</p>

<h2>Your account</h2>
<p>You sign in through a provider — Google, Apple, Freebuff, or an email address you control. Keep
that account secure: anything done through your session is treated as done by you.</p>

<h2>Your master password</h2>
<p>Your data is encrypted with a key derived from your master password. There is no reset and no
recovery: if you lose that password, nobody — including the operator — can open the data again.</p>

<h2>Acceptable use</h2>
<p>Do not use ORBIT to break the law, to probe other accounts, or to attack or overload the service.
Requests are rate limited and abusive traffic may be blocked.</p>

<h2>Your content</h2>
<p>What you write is yours. ORBIT claims no rights over it and, by design, cannot read it.</p>

<h2>Ending it</h2>
<p>You can stop at any time and delete your data in Settings. The operator may suspend access if the
service is abused, or retire the project; if that happens, export your data first.</p>

<h2>Liability</h2>
<p>To the extent the law allows, the operator is not liable for lost data, lost XP or interruptions.
Nothing here limits rights the law gives you and that cannot be waived.</p>

<h2>Contact</h2>
<p>Questions, problems or requests: ${contactLink(env)}.</p>`);
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function unauthorized() {
  return new Response('Unauthorized', {
    status: 401,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/* A same-origin path, so the post-sign-in redirect cannot leave the site. */
function safeNext(value) {
  const text = String(value || '');
  if (!text.startsWith('/') || text.startsWith('//') || text.startsWith('/auth/')) return '/';
  return text;
}

/* The manifest and the icons describe ORBIT itself, not the person using it.
   A browser fetches them while a page loads, and a phone fetches them again
   when someone adds the app to the home screen, so they are readable before any
   session exists. Nothing personal is served here, and only reads: the rest of
   the shell stays behind the session. */
function isPublicAsset(pathname) {
  return pathname === '/manifest.webmanifest' || pathname.startsWith('/icons/');
}

/* `auth` is the @freebuff/auth instance. It owns the /auth/freebuff routes and
   the session cookie; this module only asks it who the visitor is. `accounts`
   (WorkOS AuthKit) is optional and, when configured, is asked first: it owns
   /auth/workos/start and /auth/workos/callback and its own session cookie. */
export function createApp(auth, accounts = null) {
  async function getUser(request) {
    if (accounts && accounts.configured) {
      const known = await accounts.getUser(request);
      if (known) return known;
    }
    const user = await auth.getUser(request);
    return user ? { ...user, provider: 'freebuff' } : null;
  }

  async function handle(request, env) {
    const url = new URL(request.url);

    /* Public documents: readable before signing in, and after. */
    if (url.pathname === '/privacy' && request.method === 'GET') return privacyPage(env);
    if (url.pathname === '/terms' && request.method === 'GET') return termsPage(env);

    /* AuthKit sign-in happens with no ORBIT session yet, so it is served first. */
    if (accounts) {
      const answered = await accounts.handle(request);
      if (answered) return answered;
    }

    /* What the account row in Settings displays. The Worker is still the only
       decider of access; this is read-only. */
    if (url.pathname === '/auth/session' && request.method === 'GET') {
      const user = await getUser(request);
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      return json({ ok: true, user: { name: user.name, email: user.email, provider: user.provider } });
    }

    /* Clears ORBIT's own AuthKit session cookie. The Freebuff flow has its own
       sign-out route, which the page uses when that is the active provider. */
    if (url.pathname === '/auth/signout' && request.method === 'POST') {
      const headers = new Headers(JSON_HEADERS);
      if (accounts && accounts.configured) headers.append('set-cookie', accounts.clearCookie());
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    /* Branding: the manifest and the icons, identical for everyone. */
    if ((request.method === 'GET' || request.method === 'HEAD') && isPublicAsset(url.pathname)) {
      return env.ASSETS.fetch(request);
    }

    /* Someone leaving for good: erase every row this account owns. The account
       itself belongs to the sign-in provider; this only touches ORBIT's copy. */
    if (url.pathname === '/api/account' && request.method === 'DELETE') {
      const user = await getUser(request);
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!isSameOriginRequest(request, env.APP_ORIGIN)) {
        return json({ ok: false, error: 'forbidden' }, 403);
      }
      if (!env.DB) return json({ ok: false, error: 'sync_unavailable' }, 503);
      try {
        await ensureSchema(env);
        await env.DB.prepare('DELETE FROM orbit_sync WHERE owner_id = ?').bind(user.sub).run();
      } catch {
        return json({ ok: false, error: 'sync_unavailable' }, 503);
      }
      return json({ ok: true });
    }

    if (url.pathname === '/api/sync') {
      const user = await getUser(request);
      /* No session, no data: the API never decides access from the body. */
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      return handleSync(request, env, user);
    }

    const user = await getUser(request);
    if (!user) {
      /* Navigations get the public introduction and the sign-in buttons,
         everything else a plain 401, so a signed-out visitor learns nothing
         about the app data and caches nothing. */
      if ((request.headers.get('accept') || '').includes('text/html')) {
        return html(landingPage(safeNext(url.pathname + url.search), accounts));
      }
      return unauthorized();
    }

    /* Signed in: the static PWA, with its own headers, untouched. */
    return env.ASSETS.fetch(request);
  }

  let wrapped = null;
  return {
    async fetch(request, env) {
      /* wrap() serves the auth routes and keeps the session fresh; it must see
         every request before the asset or API handling. */
      if (!wrapped) wrapped = auth.wrap(handle);
      const response = await wrapped(request, env);
      return harden(response);
    },
  };
}
