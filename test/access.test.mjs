/* ORBIT — access tests.

   The app is public now, but only for people who sign in: a visitor without a
   session gets the public introduction and never the app, the sync API answers
   401, and the sync space of one account is invisible to another — even with the
   same sync code. These run the real request handler with a stand-in for the
   session (see support/auth.mjs).

   Run with: npm test */

import test from 'node:test';
import assert from 'node:assert/strict';

import { testApp, workerEnv, APP_ORIGIN, NAVIGATION } from './support/auth.mjs';
import { fakeD1, apiCall, sampleState, recordKey } from './support/fake-d1.mjs';
import { deriveKey, sealPayload, syncId } from '../js/sync-crypto.js';

const CODE = 'ABCD-EFGH-JKMN-PQRS';

async function sealed(title, code = CODE) {
  const salt = 'c2FsdHNhbHRzYWx0c2FsdA==';
  const iterations = 210000;
  const key = await deriveKey(code, salt, iterations);
  return sealPayload(sampleState(title), key, { salt, iterations });
}

test('a visitor without a session gets the public introduction, not the app', async () => {
  const { env, assets } = workerEnv();
  const response = await testApp().fetch(
    new Request(`${APP_ORIGIN}/`, { headers: NAVIGATION }),
    env,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(assets.calls, 0, 'the app shell is never served without a session');
  assert.match(html, /Sign in with Freebuff/);
  assert.match(html, /\/auth\/freebuff\/signin\?returnTo=/);
  assert.equal(html.includes('<html>app</html>'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);

  /* The page explains what ORBIT is and how privacy works before any sign-in. */
  assert.match(html, /achievement system/);
  assert.match(html, /Privacy &amp; encryption/);
  assert.match(html, /AES-256-GCM/);
  assert.match(html, /PBKDF2/);
});

test('assets and the sync API are refused without a session', async () => {
  const { env, assets } = workerEnv();

  const asset = await testApp().fetch(new Request(`${APP_ORIGIN}/js/app.js`), env);
  assert.equal(asset.status, 401);
  assert.equal(assets.calls, 0);

  const api = await apiCall(fakeD1(), { action: 'pull', code: await syncId(CODE) }, { user: null });
  assert.equal(api.status, 401);
  assert.deepEqual(api.body, { ok: false, error: 'unauthorized' });
});

test('a signed-in visitor gets the app', async () => {
  const { env, assets } = workerEnv();
  const response = await testApp().fetch(
    new Request(`${APP_ORIGIN}/`, { headers: { ...NAVIGATION, 'x-test-user': 'user-a' } }),
    env,
  );

  assert.equal(response.status, 200);
  assert.equal(assets.calls, 1);
  assert.match(await response.text(), /<html>app<\/html>/);
});

test('the sync API is refused outside this origin', async () => {
  const db = fakeD1();
  const response = await apiCall(
    db,
    { action: 'pull', code: await syncId(CODE) },
    { origin: 'https://evil.test' },
  );
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, { ok: false, error: 'forbidden' });
});

test('the sync API still refuses a foreign origin without a session', async () => {
  const response = await apiCall(
    fakeD1(),
    { action: 'pull', code: await syncId(CODE) },
    { origin: 'https://evil.test', user: null },
  );
  assert.equal(response.status, 401);
});

test('a sealed snapshot survives a round trip, per account', async () => {
  const db = fakeD1();
  const envelope = await sealed('Private plan');

  const pushed = await apiCall(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 });
  assert.equal(pushed.status, 200);
  assert.equal(pushed.body.rev, 1);

  const pulled = await apiCall(db, { action: 'pull', code: await syncId(CODE) });
  assert.equal(pulled.body.found, true);
  assert.equal(JSON.stringify(pulled.body.payload).includes('Private plan'), false);
});

test('two accounts are separate spaces even with the same sync code', async () => {
  const db = fakeD1();
  const envelope = await sealed('Only mine');

  await apiCall(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 }, { user: 'user-a' });

  const other = await apiCall(db, { action: 'pull', code: await syncId(CODE) }, { user: 'user-b' });
  assert.equal(other.body.found, false, 'another account cannot see the record');

  /* And writing there creates its own row instead of touching the first one. */
  await apiCall(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 }, { user: 'user-b' });
  assert.equal(db.syncRows.size, 2);

  const mine = await apiCall(db, { action: 'pull', code: await syncId(CODE) }, { user: 'user-a' });
  assert.equal(mine.body.rev, 1);
});

test('a record written before accounts existed is adopted by its code holder', async () => {
  const db = fakeD1();
  const legacyKey = await recordKey(await syncId(CODE));
  db.syncRows.set(legacyKey, {
    payload: JSON.stringify(sampleState('Written before accounts')),
    rev: 3,
    updated_at: '2026-01-01T00:00:00.000Z',
    owner_id: null,
  });

  const pulled = await apiCall(db, { action: 'pull', code: await syncId(CODE) }, { user: 'user-a' });
  assert.equal(pulled.body.found, true);
  assert.equal(pulled.body.rev, 3);
  assert.equal(db.syncRows.has(legacyKey), false, 'the row is rewritten under the account');

  /* A second account still cannot reach it with the same code. */
  const other = await apiCall(db, { action: 'pull', code: await syncId(CODE) }, { user: 'user-b' });
  assert.equal(other.body.found, false);
});

test('the API only accepts POST', async () => {
  const response = await apiCall(fakeD1(), null, { method: 'GET' });
  assert.equal(response.status, 405);
});

const ENVELOPE = {
  v: 1, kind: 'sync',
  kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 210000, salt: 'c2FsdHNhbHRzYWx0c2FsdA==' },
  cipher: { name: 'AES-GCM', iv: 'AAAAAAAAAAAAAAAA' },
  data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
};

function accountDelete(db, { user = 'user-a', origin = APP_ORIGIN } = {}) {
  const headers = { origin };
  if (user) headers['x-test-user'] = user;
  return testApp().fetch(
    new Request(`${APP_ORIGIN}/api/account`, { method: 'DELETE', headers }),
    { DB: db, APP_ORIGIN, ASSETS: { fetch: () => new Response('asset') } },
  );
}

test('deleting my data erases my rows and nobody else’s', async () => {
  const db = fakeD1();
  await apiCall(db, { action: 'push', code: await syncId(CODE), payload: ENVELOPE, baseRev: 0 }, { user: 'user-a' });
  await apiCall(db, { action: 'push', code: await syncId(CODE), payload: ENVELOPE, baseRev: 0 }, { user: 'user-b' });
  assert.equal(db.syncRows.size, 2);

  const response = await accountDelete(db);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });

  assert.equal(db.syncRows.size, 1, 'the other account keeps its copy');
  assert.equal([...db.syncRows.values()][0].owner_id, 'user-b');
});

test('deleting needs a session and must come from this site', async () => {
  const db = fakeD1();
  await apiCall(db, { action: 'push', code: await syncId(CODE), payload: ENVELOPE, baseRev: 0 });

  const anonymous = await accountDelete(db, { user: null });
  assert.equal(anonymous.status, 401);
  assert.equal(db.syncRows.size, 1, 'nothing is deleted without a session');

  const foreign = await accountDelete(db, { origin: 'https://evil.test' });
  assert.equal(foreign.status, 403);
  assert.equal(db.syncRows.size, 1);
});

test('privacy and terms are readable before signing in', async () => {
  const { env, assets } = workerEnv();
  const privacy = await testApp().fetch(new Request(`${APP_ORIGIN}/privacy`, { headers: NAVIGATION }), env);
  const privacyHtml = await privacy.text();
  assert.equal(privacy.status, 200);
  assert.match(privacyHtml, /AES-256-GCM/);
  assert.match(privacyHtml, /Delete my data/);
  assert.equal(privacy.headers.get('cache-control'), 'no-store');

  const terms = await testApp().fetch(new Request(`${APP_ORIGIN}/terms`, { headers: NAVIGATION }), env);
  assert.equal(terms.status, 200);
  assert.match(await terms.text(), /master password/);

  /* And the landing page points at them. */
  const landing = await testApp().fetch(new Request(`${APP_ORIGIN}/`, { headers: NAVIGATION }), env);
  const landingHtml = await landing.text();
  assert.match(landingHtml, /href="\/privacy"/);
  assert.match(landingHtml, /href="\/terms"/);
  assert.equal(assets.calls, 0);
});

test('the manifest and the icons are readable before signing in', async () => {
  const { env, assets } = workerEnv();

  const manifest = await testApp().fetch(new Request(`${APP_ORIGIN}/manifest.webmanifest`), env);
  assert.equal(manifest.status, 200);
  assert.equal(assets.calls, 1, 'served as a static file, not by the app');

  const icon = await testApp().fetch(new Request(`${APP_ORIGIN}/icons/icon-180.png`), env);
  assert.equal(icon.status, 200);
  assert.equal(assets.calls, 2);

  /* Reads only: the same paths cannot be used to write anything. */
  const post = await testApp().fetch(
    new Request(`${APP_ORIGIN}/manifest.webmanifest`, { method: 'POST' }),
    env,
  );
  assert.equal(post.status, 401);
  assert.equal(assets.calls, 2);

  /* The rest of the shell is still behind the session. */
  const appJs = await testApp().fetch(new Request(`${APP_ORIGIN}/js/app.js`), env);
  assert.equal(appJs.status, 401);
  assert.equal(assets.calls, 2);
});

test('the landing page can be added to the home screen', async () => {
  const { env } = workerEnv();
  const response = await testApp().fetch(new Request(`${APP_ORIGIN}/`, { headers: NAVIGATION }), env);
  const html = await response.text();

  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/icons\/icon-180\.png"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="ORBIT"/);
});
