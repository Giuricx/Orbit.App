/* ORBIT — accounts without Freebuff: WorkOS AuthKit.

   AuthKit hosts the sign-in page (Google, Sign in with Apple and a one-time code
   sent by email) and sends those emails itself. This project therefore holds no
   client secret and no session secret from WorkOS, and the browser never runs
   third-party script: it only follows a redirect to AuthKit and back.

   The flow is the standard OAuth 2.0 authorization code with PKCE, because a
   client with no secret must prove it started the flow:

     GET  /auth/workos/start     -> 303 to AuthKit, with state + verifier sealed
                                     in a short-lived cookie
     GET  /auth/workos/callback  -> exchanges the code for the user profile and
                                     mints ORBIT's own session cookie

   The WorkOS access and refresh tokens are deliberately dropped. A request only
   needs to know who the visitor is, and a signed cookie saying so (HMAC-SHA-256
   with ORBIT_SESSION_SECRET) is far less to leak than a token store. Signing out
   clears the cookie; the account itself stays signed in at AuthKit, exactly like
   any other site.

   Without WORKOS_CLIENT_ID or ORBIT_SESSION_SECRET this module reports itself as
   unconfigured: no button is shown and no session can be minted. */

const SESSION_COOKIE = 'orbit_session';
const PENDING_COOKIE = 'orbit_oauth';
/* A week: long enough not to be annoying, short enough that a device left behind
   stops being a way in on its own. Not a bank — the vault password still guards
   the data itself. */
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const PENDING_TTL_SECONDS = 600;
const DEFAULT_API_BASE = 'https://api.workos.com';
const SESSION_VERSION = 'v1';

const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text) {
  const padded = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function text(value) {
  return encoder.encode(String(value));
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

/* Length-independent comparison: a mismatched signature and a nearly matching
   one take the same time to reject. */
function sameString(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

function readCookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const piece = part.trim();
    const eq = piece.indexOf('=');
    if (eq > 0 && piece.slice(0, eq) === name) return piece.slice(eq + 1);
  }
  return '';
}

function cookie(name, value, { maxAge, secure }) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/* A same-origin path, so a crafted returnTo cannot send a visitor elsewhere. */
function safeReturnTo(value) {
  const candidate = String(value || '');
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/auth/')) return '/';
  return candidate.slice(0, 512);
}

function displayName(user) {
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || String(user.email || 'Signed in');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/* One small page for failures: no app data, nothing cached, one way back. */
function messagePage(status, title, body) {
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0b0d10">
<title>ORBIT — ${escapeHtml(title)}</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html{color-scheme:dark}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#0b0d10;color:#e8ecf1;
       font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif}
  .card{width:100%;max-width:400px;padding:28px 24px;border-radius:16px;background:#14181d;border:1px solid #232a33}
  h1{margin:0 0 10px;font-size:19px;font-weight:600}
  p{margin:0 0 18px;color:#9aa7b6;font-size:14px}
  a{color:#7fb0ff}
</style>
</head>
<body>
<main class="card">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(body)}</p>
  <a href="/">Back to ORBIT</a>
</main>
</body>
</html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/* `clientId`, `secret` and `appOrigin` come from configuration, never from the
   request. `apiBase` and `fetchImpl` exist so the exchange can run against a
   stand-in in the tests. */
export function createAccounts({
  clientId,
  secret,
  appOrigin,
  apiBase = DEFAULT_API_BASE,
  fetchImpl = null,
} = {}) {
  const configured = Boolean(clientId && secret && appOrigin);
  const secureCookies = /^https:/i.test(String(appOrigin || ''));
  const redirectUri = `${appOrigin}/auth/workos/callback`;
  const call = typeof fetchImpl === 'function' ? fetchImpl : (url, init) => fetch(url, init);

  let keyPromise = null;
  function signingKey() {
    if (!keyPromise) {
      keyPromise = crypto.subtle.importKey('raw', text(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    }
    return keyPromise;
  }

  async function seal(payload) {
    const data = `${SESSION_VERSION}.${base64url(text(JSON.stringify(payload)))}`;
    const signature = await crypto.subtle.sign('HMAC', await signingKey(), text(data));
    return `${data}.${base64url(signature)}`;
  }

  async function open(token) {
    const value = String(token || '');
    const parts = value.split('.');
    if (parts.length !== 3 || parts[0] !== SESSION_VERSION) return null;
    const data = `${parts[0]}.${parts[1]}`;
    const signature = await crypto.subtle.sign('HMAC', await signingKey(), text(data));
    if (!sameString(parts[2], base64url(signature))) return null;
    let payload = null;
    try {
      payload = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1])));
    } catch {
      return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds()) return null;
    return payload;
  }

  /* Who is making this request, or null. Never throws: a broken cookie is a
     visitor with no session. */
  async function getUser(request) {
    if (!configured) return null;
    const raw = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
    if (!raw) return null;
    let session = null;
    try {
      session = await open(raw);
    } catch {
      return null;
    }
    if (!session || typeof session.u !== 'string' || !session.u) return null;
    return {
      /* The prefix keeps a WorkOS account and a Freebuff account from ever
         sharing a sync row by accident. */
      sub: `workos:${session.u}`,
      id: session.u,
      name: typeof session.n === 'string' && session.n ? session.n : 'Signed in',
      email: typeof session.e === 'string' ? session.e : '',
      provider: 'workos',
    };
  }

  function signInHref(returnTo = '/') {
    return `/auth/workos/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
  }

  function clearCookie() {
    return cookie(SESSION_COOKIE, '', { maxAge: 0, secure: secureCookies });
  }

  async function start(url) {
    if (!configured) {
      return messagePage(503, 'Sign-in is not set up yet', 'This ORBIT deployment has no WorkOS client configured.');
    }
    const returnTo = safeReturnTo(url.searchParams.get('returnTo'));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64url(await crypto.subtle.digest('SHA-256', text(verifier)));
    const state = base64url(crypto.getRandomValues(new Uint8Array(16)));

    const authorize = new URL(`${apiBase}/user_management/authorize`);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', redirectUri);
    authorize.searchParams.set('provider', 'authkit');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');

    /* WorkOS answers with the URL to send the browser to. Asking for it here
       keeps the AuthKit domain out of this project's configuration. */
    let target = '';
    try {
      const response = await call(authorize.toString(), {
        headers: { accept: 'application/json' },
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        target = response.headers.get('location') || '';
      } else {
        const body = await response.json().catch(() => null);
        target = body && typeof body.url === 'string' ? body.url : '';
      }
    } catch {
      target = '';
    }
    if (!/^https:\/\//i.test(target)) {
      return messagePage(502, 'Sign-in is unavailable', 'AuthKit did not answer. Please try again in a moment.');
    }

    const pending = await seal({ s: state, v: verifier, r: returnTo, exp: nowSeconds() + PENDING_TTL_SECONDS });
    const headers = new Headers();
    headers.set('location', target);
    headers.append('set-cookie', cookie(PENDING_COOKIE, pending, { maxAge: PENDING_TTL_SECONDS, secure: secureCookies }));
    return new Response(null, { status: 303, headers });
  }

  async function callback(request, url) {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (url.searchParams.get('error')) {
      return messagePage(401, 'Sign-in was cancelled', 'No account was signed in. You can try again whenever you like.');
    }
    if (!configured || !state || !code) {
      return messagePage(400, 'Sign-in link is incomplete', 'Start again from the ORBIT sign-in page.');
    }

    /* The state and the PKCE verifier travel in a sealed cookie set by /start:
       a callback from another browser, or replayed, cannot match it. */
    const raw = readCookie(request.headers.get('cookie'), PENDING_COOKIE);
    const pending = raw ? await open(raw).catch(() => null) : null;
    if (!pending || !sameString(state, pending.s) || typeof pending.v !== 'string') {
      return messagePage(400, 'Sign-in expired', 'That sign-in took too long or started somewhere else. Please try again.');
    }

    let user = null;
    try {
      const response = await call(`${apiBase}/user_management/authenticate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          grant_type: 'authorization_code',
          code,
          code_verifier: pending.v,
        }),
      });
      if (response.ok) {
        const body = await response.json().catch(() => null);
        user = body && body.user ? body.user : null;
      }
    } catch {
      user = null;
    }

    if (!user || typeof user.id !== 'string' || !user.id) {
      return messagePage(502, 'Sign-in could not be completed', 'The account was not confirmed. Please try again.');
    }

    const session = await seal({
      u: user.id,
      n: displayName(user),
      e: String(user.email || ''),
      exp: nowSeconds() + SESSION_TTL_SECONDS,
    });

    const headers = new Headers();
    headers.set('location', safeReturnTo(pending.r));
    headers.append('set-cookie', cookie(SESSION_COOKIE, session, { maxAge: SESSION_TTL_SECONDS, secure: secureCookies }));
    headers.append('set-cookie', cookie(PENDING_COOKIE, '', { maxAge: 0, secure: secureCookies }));
    return new Response(null, { status: 303, headers });
  }

  /* Returns a response for the routes this module owns, or null so the caller
     can carry on with the app. */
  async function handle(request) {
    const url = new URL(request.url);
    if (url.pathname === '/auth/workos/start' && request.method === 'GET') return start(url);
    if (url.pathname === '/auth/workos/callback' && request.method === 'GET') return callback(request, url);
    return null;
  }

  return {
    configured,
    provider: 'workos',
    getUser,
    signInHref,
    clearCookie,
    handle,
  };
}
