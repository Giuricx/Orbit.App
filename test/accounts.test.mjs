/* ORBIT — AuthKit account tests.

   These exercise the real request handler with the WorkOS endpoints replaced by
   a stand-in fetch: the authorization URL, the code exchange and the profile it
   returns. What is real is everything ORBIT owns — the PKCE pair, the sealed
   state cookie, the signed session cookie, and the handler's decision about who
   may see the app and whose sync space a request reaches.

   Run with: npm test */

import test from 'node:test';
import assert from 'node:assert/strict';

import { testApp, testAuth, workerEnv, APP_ORIGIN, NAVIGATION } from './support/auth.mjs';
import { fakeD1 } from './support/fake-d1.mjs';
import { syncId } from '../js/sync-crypto.js';
import { createAccounts } from '../worker/accounts.js';
import { createApp } from '../worker/app.js';

const SECRET = 'test-session-secret-not-a-real-one';
const CLIENT = 'client_01TEST';
const CODE = 'ABCD-EFGH-JKMN-PQRS';

/* Remembers every call to WorkOS so the tests can inspect what was sent. */
function stubWorkos(user = { id: 'user_01TEST', email: 'ada@example.com', first_name: 'Ada', last_name: 'Lovelace' }) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    if (url.includes('/user_management/authorize')) {
      /* WorkOS answers with the AuthKit URL to visit, state included, so the
         callback can carry it back. */
      const state = new URL(url).searchParams.get('state') || '';
      return Response.json({ url: `https://orbit-test.authkit.app/sign-in?state=${encodeURIComponent(state)}` });
    }
    if (url.includes('/user_management/authenticate')) {
      return Response.json({ user, access_token: 'discarded', refresh_token: 'discarded' });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  return {
    calls,
    setUser(next) { user = next; },
    restore() { globalThis.fetch = original; },
  };
}

function accountsConfig(overrides = {}) {
  return createAccounts({
    clientId: CLIENT,
    secret: SECRET,
    appOrigin: APP_ORIGIN,
    ...overrides,
  });
}

function cookiesOf(response) {
  return response.headers.getSetCookie();
}

function cookieValue(list, name) {
  const match = list.find((entry) => entry.startsWith(`${name}=`));
  if (!match) return null;
  return { pair: match.split(';')[0], attributes: match };
}

async function startSignIn(accounts) {
  const response = await testApp(accounts).fetch(
    new Request(`${APP_ORIGIN}/auth/workos/start?returnTo=%2Fsettings`, { headers: NAVIGATION }),
    workerEnv().env,
  );
  const jars = cookiesOf(response);
  const pending = cookieValue(jars, 'orbit_oauth');
  const location = response.headers.get('location');
  const state = new URL(location || 'https://x.test').searchParams.get('state');
  return { response, pending, state, location };
}

async function signIn(accounts, returnTo = '/settings') {
  const start = await startSignIn(accounts);
  const response = await testApp(accounts).fetch(
    new Request(`${APP_ORIGIN}/auth/workos/callback?code=auth-code&state=${encodeURIComponent(start.state)}`, {
      headers: { ...NAVIGATION, cookie: start.pending.pair },
    }),
    workerEnv().env,
  );
  return { start, response, session: cookieValue(cookiesOf(response), 'orbit_session') };
}

test('start sends the browser to AuthKit with PKCE and a sealed state cookie', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const { response, pending, location, state } = await startSignIn(accounts);

    assert.equal(response.status, 303);
    assert.match(location, /^https:\/\/orbit-test\.authkit\.app\/sign-in\?state=/);

    /* What ORBIT asked WorkOS for. */
    const authorize = new URL(stub.calls[0].url);
    assert.equal(authorize.searchParams.get('client_id'), CLIENT);
    assert.equal(authorize.searchParams.get('provider'), 'authkit');
    assert.equal(authorize.searchParams.get('redirect_uri'), `${APP_ORIGIN}/auth/workos/callback`);
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.match(authorize.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    assert.equal(state, authorize.searchParams.get('state'));

    /* The state and verifier are sealed in an HttpOnly, short-lived cookie. */
    assert.ok(pending, 'a pending cookie is set');
    assert.match(pending.attributes, /HttpOnly/);
    assert.match(pending.attributes, /SameSite=Lax/);
    assert.match(pending.attributes, /Max-Age=600/);
    assert.match(pending.attributes, /Secure/);
    assert.equal(cookiesOf(response).some((c) => c.startsWith('orbit_session=')), false);
  } finally {
    stub.restore();
  }
});

test('the callback exchanges the code and mints a session, then the app opens', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const { start, response, session } = await signIn(accounts);

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/settings');
    assert.ok(session, 'a session cookie is set');
    assert.match(session.attributes, /HttpOnly/);
    assert.match(session.attributes, /Secure/);
    assert.match(session.attributes, /SameSite=Lax/);
    assert.match(session.attributes, /Max-Age=604800/);

    /* The exchange used the verifier whose hash was sent at the start. */
    const exchange = stub.calls.find((c) => c.url.includes('/user_management/authenticate'));
    const body = JSON.parse(exchange.init.body);
    assert.equal(body.client_id, CLIENT);
    assert.equal(body.grant_type, 'authorization_code');
    assert.equal(body.code, 'auth-code');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.code_verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const authorize = new URL(stub.calls[0].url);
    assert.equal(challenge, authorize.searchParams.get('code_challenge'));
    assert.ok(start.state, 'the state came back from AuthKit');

    /* No WorkOS token is kept in the cookie: only the account and a name. */
    const payload = JSON.parse(Buffer.from(session.pair.split('=')[1].split('.')[1], 'base64url').toString());
    assert.equal(payload.u, 'user_01TEST');
    assert.equal(payload.access_token, undefined);
    assert.equal(payload.refresh_token, undefined);

    const { env, assets } = workerEnv();
    const app = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/`, { headers: { ...NAVIGATION, cookie: session.pair } }),
      env,
    );
    assert.equal(app.status, 200);
    assert.equal(assets.calls, 1);
    assert.match(await app.text(), /<html>app<\/html>/);
  } finally {
    stub.restore();
  }
});

test('a callback with a foreign state is refused and mints nothing', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const start = await startSignIn(accounts);

    const response = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/auth/workos/callback?code=attacker-code&state=not-the-state`, {
        headers: { ...NAVIGATION, cookie: start.pending.pair },
      }),
      workerEnv().env,
    );
    assert.equal(response.status, 400);
    assert.equal(cookieValue(cookiesOf(response), 'orbit_session'), null);
    assert.equal(stub.calls.length, 1, 'the code is never exchanged');
  } finally {
    stub.restore();
  }
});

test('a callback without the pending cookie is refused', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const response = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/auth/workos/callback?code=stolen&state=stolen`, { headers: NAVIGATION }),
      workerEnv().env,
    );
    assert.equal(response.status, 400);
    assert.equal(cookieValue(cookiesOf(response), 'orbit_session'), null);
  } finally {
    stub.restore();
  }
});

test('a tampered session cookie opens nothing', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const { session } = await signIn(accounts);

    const flipped = `${session.pair.slice(0, -1)}${session.pair.endsWith('A') ? 'B' : 'A'}`;
    const { env, assets } = workerEnv();
    const response = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/js/app.js`, { headers: { cookie: flipped } }),
      env,
    );
    assert.equal(response.status, 401);
    assert.equal(assets.calls, 0);

    /* And a cookie signed with another secret is not a session either. */
    const other = accountsConfig({ secret: 'another-secret-entirely' });
    const forged = await signIn(other);
    const rejected = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/js/app.js`, { headers: { cookie: forged.session.pair } }),
      env,
    );
    assert.equal(rejected.status, 401);
  } finally {
    stub.restore();
  }
});

test('the account row can read who is signed in', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const { session } = await signIn(accounts);

    const response = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/auth/session`, { headers: { cookie: session.pair } }),
      workerEnv().env,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      user: { name: 'Ada Lovelace', email: 'ada@example.com', provider: 'workos' },
    });
  } finally {
    stub.restore();
  }
});

test('signing out clears the session cookie', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const { session } = await signIn(accounts);

    const response = await testApp(accounts).fetch(
      new Request(`${APP_ORIGIN}/auth/signout`, {
        method: 'POST',
        headers: { cookie: session.pair, origin: APP_ORIGIN },
      }),
      workerEnv().env,
    );
    assert.equal(response.status, 200);
    const cleared = cookieValue(cookiesOf(response), 'orbit_session');
    assert.ok(cleared);
    assert.match(cleared.attributes, /Max-Age=0/);
  } finally {
    stub.restore();
  }
});

test('two AuthKit accounts reach two separate sync spaces', async () => {
  const stub = stubWorkos();
  try {
    const accounts = accountsConfig();
    const db = fakeD1();
    const env = { DB: db, APP_ORIGIN, ASSETS: { fetch: () => new Response('asset') } };
    const app = createApp(testAuth(), accounts);

    const call = (session, body) => app.fetch(
      new Request(`${APP_ORIGIN}/api/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: APP_ORIGIN, cookie: session },
        body: JSON.stringify(body),
      }),
      env,
    );

    const first = await signIn(accounts);
    const pushed = await call(first.session.pair, {
      action: 'push',
      code: await syncId(CODE),
      payload: {
        v: 1, kind: 'sync',
        kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 210000, salt: 'c2FsdHNhbHRzYWx0c2FsdA==' },
        cipher: { name: 'AES-GCM', iv: 'AAAAAAAAAAAAAAAA' },
        data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      },
      baseRev: 0,
    });
    assert.equal(pushed.status, 200);

    const mine = await call(first.session.pair, { action: 'pull', code: await syncId(CODE) });
    assert.equal((await mine.json()).found, true);

    stub.setUser({ id: 'user_02OTHER', email: 'someone@example.com', first_name: 'Someone' });
    const second = await signIn(accounts);
    const theirs = await call(second.session.pair, { action: 'pull', code: await syncId(CODE) });
    assert.equal((await theirs.json()).found, false);
  } finally {
    stub.restore();
  }
});

test('a deployment without AuthKit offers only Freebuff', async () => {
  const unconfigured = createAccounts({});
  assert.equal(unconfigured.configured, false);

  const response = await testApp(unconfigured).fetch(
    new Request(`${APP_ORIGIN}/`, { headers: NAVIGATION }),
    workerEnv().env,
  );
  const html = await response.text();
  assert.match(html, /Sign in with Freebuff/);
  assert.equal(html.includes('Continue with Google, Apple or email'), false);

  const start = await testApp(unconfigured).fetch(
    new Request(`${APP_ORIGIN}/auth/workos/start`, { headers: NAVIGATION }),
    workerEnv().env,
  );
  assert.equal(start.status, 503);
});

test('the configured deployment offers both ways in', async () => {
  const accounts = accountsConfig();
  const response = await testApp(accounts).fetch(
    new Request(`${APP_ORIGIN}/`, { headers: NAVIGATION }),
    workerEnv().env,
  );
  const html = await response.text();
  assert.match(html, /Continue with Google, Apple or email/);
  assert.match(html, /\/auth\/workos\/start\?returnTo=/);
  assert.match(html, /continue with Freebuff/);
  assert.match(html, /\/auth\/freebuff\/signin\?returnTo=/);
  assert.match(html, /one-time code by email/i);
});
