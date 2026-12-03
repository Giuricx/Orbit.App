/* ORBIT — static asset worker plus the optional cross-device sync API.
   The app itself is fully client-side; sync is an opt-in key/value snapshot
   store backed by D1, reachable from any device with the sync code. */

const MAX_PAYLOAD_BYTES = 300000;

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
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.challenges)) {
      return json({ ok: false, error: 'invalid_payload' }, 400);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/sync') return harden(await handleSync(request, env, url));
    return harden(await env.ASSETS.fetch(request));
  },
};
