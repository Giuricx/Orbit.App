/* ORBIT — access gate tests.

   The deployed app is private: nothing is served before the passphrase is
   entered. These run the real Worker handler to check that a locked visitor
   gets the form and not the app, that a wrong password is refused, that the
   right one issues the cookie, and that an unset secret fails closed.

   Run with: npm test */

import test from 'node:test';
import assert from 'node:assert/strict';

import worker from '../worker/index.js';
import { TEST_PASS, gateCookie } from './support/gate.mjs';

function env(overrides = {}) {
  const assets = { calls: 0 };
  const workerEnv = {
    ORBIT_PASS: TEST_PASS,
    ASSETS: {
      fetch: () => {
        assets.calls += 1;
        return new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } });
      },
    },
    ...overrides,
  };
  return { workerEnv, assets };
}

const NAVIGATION = { accept: 'text/html,application/xhtml+xml' };

test('a visitor without the cookie gets the unlock form, not the app', async () => {
  const { workerEnv, assets } = env();
  const response = await worker.fetch(
    new Request('https://orbit.test/', { headers: NAVIGATION }),
    workerEnv,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(assets.calls, 0, 'the app shell is never served while locked');
  assert.match(html, /Password di accesso/);
  assert.equal(html.includes('<html>app</html>'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('locked assets and the sync API are refused', async () => {
  const { workerEnv, assets } = env();

  const asset = await worker.fetch(new Request('https://orbit.test/js/app.js'), workerEnv);
  assert.equal(asset.status, 401);
  assert.equal(assets.calls, 0);

  const api = await worker.fetch(
    new Request('https://orbit.test/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pull', code: 'ABCD-EFGH-JKMN-PQRS' }),
    }),
    workerEnv,
  );
  assert.equal(api.status, 401);
  assert.deepEqual(await api.json(), { ok: false, error: 'unauthorized' });
});

test('a wrong password is refused and sets no cookie', async () => {
  const { workerEnv } = env();
  const body = new URLSearchParams({ pass: 'nope', next: '/' });
  const response = await worker.fetch(
    new Request('https://orbit.test/__gate', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' },
      body,
    }),
    workerEnv,
  );

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.match(await response.text(), /Password errata/);
});

test('the right password issues a cookie that unlocks the app', async () => {
  const { workerEnv, assets } = env();
  const body = new URLSearchParams({ pass: TEST_PASS, next: '/#/dashboard' });
  const login = await worker.fetch(
    new Request('https://orbit.test/__gate', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.10' },
      body,
    }),
    workerEnv,
  );

  assert.equal(login.status, 303);
  assert.equal(login.headers.get('location'), '/#/dashboard');

  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^orbit_gate=[0-9a-f]{64}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal(cookie.includes(TEST_PASS), false, 'the passphrase itself is never sent to a device');

  const unlocked = await worker.fetch(
    new Request('https://orbit.test/', { headers: { ...NAVIGATION, cookie: cookie.split(';')[0] } }),
    workerEnv,
  );
  assert.equal(unlocked.status, 200);
  assert.equal(assets.calls, 1);
  assert.match(await unlocked.text(), /app/);
});

test('a forged cookie does not unlock anything', async () => {
  const { workerEnv, assets } = env();
  const response = await worker.fetch(
    new Request('https://orbit.test/', {
      headers: { ...NAVIGATION, cookie: `orbit_gate=${'0'.repeat(64)}` },
    }),
    workerEnv,
  );

  assert.equal(assets.calls, 0);
  assert.match(await response.text(), /Password di accesso/);
});

test('an unset passphrase fails closed instead of opening the site', async () => {
  const { workerEnv, assets } = env({ ORBIT_PASS: '' });
  const response = await worker.fetch(
    new Request('https://orbit.test/', { headers: { ...NAVIGATION, cookie: await gateCookie() } }),
    workerEnv,
  );

  assert.equal(response.status, 503);
  assert.equal(assets.calls, 0);
});

test('signing out clears the cookie and locks the device again', async () => {
  const { workerEnv, assets } = env();
  const cookie = await gateCookie();

  const stillOpen = await worker.fetch(
    new Request('https://orbit.test/', { headers: { ...NAVIGATION, cookie } }),
    workerEnv,
  );
  assert.equal(await stillOpen.text(), '<html>app</html>');

  const logout = await worker.fetch(
    new Request('https://orbit.test/__gate/logout', { method: 'POST', headers: { cookie } }),
    workerEnv,
  );
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get('location'), '/');
  const cleared = logout.headers.get('set-cookie');
  assert.match(cleared, /^orbit_gate=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Lax$/);

  /* The browser drops the cookie, so the next visit only gets the form. */
  const locked = await worker.fetch(
    new Request('https://orbit.test/', { headers: { ...NAVIGATION } }),
    workerEnv,
  );
  assert.equal(assets.calls, 1, 'the shell was served once, before signing out');
  assert.match(await locked.text(), /Password di accesso/);
});

test('signing out is refused outside a POST', async () => {
  const { workerEnv } = env();
  const response = await worker.fetch(
    new Request('https://orbit.test/__gate/logout', { headers: { cookie: await gateCookie() } }),
    workerEnv,
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('a cross-site redirect target is ignored', async () => {
  const { workerEnv } = env();
  const body = new URLSearchParams({ pass: TEST_PASS, next: '//evil.test/steal' });
  const login = await worker.fetch(
    new Request('https://orbit.test/__gate', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.11' },
      body,
    }),
    workerEnv,
  );

  assert.equal(login.headers.get('location'), '/');
});
