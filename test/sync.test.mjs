/* ORBIT — sync encryption tests (crypto and API).

   These run the real Worker handler against a small in-memory D1 stand-in, and
   the real client crypto module, so they cover what actually ships: an envelope
   goes out, the database holds ciphertext, another device with the same code
   reads it back, and a wrong code or a plaintext write is refused.

   Run with: npm test */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  KDF_ITERATIONS, syncId, newSalt, deriveKey, sealPayload, openPayload, isEnvelope,
} from '../js/sync-crypto.js';
import { fakeD1, apiCall as call, sampleState, recordKey } from './support/fake-d1.mjs';

const CODE = 'ABCD-EFGH-JKMN-PQRS';
const OTHER_CODE = 'WXYZ-2345-6789-ABCD';

async function sealFor(code, payload, { salt = newSalt(), iterations = KDF_ITERATIONS } = {}) {
  const key = await deriveKey(code, salt, iterations);
  return { envelope: await sealPayload(payload, key, { salt, iterations }), key, salt };
}

/* ------------------------------ crypto ------------------------------ */

test('a sealed payload round-trips and exposes nothing readable', async () => {
  const state = sampleState('Run a half marathon');
  const { envelope } = await sealFor(CODE, state);

  assert.equal(isEnvelope(envelope), true);
  const serialised = JSON.stringify(envelope);
  assert.equal(serialised.includes('half marathon'), false);
  assert.equal(serialised.includes('challenges'), false);

  const key = await deriveKey(CODE, envelope.kdf.salt, envelope.kdf.iterations);
  const opened = await openPayload(envelope, key);
  assert.deepEqual(opened, state);
});

test('a different code cannot open the envelope', async () => {
  const { envelope } = await sealFor(CODE, sampleState('Private'));
  const wrongKey = await deriveKey(OTHER_CODE, envelope.kdf.salt, envelope.kdf.iterations);
  await assert.rejects(() => openPayload(envelope, wrongKey), (err) => err.reason === 'wrong_code');
});

test('a tampered envelope fails closed', async () => {
  const { envelope, key } = await sealFor(CODE, sampleState('Private'));
  const bytes = Buffer.from(envelope.data, 'base64');
  bytes[0] ^= 0xff;
  await assert.rejects(
    () => openPayload({ ...envelope, data: bytes.toString('base64') }, key),
    (err) => err.reason === 'wrong_code',
  );
});

test('the lookup id is derived, not the code itself', async () => {
  const id = await syncId(CODE);
  assert.equal(id.length, 64);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal((await syncId(CODE)) === (await syncId(OTHER_CODE)), false);
  assert.equal(id.includes('ABCD'), false);
});

/* ------------------------------ worker API ------------------------------ */

test('the database only ever holds an envelope', async () => {
  const db = fakeD1();
  const { envelope } = await sealFor(CODE, sampleState('Run a half marathon'));

  const pushed = await call(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 });
  assert.equal(pushed.status, 200);
  assert.equal(pushed.body.rev, 1);

  const stored = [...db.syncRows.values()][0].payload;
  assert.equal(stored.includes('half marathon'), false);
  assert.equal(isEnvelope(JSON.parse(stored)), true);
});

test('a plaintext snapshot is refused', async () => {
  const db = fakeD1();
  const response = await call(db, {
    action: 'push', code: await syncId(CODE), payload: sampleState('Readable'), baseRev: 0,
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'unencrypted_payload');
  assert.equal(db.syncRows.size, 0);
});

test('malformed envelopes are refused', async () => {
  const db = fakeD1();
  const { envelope } = await sealFor(CODE, sampleState('x'));
  for (const broken of [
    { ...envelope, data: 'not base64!!' },
    { ...envelope, cipher: { name: 'AES-GCM', iv: 'short' } },
    { ...envelope, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 10, salt: envelope.kdf.salt } },
    { ...envelope, v: 9 },
  ]) {
    const response = await call(db, { action: 'push', code: await syncId(CODE), payload: broken, baseRev: 0 });
    assert.equal(response.status, 400, JSON.stringify(broken).slice(0, 80));
  }
  assert.equal(db.syncRows.size, 0);
});

test('a second device reads the same space and conflicts are reported', async () => {
  const db = fakeD1();
  const id = await syncId(CODE);
  const first = await sealFor(CODE, sampleState('First device'));
  await call(db, { action: 'push', code: id, payload: first.envelope, baseRev: 0 });

  const pulled = await call(db, { action: 'pull', code: id });
  assert.equal(pulled.body.found, true);
  assert.equal(pulled.body.rev, 1);
  const { salt, iterations } = pulled.body.payload.kdf;
  const key = await deriveKey(CODE, salt, iterations);
  const opened = await openPayload(pulled.body.payload, key);
  assert.equal(opened.challenges[0].title, 'First device');

  /* Stale baseRev: the server hands back the current sealed copy instead. */
  const second = await sealPayload(sampleState('Second device'), key, { salt, iterations });
  const conflict = await call(db, { action: 'push', code: id, payload: second, baseRev: 0 });
  assert.equal(conflict.body.conflict, true);
  assert.equal(isEnvelope(conflict.body.payload), true);
  assert.equal(conflict.body.rev, 1);

  const retried = await call(db, { action: 'push', code: id, payload: second, baseRev: 1 });
  assert.equal(retried.body.ok, true);
  assert.equal(retried.body.rev, 2);
});

test('a space cannot be reached with a different code', async () => {
  const db = fakeD1();
  const { envelope } = await sealFor(CODE, sampleState('Private'));
  await call(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 });

  const other = await call(db, { action: 'pull', code: await syncId(OTHER_CODE) });
  assert.equal(other.body.found, false);
});

/* ------------------------------ migration ------------------------------ */

test('a legacy plaintext snapshot is readable once and can be removed', async () => {
  const db = fakeD1();
  const legacyId = await recordKey(CODE);
  db.syncRows.set(legacyId, {
    payload: JSON.stringify(sampleState('Written before encryption')),
    rev: 4,
    updated_at: '2026-01-01T00:00:00.000Z',
  });

  /* Old address resolves through the raw code on the legacy path. */
  const legacy = await call(db, { action: 'pull', code: CODE });
  assert.equal(legacy.body.found, true);
  assert.equal(legacy.body.payload.challenges[0].title, 'Written before encryption');

  /* The new, hashed address is empty until the client migrates. */
  const fresh = await call(db, { action: 'pull', code: await syncId(CODE) });
  assert.equal(fresh.body.found, false);

  const { envelope } = await sealFor(CODE, sampleState('Written before encryption'));
  await call(db, { action: 'push', code: await syncId(CODE), payload: envelope, baseRev: 0 });
  await call(db, { action: 'delete', code: CODE });

  assert.equal(db.syncRows.has(legacyId), false);
  assert.equal(db.syncRows.size, 1);
});

test('the API rejects unknown actions', async () => {
  const db = fakeD1();
  const response = await call(db, { action: 'nope', code: await syncId(CODE) });
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'unknown_action');
});
