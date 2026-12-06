/* ORBIT — encrypted local vault.

   Your data lives in IndexedDB sealed with AES-256-GCM, under a key derived from
   your master password with PBKDF2-HMAC-SHA-256. The key exists only in memory:
   it is rebuilt at every unlock and never written anywhere. The previous
   plaintext localStorage copy is migrated once, read back and verified, and only
   then removed. */

import { STORAGE_KEY } from './data.js';

const DB_NAME = 'orbit-vault';
const DB_STORE = 'records';
const RECORD_ID = 'primary';
const RECORD_VERSION = 1;

export const MIN_PASSWORD = 8;

/* PBKDF2 cost is calibrated on this device and then clamped, so an old phone
   still unlocks in about a second while a fast laptop pays the maximum. */
const MIN_ITERATIONS = 210000;
const MAX_ITERATIONS = 600000;
const TARGET_DERIVATION_MS = 700;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let dbPromise = null;
let saveChain = Promise.resolve();

/* Session-only material. Never persisted, cleared on reload. */
let sessionKey = null;
let sessionSalt = '';
let sessionIterations = 0;
let sessionCreatedAt = '';
let cached = null;
let storageOk = true;

/* ------------------------------ helpers ------------------------------ */

function withReason(code, cause) {
  const err = new Error(code);
  err.reason = code;
  if (cause) err.cause = cause;
  return err;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/* ------------------------------ storage ------------------------------ */

function openDb() {
  if (dbPromise) return dbPromise;
  const pending = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(withReason('storage_unavailable'));
      return;
    }
    let request;
    try { request = indexedDB.open(DB_NAME, 1); }
    catch (err) { reject(withReason('storage_unavailable', err)); return; }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(withReason('storage_unavailable', request.error));
    request.onblocked = () => reject(withReason('storage_unavailable'));
  });
  dbPromise = pending.catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const request = tx.objectStore(DB_STORE).get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || withReason('storage_unavailable'));
  });
}

async function idbPut(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || withReason('storage_unavailable'));
    tx.onabort = () => reject(tx.error || withReason('storage_unavailable'));
  });
}

async function idbDelete(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || withReason('storage_unavailable'));
  });
}

/* ------------------------------ crypto ------------------------------ */

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function chooseIterations() {
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const started = performance.now();
    await deriveKey('orbit-calibration', salt, 120000);
    const elapsed = performance.now() - started;
    if (!Number.isFinite(elapsed) || elapsed <= 0) return 310000;
    const scaled = Math.round((120000 * (TARGET_DERIVATION_MS / elapsed)) / 10000) * 10000;
    return Math.min(MAX_ITERATIONS, Math.max(MIN_ITERATIONS, scaled || MIN_ITERATIONS));
  } catch {
    return 310000;
  }
}

async function seal(key, salt, iterations, payload, createdAt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    plaintext,
  );
  return {
    v: RECORD_VERSION,
    app: 'ORBIT',
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: bytesToBase64(salt),
    },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(ciphertext)),
    createdAt: createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

async function openRecord(record, password) {
  if (!record || !record.data || !record.kdf || !record.cipher) {
    throw withReason('vault_damaged');
  }
  const key = await deriveKey(
    password,
    base64ToBytes(record.kdf.salt),
    Number(record.kdf.iterations) || MIN_ITERATIONS,
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(record.cipher.iv), tagLength: 128 },
    key,
    base64ToBytes(record.data),
  );
  return { key, payload: JSON.parse(decoder.decode(plaintext)) };
}

/* ------------------------------ legacy data ------------------------------ */

function readLegacy() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); }
  catch { return { present: false, count: 0, payload: null, error: null }; }
  if (!raw) return { present: false, count: 0, payload: null, error: null };

  try {
    const payload = JSON.parse(raw);
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.challenges)) {
      return { present: true, count: 0, payload: null, error: new Error('unexpected_shape') };
    }
    return { present: true, count: payload.challenges.length, payload, error: null };
  } catch (err) {
    return { present: true, count: 0, payload: null, error: err };
  }
}

/* ------------------------------ public API ------------------------------ */

export async function bootstrap() {
  let record = null;
  try { record = await idbGet(RECORD_ID); }
  catch (err) { throw withReason('storage_unavailable', err); }
  const legacy = readLegacy();
  return {
    exists: !!record,
    legacy: {
      present: legacy.present,
      count: legacy.count,
      unreadable: !!legacy.error,
    },
  };
}

export async function createVault(password) {
  const pass = String(password || '');
  if (pass.length < MIN_PASSWORD) throw withReason('weak_password');

  const legacy = readLegacy();
  if (legacy.present && legacy.error) throw withReason('legacy_unreadable', legacy.error);
  const payload = legacy.present ? legacy.payload : null;

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = await chooseIterations();
  const createdAt = new Date().toISOString();
  const key = await deriveKey(pass, salt, iterations);

  let record;
  try {
    record = await seal(key, salt, iterations, payload, createdAt);
    await idbPut(RECORD_ID, record);

    /* Read the vault back and decrypt it before anything is deleted. */
    const stored = await idbGet(RECORD_ID);
    if (!stored) throw new Error('write_unverified');
    const check = await openRecord(stored, pass);
    if (JSON.stringify(check.payload) !== JSON.stringify(payload)) {
      throw new Error('verify_mismatch');
    }
  } catch (err) {
    try { await idbDelete(RECORD_ID); } catch { /* leave no half-written vault */ }
    throw withReason('vault_write_failed', err);
  }

  sessionKey = key;
  sessionSalt = record.kdf.salt;
  sessionIterations = iterations;
  sessionCreatedAt = createdAt;
  cached = payload;
  storageOk = true;

  /* Only now is the plaintext copy removed. */
  if (legacy.present) {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }

  return { migrated: legacy.present ? legacy.count : 0, createdAt };
}

export async function unlockWithPassword(password) {
  const pass = String(password || '');
  if (!pass) throw withReason('bad_password');

  let record;
  try { record = await idbGet(RECORD_ID); }
  catch (err) { throw withReason('storage_unavailable', err); }
  if (!record) throw withReason('vault_missing');

  let opened;
  try { opened = await openRecord(record, pass); }
  catch (err) { throw withReason('bad_password', err); }

  sessionKey = opened.key;
  sessionSalt = record.kdf.salt;
  sessionIterations = Number(record.kdf.iterations) || MIN_ITERATIONS;
  sessionCreatedAt = record.createdAt || new Date().toISOString();
  cached = opened.payload;
  storageOk = true;
  return { payload: opened.payload };
}

export function isVaultUnlocked() { return !!sessionKey; }

export function getCachedPayload() { return cached; }

export function isVaultStorageOk() { return storageOk; }

/* The store calls this on every change. Writes are serialised, so two quick
   changes still land in order, and each one gets a fresh IV. */
export function savePayload(payload) {
  if (!sessionKey) return Promise.resolve(false);
  const key = sessionKey;
  const salt = sessionSalt;
  const iterations = sessionIterations;
  const createdAt = sessionCreatedAt;
  let snapshotText;
  try { snapshotText = JSON.stringify(payload); }
  catch (err) {
    console.error('[ORBIT] Could not serialise data for the vault.', err);
    return Promise.resolve(false);
  }

  saveChain = saveChain.then(async () => {
    try {
      const snapshot = JSON.parse(snapshotText);
      const record = await seal(key, base64ToBytes(salt), iterations, snapshot, createdAt);
      await idbPut(RECORD_ID, record);
      /* A write that finishes after the vault was locked must not put the
         plaintext back into memory. */
      if (sessionKey === key) cached = snapshot;
      storageOk = true;
      return true;
    } catch (err) {
      storageOk = false;
      console.warn('[ORBIT] Could not write the encrypted vault.', err);
      return false;
    }
  });

  return saveChain;
}

/* ------------------------------ locking ------------------------------ */

/* Wait for every queued encrypted write to reach IndexedDB. */
export async function flushVaultWrites() {
  try { await saveChain; } catch { /* savePayload already reported it */ }
}

/* Forget the key and the decrypted copy held in memory. The encrypted record
   stays untouched, so the next unlock reads exactly what was saved. */
export async function lockVault() {
  if (!sessionKey) return false;
  await flushVaultWrites();
  sessionKey = null;
  sessionSalt = '';
  sessionIterations = 0;
  sessionCreatedAt = '';
  cached = null;
  return true;
}

/* Leaving for good: the encrypted record is removed from this device, not just
   locked. Nothing of the app survives, so the next visit starts at setup. */
export async function destroyVault() {
  await flushVaultWrites();
  sessionKey = null;
  sessionSalt = '';
  sessionIterations = 0;
  sessionCreatedAt = '';
  cached = null;
  try { await idbDelete(RECORD_ID); } catch { /* nothing left to remove */ }
  try { localStorage.clear(); } catch { /* storage blocked: nothing to clear */ }
}

/* ------------------------------ small secrets ------------------------------ */

/* Some session secrets (the sync code) are kept on disk too. They are sealed
   with the vault key, so disk storage never holds them in clear. The vault key
   is derived from the same password and salt at every unlock, so a sealed
   secret still opens after a lock and unlock cycle. */
export async function sealSecret(text) {
  if (!sessionKey) throw withReason('vault_locked');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    sessionKey,
    encoder.encode(String(text)),
  );
  return { v: 1, iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(ciphertext)) };
}

export async function openSecret(sealed) {
  if (!sessionKey) throw withReason('vault_locked');
  if (!sealed || typeof sealed.iv !== 'string' || typeof sealed.data !== 'string') {
    throw withReason('secret_damaged');
  }
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(sealed.iv), tagLength: 128 },
    sessionKey,
    base64ToBytes(sealed.data),
  );
  return decoder.decode(plaintext);
}

/* A sealed copy of the vault, for keeping outside this browser. */
export async function encryptedBackupJSON() {
  let record = null;
  try { record = await idbGet(RECORD_ID); }
  catch { return null; }
  if (!record) return null;
  return JSON.stringify(record, null, 2);
}
