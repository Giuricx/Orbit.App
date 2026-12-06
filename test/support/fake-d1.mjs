/* In-memory stand-in for the D1 binding. It implements exactly the statements
   worker/app.js runs, so the real handler is exercised without a database.

   A record is addressed by (owner, code): the Worker hashes the signed-in
   account together with the code, so the same code in two accounts is two
   different rows. */

import { testApp, APP_ORIGIN } from './auth.mjs';

export function fakeD1() {
  const syncRows = new Map();
  const rateRows = new Map();

  function run(sql, args) {
    if (/CREATE TABLE|ALTER TABLE/i.test(sql)) return { success: true };
    if (/INSERT INTO orbit_sync_rate/i.test(sql)) {
      const [key, windowStart] = args;
      const row = rateRows.get(key);
      rateRows.set(key, !row || windowStart > row.window_start
        ? { window_start: windowStart, count: 1 }
        : { window_start: row.window_start, count: row.count + 1 });
      return { success: true };
    }
    if (/DELETE FROM orbit_sync_rate/i.test(sql)) {
      for (const [key, row] of rateRows) if (row.window_start < args[0]) rateRows.delete(key);
      return { success: true };
    }
    if (/UPDATE orbit_sync SET code_hash/i.test(sql)) {
      const [scoped, owner, key] = args;
      const row = syncRows.get(key);
      if (row && (row.owner_id ?? null) === null) {
        syncRows.delete(key);
        syncRows.set(scoped, { ...row, owner_id: owner });
      }
      return { success: true };
    }
    if (/INSERT INTO orbit_sync/i.test(sql)) {
      const [key, payload, rev, updatedAt, size, owner] = args;
      syncRows.set(key, { payload, rev, updated_at: updatedAt, size, owner_id: owner });
      return { success: true };
    }
    if (/DELETE FROM orbit_sync/i.test(sql) && /owner_id = \?/i.test(sql)) {
      for (const [key, row] of syncRows) if (row.owner_id === args[0]) syncRows.delete(key);
      return { success: true };
    }
    if (/DELETE FROM orbit_sync/i.test(sql)) {
      const row = syncRows.get(args[0]);
      if (!/owner_id IS NULL/i.test(sql) || (row && (row.owner_id ?? null) === null)) syncRows.delete(args[0]);
      return { success: true };
    }
    throw new Error(`fake D1: unhandled run() ${sql}`);
  }

  function first(sql, args) {
    if (/FROM orbit_sync_rate/i.test(sql)) return rateRows.get(args[0]) || null;
    if (/FROM orbit_sync/i.test(sql)) {
      const row = syncRows.get(args[0]);
      if (!row) return null;
      if (/owner_id IS NULL/i.test(sql) && (row.owner_id ?? null) !== null) return null;
      if (/owner_id = \?/i.test(sql) && row.owner_id !== args[1]) return null;
      return { payload: row.payload, rev: row.rev, updated_at: row.updated_at };
    }
    throw new Error(`fake D1: unhandled first() ${sql}`);
  }

  return {
    syncRows,
    rateRows,
    prepare(sql) {
      return {
        bind: (...args) => ({
          run: async () => run(sql, args),
          first: async () => first(sql, args),
        }),
        run: async () => run(sql, []),
        first: async () => first(sql, []),
      };
    },
  };
}

let ip = 0;

/* One API call through the real request handler, signed in as `user`. Pass
   `user: null` for an anonymous caller. */
export async function apiCall(
  db,
  body,
  { ip: clientIp = `10.0.0.${++ip}`, user = 'user-a', origin = APP_ORIGIN, method = 'POST' } = {},
) {
  const headers = {
    'content-type': 'application/json',
    'cf-connecting-ip': clientIp,
    origin,
  };
  if (user) headers['x-test-user'] = user;
  const request = new Request(`${APP_ORIGIN}/api/sync`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  const response = await testApp().fetch(request, {
    DB: db,
    APP_ORIGIN,
    ASSETS: { fetch: () => new Response('asset') },
  });
  return { status: response.status, body: await response.json() };
}

export function sampleState(title) {
  return {
    app: 'ORBIT',
    version: '1.0.0',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    settings: { appName: 'ORBIT', reduceMotion: false, compact: false, autoLockMinutes: 5, lockOnBackground: true },
    challenges: [{
      id: 'challenge-1', title, description: 'Secret notes', notes: 'hidden', category: 'mind',
      difficulty: 'medium', xp: 40, status: 'completed', templateId: null, deadline: null,
      createdAt: '2026-01-01T00:00:00.000Z', activatedAt: null,
      completedAt: '2026-01-02T00:00:00.000Z', cancelledAt: null,
    }],
    deleted: [],
  };
}

/* How the Worker addresses a row: SHA-256 of whatever identifier the client
   sends. An older build sent the raw code, the current one sends its hash. */
export async function recordKey(code) {
  /* The Worker normalises the identifier before hashing it. */
  const wire = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(`orbit-sync-v1:${wire}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* The storage key of a record: the account and the code together. */
export async function ownedKey(owner, code) {
  const key = await recordKey(code);
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(`orbit-sync-row-v1:${owner}:${key}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
