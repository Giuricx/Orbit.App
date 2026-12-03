/* ORBIT — optional cross-device sync.

   A sync code is generated on one device and typed on another. The progress
   snapshot is stored server-side under a hash of that code, so the code is the
   only thing you need to keep: the web address may change, the data follows the
   code. Local storage is always written first — sync is an extra safety net,
   never a requirement. */

import {
  getState, payloadString, canonicalPayload, mergePayload, subscribe, isLocked,
} from './store.js';

const CONFIG_KEY = 'orbit.sync.v1';
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SYNC_EVENT = 'orbit:sync';

let config = readConfig();
let busy = false;
let timer = null;

function readConfig() {
  const fallback = { code: '', rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return fallback;
    return {
      code: typeof raw.code === 'string' ? raw.code : '',
      rev: Number(raw.rev) || 0,
      lastSyncAt: Number(raw.lastSyncAt) || 0,
      lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
      lastErrorAt: Number(raw.lastErrorAt) || 0,
    };
  } catch {
    return fallback;
  }
}

function saveConfig() {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); }
  catch { /* private mode — sync still works for this session */ }
  document.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: status() }));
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

export function normalizeCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length < 12) return '';
  return raw.match(/.{1,4}/g).slice(0, 8).join('-');
}

async function request(action, extra = {}) {
  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ action, code: config.code, ...extra }),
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
  if (reason === 'conflict') return 'Another device is syncing — it will try again shortly.';
  if (reason === 'invalid_code') return 'That sync code is not valid.';
  if (reason === 'too_large') return 'Your data is too large to sync.';
  if (reason === 'empty') return 'No progress found for that code.';
  if (reason === 'invalid_code_format') return 'That code looks incomplete.';
  return 'Could not reach sync. Your progress is still saved on this device.';
}

/* Merge what the server has, then send back anything that is new here. */
export async function syncNow() {
  /* A locked app has no readable state: never push a blank copy. */
  if (isLocked()) return status();
  if (!config.code || busy) return status();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    config.lastError = 'You are offline.';
    config.lastErrorAt = Date.now();
    saveConfig();
    return status();
  }

  busy = true;
  saveConfig();

  try {
    const remote = await request('pull');

    if (remote.found && remote.payload) {
      mergePayload(remote.payload);
      config.rev = Number(remote.rev) || 0;
    } else {
      config.rev = 0;
    }

    const localString = payloadString(getState());
    const remoteString = remote.found && remote.payload ? payloadString(remote.payload) : '';

    if (!remote.found || localString !== remoteString) {
      let result = await request('push', {
        payload: canonicalPayload(getState()),
        baseRev: config.rev,
      });

      /* Someone else wrote in between: merge their copy, then try again. A
         second writer can conflict too, so retry a few times before giving up:
         a push that never lands is how a deletion could be lost. */
      let attempts = 0;
      while (result.conflict && attempts < 3) {
        attempts += 1;
        if (result.payload) mergePayload(result.payload);
        result = await request('push', {
          payload: canonicalPayload(getState()),
          baseRev: Number(result.rev) || 0,
        });
      }
      if (result.conflict) throw new Error('conflict');
      config.rev = Number(result.rev) || config.rev;
    }

    config.lastSyncAt = Date.now();
    config.lastError = '';
    config.lastErrorAt = 0;
  } catch (err) {
    config.lastError = friendlyError(err);
    config.lastErrorAt = Date.now();
  } finally {
    busy = false;
    saveConfig();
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
  const clean = normalizeCode(code);
  if (!clean) {
    const error = new Error('invalid_code_format');
    error.reason = 'invalid_code_format';
    throw error;
  }

  config = { code: clean, rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0 };
  saveConfig();

  if (requireRemote) {
    try {
      const remote = await request('pull');
      if (!remote.found || !remote.payload) {
        config = { code: '', rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0 };
        saveConfig();
        const error = new Error('empty');
        error.reason = 'empty';
        throw error;
      }
      mergePayload(remote.payload);
      config.rev = Number(remote.rev) || 0;
      config.lastSyncAt = Date.now();
      saveConfig();
      await syncNow();
      return status();
    } catch (err) {
      if (err && err.reason === 'empty') throw err;
      /* Still keep the code: the device can sync as soon as it is online. */
      config.lastError = friendlyError(err);
      config.lastErrorAt = Date.now();
      saveConfig();
      throw err;
    }
  }

  await syncNow();
  return status();
}

export function disableSync() {
  config = { code: '', rev: 0, lastSyncAt: 0, lastError: '', lastErrorAt: 0 };
  clearTimeout(timer);
  saveConfig();
}

/* Extend the stored snapshot with the code itself so the code is not stored in
   the synced payload (it never is) while the UI can always show it. */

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
