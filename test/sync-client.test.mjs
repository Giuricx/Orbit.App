/* ORBIT — sync client tests.

   js/sync.js is run for real, with only the browser-only store and vault
   replaced by doubles (see test/support), and every request goes through the
   real Worker handler. This covers the path a device actually takes: set up a
   code, push a sealed snapshot, reopen the app, join from another device, and
   migrate a space written before payload encryption.

   Run with: npm test */

import './support/dom.mjs';

import test from 'node:test';
import assert from 'node:assert/strict';

import { storage } from './support/dom.mjs';
import { fakeD1, sampleState, recordKey, ownedKey } from './support/fake-d1.mjs';
import { __setState, __state } from './support/fake-store.mjs';
import { syncId, normalizeCode, newSalt, deriveKey, sealPayload } from '../js/sync-crypto.js';
import { testApp, APP_ORIGIN } from './support/auth.mjs';

const CODE = 'ABCD-EFGH-JKMN-PQRS';
const OTHER_CODE = 'WXYZ-2345-6789-ABCD';
const STATE_KEY = 'orbit.sync.v1';

let loads = 0;

/* A fresh module instance with an empty in-memory config, like a page reload. */
function device() {
  loads += 1;
  return import(`../js/sync.js?device=${loads}`);
}

/* Sync needs a signed-in account, so the test browser sends the session the
   Worker sees. Same request shape a real page produces: same origin, JSON. */
function installFetch(db) {
  const app = testApp();
  globalThis.fetch = async (url, init) => {
    const target = new URL(String(url), APP_ORIGIN);
    const headers = new Headers(init && init.headers);
    headers.set('x-test-user', 'user-a');
    headers.set('origin', APP_ORIGIN);
    return app.fetch(new Request(target, { ...init, headers }), {
      DB: db,
      APP_ORIGIN,
      ASSETS: { fetch: () => new Response('asset') },
    });
  };
}

function emptyState() {
  return { ...sampleState(''), challenges: [] };
}

/* ------------------------------ set up and reload ------------------------------ */

test('a new sync space sends only sealed data and stores no readable code', async () => {
  const db = fakeD1();
  installFetch(db);
  storage.clear();
  __setState(sampleState('Run a half marathon'));

  const A = await device();
  const code = A.generateCode();
  await A.enableSync(code);

  /* The row is addressed by the server's hash of the lookup id, scoped to the
     signed-in account. */
  const id = await ownedKey('user-a', await syncId(code));
  assert.equal(db.syncRows.has(id), true);
  const stored = db.syncRows.get(id).payload;
  assert.equal(stored.includes('half marathon'), false);
  assert.equal(stored.includes('challenges'), false);

  const saved = storage.getItem(STATE_KEY);
  assert.ok(saved.includes('"secret"'), 'the code is stored sealed');
  assert.equal(saved.includes(normalizeCode(code)), false);
  assert.equal(saved.includes(code), false);
  assert.equal(JSON.parse(saved).code, undefined);
});

test('the sealed code opens again on the next visit', async () => {
  const db = fakeD1();
  installFetch(db);
  storage.clear();
  __setState(sampleState('Run a half marathon'));

  const A = await device();
  const code = A.generateCode();
  await A.enableSync(code);

  const reloaded = await device();
  await reloaded.hydrateSync();
  assert.equal(reloaded.isSyncOn(), true);
  assert.equal(normalizeCode(reloaded.getSyncCode()), normalizeCode(code));

  /* Nothing changed, so a sync is a no-op and does not bump the revision. */
  const rowKey = await ownedKey('user-a', await syncId(code));
  const before = db.syncRows.get(rowKey).rev;
  await reloaded.syncNow();
  assert.equal(db.syncRows.get(rowKey).rev, before);
});

/* ------------------------------ second device ------------------------------ */

test('another device joins with the code and reads the sealed snapshot', async () => {
  const db = fakeD1();
  installFetch(db);
  storage.clear();
  __setState(sampleState('Run a half marathon'));

  const A = await device();
  const code = A.generateCode();
  await A.enableSync(code);

  /* Device B: same address, fresh storage, nothing local. */
  storage.clear();
  __setState(emptyState());
  const B = await device();
  await B.enableSync(code, { requireRemote: true });

  assert.equal(B.isSyncOn(), true);
  assert.equal(__state().challenges.length, 1);
  assert.equal(__state().challenges[0].title, 'Run a half marathon');
});

test('a wrong code is refused and never overwrites the space', async () => {
  const db = fakeD1();
  installFetch(db);
  storage.clear();
  __setState(sampleState('Private'));
  const A = await device();
  const code = A.generateCode();
  await A.enableSync(code);

  const before = JSON.stringify([...db.syncRows.entries()]);

  storage.clear();
  __setState(emptyState());
  const C = await device();
  await assert.rejects(
    () => C.enableSync('ZZZZ-ZZZZ-ZZZZ-ZZZZ', { requireRemote: true }),
    (err) => err.reason === 'empty',
  );
  assert.equal(C.isSyncOn(), false);
  assert.equal(JSON.stringify([...db.syncRows.entries()]), before);
});

test('a space that cannot be decrypted is left untouched', async () => {
  const db = fakeD1();
  installFetch(db);

  /* A sealed copy this code cannot open: same id, different key. */
  const salt = newSalt();
  const foreign = await sealPayload(sampleState('Someone else'), await deriveKey(OTHER_CODE, salt, 210000), {
    salt, iterations: 210000,
  });
  const id = await ownedKey('user-a', await syncId(CODE));
  db.syncRows.set(id, {
    payload: JSON.stringify(foreign), rev: 3, updated_at: '2026-01-01T00:00:00.000Z', owner_id: 'user-a',
  });

  storage.clear();
  __setState(sampleState('Mine'));
  const D = await device();
  await assert.rejects(
    () => D.enableSync(CODE, { requireRemote: true }),
    (err) => err.reason === 'wrong_code',
  );
  assert.equal(D.isSyncOn(), false);
  assert.equal(db.syncRows.get(id).rev, 3);
  assert.equal(db.syncRows.get(id).payload, JSON.stringify(foreign));
});

/* ------------------------------ migration ------------------------------ */

test('a space written before encryption is migrated and the plaintext copy deleted', async () => {
  const db = fakeD1();
  installFetch(db);
  const legacyKey = await recordKey(CODE);
  const legacyPayload = sampleState('Written before encryption');
  db.syncRows.set(legacyKey, {
    payload: JSON.stringify(legacyPayload),
    rev: 7,
    updated_at: '2026-01-01T00:00:00.000Z',
  });

  storage.clear();
  __setState(legacyPayload);
  const E = await device();
  await E.enableSync(CODE);

  const id = await ownedKey('user-a', await syncId(CODE));
  assert.equal(db.syncRows.has(legacyKey), false, 'the readable copy is gone');
  assert.equal(db.syncRows.size, 1);
  assert.equal(db.syncRows.has(id), true);
  assert.equal(db.syncRows.get(id).payload.includes('Written before encryption'), false);
  assert.equal(__state().challenges[0].title, 'Written before encryption');
});
