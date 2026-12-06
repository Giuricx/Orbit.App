/* ORBIT — optional cross-device sync, encrypted on the device.

   A sync code is generated on one device and typed on another. The snapshot is
   sealed here with AES-256-GCM under a key derived from that code, so the
   server only ever stores an opaque envelope and never sees a challenge title.
   The record is looked up with an id derived from the code, so the code itself
   never travels in a request either — the one exception is the one-time read of
   a snapshot written before this existed, which is migrated and then deleted.

   At rest the code is kept sealed with the vault key: the browser never holds
   it in clear on disk. Local storage is always written first — sync is an extra
   safety net, never a requirement. */

import {
  getState, payloadString, canonicalPayload, mergePayload, subscribe, isLocked,
} from './store.js';
import { sealSecret, openSecret } from './vault.js';
import {
  KDF_ITERATIONS, normalizeCode, syncId, newSalt, deriveKey, sealPayload, openPayload,
  isEnvelope, isLegacyPayload,
} from './sync-crypto.js';

const CONFIG_KEY = 'orbit.sync.v1';
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SYNC_EVENT = 'orbit:sync';

/* `code` lives in memory only; `storedSecret` is the sealed copy on disk. */
let config = { code: '', rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0, salt: '', iterations: 0 };
let storedSecret = null;
let busy = false;
let timer = null;
let secretChain = Promise.resolve();
let keyCache = null;

/* ------------------------------ stored config ------------------------------ */

function readRaw() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function writeMeta() {
  const meta = {
    v: 2,
    secret: storedSecret,
    rev: config.rev,
    lastSyncAt: config.lastSyncAt,
    lastError: config.lastError,
    lastErrorAt: config.lastErrorAt,
    salt: config.salt,
    iterations: config.iterations,
  };
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(meta)); }
  catch { /* private mode — sync still works for this session */ }
  document.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: status() }));
}

/* Sealing is async, so the sealed code is written right after the metadata.
   Writes are chained, so a code typed then turned off cannot come back. */
function persistSecret() {
  const code = config.code;
  secretChain = secretChain.then(async () => {
    if (!code) {
      if (storedSecret) { storedSecret = null; writeMeta(); }
      return;
    }
    let sealed;
    try { sealed = await sealSecret(code); }
    catch { return; /* vault locked: keep whatever was already stored */ }
    if (storedSecret && storedSecret.data === sealed.data && storedSecret.iv === sealed.iv) return;
    storedSecret = sealed;
    writeMeta();
  }).catch(() => {});
  return secretChain;
}

function setCode(code) {
  config.code = code;
  config.salt = '';
  config.iterations = 0;
  keyCache = null;
  writeMeta();
  persistSecret();
}

/* Read the stored config once the vault is open, before anything renders. A
   pre-v2 config kept the code in clear: it is read once and rewritten sealed. */
export async function hydrateSync() {
  const raw = readRaw();
  if (!raw) return status();

  config.rev = Number(raw.rev) || 0;
  config.lastSyncAt = Number(raw.lastSyncAt) || 0;
  config.lastError = typeof raw.lastError === 'string' ? raw.lastError : '';
  config.lastErrorAt = Number(raw.lastErrorAt) || 0;
  config.salt = typeof raw.salt === 'string' ? raw.salt : '';
  config.iterations = Number(raw.iterations) || 0;
  storedSecret = raw.secret && typeof raw.secret === 'object' ? raw.secret : null;

  if (typeof raw.code === 'string' && raw.code) {
    config.code = normalizeTyped(raw.code);
    writeMeta();          /* drops the plaintext field immediately */
    await persistSecret();
  } else if (storedSecret) {
    try {
      config.code = normalizeTyped(await openSecret(storedSecret));
    } catch {
      config.code = '';
    }
    if (!config.code) storedSecret = null;
  }
  return status();
}

export function onSyncChange(handler) {
  document.addEventListener(SYNC_EVENT, handler);
  return () => document.removeEventListener(SYNC_EVENT, handler);
}

export function getSyncCode() { return config.code; }
export function isSyncOn() { return !!config.code; }

export function status() {
  return {
    on: !!config.code,
    code: config.code,
    rev: config.rev,
    lastSyncAt: config.lastSyncAt,
    lastError: config.lastError,
    lastErrorAt: config.lastErrorAt,
    busy,
    state: busy ? 'syncing' : config.lastError ? 'error' : config.code ? (config.lastSyncAt ? 'ok' : 'ready') : 'off',
  };
}

export function generateCode() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

/* Same normalisation as before, but the code is hashed before it leaves. */
export { normalizeCode };

function normalizeTyped(value) {
  const raw = normalizeCode(value);
  if (raw.length < 12) return '';
  return raw.match(/.{1,4}/g).slice(0, 8).join('-');
}

async function request(action, extra = {}) {
  const { legacyCode = false, ...rest } = extra;
  /* `code` is the lookup id, never the code itself: the server cannot derive
     the key from it. The legacy path is only used to read a pre-encryption
     snapshot once. */
  const wire = legacyCode ? config.code : await syncId(config.code);
  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ action, code: wire, ...rest }),
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok || !body || body.ok === false && !body.conflict) {
    const reason = (body && body.error) || `HTTP ${response.status}`;
    const error = new Error(reason);
    error.reason = reason;
    if (body && Number(body.retryAfter) > 0) error.retryAfter = Number(body.retryAfter);
    throw error;
  }
  return body;
}

function friendlyError(err) {
  const reason = (err && (err.reason || err.message)) || 'network';
  if (reason === 'rate_limited') {
    const wait = Number(err && err.retryAfter) || 0;
    return wait > 0
      ? `Sync is busy — it will try again in ${wait}s.`
      : 'Sync is busy — it will try again shortly.';
  }
  if (reason === 'sync_unavailable') return 'Sync is not available right now.';
  if (reason === 'unauthorized') return 'Sign in again to sync. Your progress is still saved on this device.';
  if (reason === 'conflict') return 'Another device is syncing — it will try again shortly.';
  if (reason === 'invalid_code') return 'That sync code is not valid.';
  if (reason === 'wrong_code') return 'That code cannot open this sync space.';
  if (reason === 'too_large') return 'Your data is too large to sync.';
  if (reason === 'empty') return 'No progress found for that code.';
  if (reason === 'invalid_code_format') return 'That code looks incomplete.';
  return 'Could not reach sync. Your progress is still saved on this device.';
}

/* ------------------------------ keys ------------------------------ */

function withReason(code) {
  const err = new Error(code);
  err.reason = code;
  return err;
}

async function keyFor(salt, iterations) {
  const cost = Number(iterations) || KDF_ITERATIONS;
  if (keyCache && keyCache.salt === salt && keyCache.iterations === cost) return keyCache.key;
  const key = await deriveKey(config.code, salt, cost);
  keyCache = { salt, iterations: cost, key };
  return key;
}

/* Upload one sealed snapshot. The salt is fixed per sync space and travels in
   the envelope, so every authorised device can derive the same key. */
async function pushState(baseRev) {
  const salt = config.salt || newSalt();
  const iterations = config.iterations || KDF_ITERATIONS;
  const key = await keyFor(salt, iterations);
  config.salt = salt;
  config.iterations = iterations;
  const payload = await sealPayload(canonicalPayload(getState()), key, { salt, iterations });
  return request('push', { payload, baseRev });
}

async function decodeRemote(payload) {
  if (!payload) return { payload: null, salt: '', iterations: 0, legacy: false };
  if (isEnvelope(payload)) {
    const salt = String(payload.kdf.salt);
    const iterations = Number(payload.kdf.iterations) || KDF_ITERATIONS;
    const key = await keyFor(salt, iterations);
    const opened = await openPayload(payload, key);
    return { payload: opened, salt, iterations, legacy: false };
  }
  if (isLegacyPayload(payload)) {
    /* Written before payload encryption existed: readable to anyone with the
       record, which is exactly what this change removes. It is merged here and
       replaced by a sealed copy below. */
    return { payload, salt: '', iterations: 0, legacy: true };
  }
  throw withReason('wrong_code');
}

/* New records are indexed by a hash of the code. A record created by an older
   build is indexed by a hash of the raw code, so it is looked up once by its
   old address and then migrated. */
async function pullRemote() {
  const current = await request('pull');
  if (current.found) return { ...current, legacyLookup: false };
  const legacy = await request('pull', { legacyCode: true });
  return legacy.found ? { ...legacy, legacyLookup: true } : { ...current, legacyLookup: false };
}

/* Merge what the server has, then send back anything that is new here. */
export async function syncNow() {
  /* A locked app has no readable state: never push a blank copy. */
  if (isLocked()) return status();
  if (!config.code || busy) return status();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    config.lastError = 'You are offline.';
    config.lastErrorAt = Date.now();
    writeMeta();
    return status();
  }

  busy = true;
  writeMeta();

  try {
    const remote = await pullRemote();
    let remotePayload = null;
    let migrate = false;

    if (remote.found) {
      const decoded = await decodeRemote(remote.payload);
      remotePayload = decoded.payload;
      migrate = decoded.legacy || remote.legacyLookup;
      if (decoded.salt) {
        config.salt = decoded.salt;
        config.iterations = decoded.iterations;
      }
      config.rev = Number(remote.rev) || 0;
      if (remotePayload) mergePayload(remotePayload);
    } else {
      config.rev = 0;
    }

    const localString = payloadString(getState());
    const remoteString = remotePayload ? payloadString(remotePayload) : '';

    if (!remote.found || localString !== remoteString || migrate) {
      let result = await pushState(config.rev);

      /* Someone else wrote in between: merge their copy, then try again. A
         second writer can conflict too, so retry a few times before giving up:
         a push that never lands is how a deletion could be lost. */
      let attempts = 0;
      while (result.conflict && attempts < 3) {
        attempts += 1;
        if (result.payload) {
          const decoded = await decodeRemote(result.payload);
          if (decoded.payload) mergePayload(decoded.payload);
        }
        result = await pushState(Number(result.rev) || 0);
      }
      if (result.conflict) throw new Error('conflict');
      config.rev = Number(result.rev) || config.rev;

      /* The old plaintext copy is only removed once the sealed one is stored. */
      if (remote.legacyLookup) {
        try { await request('delete', { legacyCode: true }); } catch { /* best effort */ }
      }
    }

    config.lastSyncAt = Date.now();
    config.lastError = '';
    config.lastErrorAt = 0;
  } catch (err) {
    config.lastError = friendlyError(err);
    config.lastErrorAt = Date.now();
  } finally {
    busy = false;
    writeMeta();
  }

  return status();
}

export function scheduleSync(delay = 1800) {
  if (!config.code) return;
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow(); }, delay);
}

/* Create or reconnect sync. `requireRemote` refuses a code that holds no data
   yet, so typing a wrong code can never overwrite the real account. */
export async function enableSync(code, { requireRemote = false } = {}) {
  const clean = normalizeTyped(code);
  if (!clean) throw withReason('invalid_code_format');

  const previous = config;
  config = { code: clean, rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0, salt: '', iterations: 0 };
  keyCache = null;
  writeMeta();
  await persistSecret();

  if (requireRemote) {
    try {
      const remote = await pullRemote();
      if (!remote.found || !remote.payload) throw withReason('empty');
      const decoded = await decodeRemote(remote.payload);
      if (!decoded.payload) throw withReason('empty');
      if (decoded.salt) {
        config.salt = decoded.salt;
        config.iterations = decoded.iterations;
      }
      config.rev = Number(remote.rev) || 0;
      mergePayload(decoded.payload);
      config.lastSyncAt = Date.now();
      writeMeta();
      await syncNow();
      return status();
    } catch (err) {
      if (err && (err.reason === 'empty' || err.reason === 'wrong_code')) {
        config = previous;
        keyCache = null;
        writeMeta();
        await persistSecret();
        throw err;
      }
      /* Still keep the code: the device can sync as soon as it is online. */
      config.lastError = friendlyError(err);
      config.lastErrorAt = Date.now();
      writeMeta();
      throw err;
    }
  }

  await syncNow();
  return status();
}

export function disableSync() {
  config = { code: '', rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0, salt: '', iterations: 0 };
  storedSecret = null;
  keyCache = null;
  clearTimeout(timer);
  writeMeta();
}

export function describeSync(state = status()) {
  if (!state.on) return 'Off — progress stays on this device';
  if (state.busy) return 'Syncing…';
  if (state.lastError) return state.lastError;
  if (!state.lastSyncAt) return 'Waiting for the first sync';
  return `Synced ${relativeTime(state.lastSyncAt)}`;
}

export function relativeTime(stamp) {
  const seconds = Math.max(0, Math.round((Date.now() - stamp) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}

export function initSync() {
  if (!config.code) return;
  /* Pull first, then keep pushing local changes as they happen. */
  syncNow();
  subscribe(() => scheduleSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && config.code) syncNow();
  });
  window.addEventListener('online', () => { if (config.code) syncNow(); });
}
