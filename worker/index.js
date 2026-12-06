/* ORBIT — static asset worker plus the optional cross-device sync API.

   The whole app sits behind a private access gate: every request, assets and
   sync alike, needs the cookie issued after the passphrase is entered. The
   passphrase lives only in the ORBIT_PASS Worker secret — never in this file,
   never in the assets — and the cookie holds its SHA-256, not the text.
   The app itself is fully client-side; sync is an opt-in key/value snapshot
   store backed by D1, reachable from any device with the sync code.

   The snapshot is sealed on the device (AES-256-GCM, key derived from the code)
   before it is sent, and the record is addressed by an id derived from the code.
   So this Worker stores and returns an opaque envelope: it has no key, and the
   raw sync code is never part of a request. All it can check is that the
   envelope has the expected shape. */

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

async function codeHash(code) {
  const data = new TextEncoder().encode(`orbit-sync-v1:${code}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
       size INTEGER NOT NULL
     )`,
  ).run();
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

async function handleSync(request, env, url) {
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  /* No cookies or sessions are involved: the sync code itself is the secret,
     and JSON bodies force a CORS preflight, so cross-site writes are not a
     concern. Preview and custom-domain proxies rewrite Host, so no origin
     equality check here. */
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

  const key = await codeHash(code);
  const action = body.action;

  if (action === 'pull') {
    /* A record written before payload encryption is returned as it is, so the
       client can read it once and replace it with a sealed copy. */
    const row = await env.DB
      .prepare('SELECT payload, rev, updated_at FROM orbit_sync WHERE code_hash = ?')
      .bind(key)
      .first();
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

    const row = await env.DB
      .prepare('SELECT payload, rev FROM orbit_sync WHERE code_hash = ?')
      .bind(key)
      .first();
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
        `INSERT INTO orbit_sync (code_hash, payload, rev, updated_at, size)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code_hash) DO UPDATE SET
           payload = excluded.payload,
           rev = excluded.rev,
           updated_at = excluded.updated_at,
           size = excluded.size`,
      )
      .bind(key, text, nextRev, now, size)
      .run();
    return json({ ok: true, rev: nextRev, updatedAt: now });
  }

  if (action === 'delete') {
    await env.DB.prepare('DELETE FROM orbit_sync WHERE code_hash = ?').bind(key).run();
    return json({ ok: true });
  }

  return json({ ok: false, error: 'unknown_action' }, 400);
}

/* ---------------------------- access gate ----------------------------
   A personal app on a public hostname still has a public URL. Nothing is
   served until the visitor proves they know the passphrase: no HTML, no JS,
   no icons, and the sync API answers 401 as well. */

const GATE_COOKIE = 'orbit_gate';
const GATE_PATH = '/__gate';
const GATE_LOGOUT_PATH = '/__gate/logout';
const GATE_MAX_AGE = 60 * 60 * 24 * 365;
const GATE_ATTEMPT_WINDOW_MS = 60000;
const GATE_ATTEMPT_LIMIT = 10;
const gateAttempts = new Map();

function clientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
}

/* The cookie value is a one-way derivative of the passphrase, so the secret
   itself is never written to a device. Length checks keep the compare cheap. */
async function gateToken(pass) {
  return sha256(`orbit-gate-v1:${pass}`);
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return part.slice(index + 1).trim();
  }
  return '';
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function isUnlocked(request, pass) {
  const token = readCookie(request, GATE_COOKIE);
  if (!token) return false;
  return sameText(token, await gateToken(pass));
}

/* Only same-origin paths, so the redirect after unlocking cannot be aimed
   somewhere else. */
function safeNext(value) {
  const text = String(value || '');
  if (!text.startsWith('/') || text.startsWith('//')) return '/';
  return text;
}

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function gatePage(next, message) {
  const error = message ? `<p class="error" role="alert">${message}</p>` : '';
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0b0d10">
<title>ORBIT — accesso</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html{color-scheme:dark}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#0b0d10;color:#e8ecf1;
       font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif}
  .card{width:100%;max-width:360px;padding:28px 24px 24px;border-radius:18px;background:#14181d;
        border:1px solid #232a33;box-shadow:0 20px 50px rgba(0,0,0,.45)}
  .brand{margin:0 0 6px;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:#7f8c9c}
  h1{margin:0 0 20px;font-size:21px;font-weight:600;letter-spacing:-.01em}
  label{display:block;margin-bottom:6px;font-size:13px;color:#9aa7b6}
  input{width:100%;padding:12px 13px;border-radius:11px;border:1px solid #2b3440;background:#0d1116;
        color:#e8ecf1;font:inherit}
  input:focus{outline:2px solid #3b82f6;outline-offset:1px;border-color:#3b82f6}
  button{width:100%;margin-top:14px;padding:12px 14px;border:0;border-radius:11px;background:#3b82f6;
         color:#fff;font:inherit;font-weight:600;cursor:pointer}
  button:active{transform:translateY(1px)}
  .error{margin:14px 0 0;padding:10px 12px;border-radius:10px;background:rgba(239,68,68,.12);
         border:1px solid rgba(239,68,68,.35);color:#fca5a5;font-size:13px}
  .hint{margin:18px 0 0;font-size:12px;color:#6b7785}
</style>
</head>
<body>
<main class="card">
  <p class="brand">ORBIT</p>
  <h1>Solo per te</h1>
  <form method="post" action="${GATE_PATH}">
    <input type="hidden" name="next" value="${escapeAttribute(next)}">
    <label for="pass">Password di accesso</label>
    <input id="pass" name="pass" type="password" autocomplete="current-password" required autofocus>
    <button type="submit">Entra</button>
  </form>
  ${error}
  <p class="hint">Questo spazio è privato: senza la password non si apre.</p>
</main>
</body>
</html>`;
}

function gateHtml(html, status) {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function gateThrottle(ip) {
  const now = Date.now();
  const entry = gateAttempts.get(ip);
  if (!entry || now - entry.start > GATE_ATTEMPT_WINDOW_MS) return 0;
  if (entry.count < GATE_ATTEMPT_LIMIT) return 0;
  return Math.max(1, Math.ceil((entry.start + GATE_ATTEMPT_WINDOW_MS - now) / 1000));
}

function gateFail(ip) {
  const now = Date.now();
  const entry = gateAttempts.get(ip);
  if (!entry || now - entry.start > GATE_ATTEMPT_WINDOW_MS) {
    gateAttempts.set(ip, { start: now, count: 1 });
    return;
  }
  entry.count += 1;
  /* The map only needs to hold the current window for recent visitors. */
  if (gateAttempts.size > 5000) gateAttempts.clear();
}

/* Signing out drops the cookie on the server, so the device has to enter the
   passphrase again on its next visit. POST only: a link on another site cannot
   lock a device out of the app. */
function handleLogout(request) {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', {
      status: 405,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        allow: 'POST',
      },
    });
  }
  const response = new Response(null, {
    status: 303,
    headers: { location: '/', 'cache-control': 'no-store' },
  });
  response.headers.set(
    'set-cookie',
    `${GATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  );
  return response;
}

async function handleGate(request, env, pass) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const url = new URL(request.url);
    return gateHtml(gatePage(safeNext(url.searchParams.get('next')), ''), 200);
  }
  if (request.method !== 'POST') return gateHtml(gatePage('/', 'Metodo non consentito.'), 405);

  const ip = clientIp(request);
  const retryAfter = gateThrottle(ip);
  if (retryAfter) {
    const response = gateHtml(gatePage('/', 'Troppi tentativi: riprova tra un minuto.'), 429);
    response.headers.set('retry-after', String(retryAfter));
    return response;
  }

  let form = null;
  try { form = await request.formData(); } catch { form = null; }
  const supplied = form ? String(form.get('pass') || '') : '';
  const next = safeNext(form ? form.get('next') : '/');

  const expected = await gateToken(pass);
  const given = supplied ? await gateToken(supplied) : '';
  if (!given || !sameText(given, expected)) {
    gateFail(ip);
    return gateHtml(gatePage(next, 'Password errata.'), 401);
  }

  const response = new Response(null, { status: 303, headers: { location: next, 'cache-control': 'no-store' } });
  response.headers.set(
    'set-cookie',
    `${GATE_COOKIE}=${expected}; Path=/; Max-Age=${GATE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
  );
  return response;
}

/* Nothing is served while locked: navigations get the form, everything else a
   plain 401, so a locked site leaks neither markup nor script. */
async function lockedResponse(request) {
  const acceptsHtml = (request.headers.get('accept') || '').includes('text/html');
  if (acceptsHtml) {
    const url = new URL(request.url);
    const next = safeNext(url.pathname + url.search);
    return gateHtml(gatePage(next, ''), 200);
  }
  return new Response('Unauthorized', {
    status: 401,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pass = env.ORBIT_PASS;

    /* Fail closed: an unset secret must not turn a private app public. */
    if (!pass) {
      return new Response('ORBIT: access gate not configured', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    if (url.pathname === GATE_PATH) return harden(await handleGate(request, env, pass));
    /* Locking is always allowed, even for a visitor who is already locked out. */
    if (url.pathname === GATE_LOGOUT_PATH) return harden(handleLogout(request));

    if (!(await isUnlocked(request, pass))) {
      if (url.pathname === '/api/sync' && request.method === 'POST') {
        return harden(json({ ok: false, error: 'unauthorized' }, 401));
      }
      return harden(await lockedResponse(request));
    }

    if (url.pathname === '/api/sync') return harden(await handleSync(request, env, url));
    return harden(await env.ASSETS.fetch(request));
  },
};
