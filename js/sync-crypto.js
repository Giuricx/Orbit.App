/* ORBIT — sync crypto.

   Everything the sync API stores goes through here. Two separate values are
   derived from the same sync code:

     - the lookup id, a plain SHA-256 of the code with a fixed prefix. It is the
       only thing sent to the server, so the server can find the record without
       ever learning the key.
     - the AES-256-GCM key, derived with PBKDF2-HMAC-SHA-256 from the code and a
       per-space salt. It never leaves the device.

   The code carries 80 bits of entropy (16 characters from a 31-letter
   alphabet), so the lookup id cannot be reversed by brute force and a database
   dump holds nothing readable. */

export const KDF_ITERATIONS = 310000;
export const MIN_KDF_ITERATIONS = 210000;
export const MAX_KDF_ITERATIONS = 600000;

const ENVELOPE_VERSION = 1;
const ENVELOPE_KIND = 'sync';
const ID_PREFIX = 'orbit-sync-id-v1:';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

export function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/* What the server indexes the record by: a one-way hash of the code. */
export async function syncId(code) {
  const clean = normalizeCode(code);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(ID_PREFIX + clean));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newSalt() {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(code, salt, iterations) {
  const saltBytes = base64ToBytes(salt);
  if (!saltBytes.length) throw withReason('bad_salt');
  const cost = Math.min(
    MAX_KDF_ITERATIONS,
    Math.max(MIN_KDF_ITERATIONS, Number(iterations) || KDF_ITERATIONS),
  );
  const base = await crypto.subtle.importKey(
    'raw', encoder.encode(normalizeCode(code)), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: cost, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/* A fresh IV per message, never reused with the same key. */
export async function sealPayload(payload, key, { salt, iterations }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(payload));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 }, key, plaintext,
  );
  return {
    v: ENVELOPE_VERSION,
    app: 'ORBIT',
    kind: ENVELOPE_KIND,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: Number(iterations) || KDF_ITERATIONS,
      salt: String(salt),
    },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(sealed)),
  };
}

/* A tampered envelope, a wrong code or a different key all fail the GCM tag and
   surface as `wrong_code`: there is no partial or unauthenticated result. */
export async function openPayload(envelope, key) {
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.cipher.iv), tagLength: 128 },
      key,
      base64ToBytes(envelope.data),
    );
    const payload = JSON.parse(decoder.decode(plaintext));
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.challenges)) {
      throw new Error('unexpected_shape');
    }
    return payload;
  } catch (err) {
    throw withReason('wrong_code', err);
  }
}

/* The shape the client sends and the Worker accepts. Kept identical in
   worker/index.js: a server that cannot read the data can still refuse junk. */
export function isEnvelope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Number(value.v) !== ENVELOPE_VERSION) return false;
  if (value.kind !== ENVELOPE_KIND) return false;
  const kdf = value.kdf;
  const cipher = value.cipher;
  if (!kdf || kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256') return false;
  const iterations = Number(kdf.iterations);
  if (!Number.isInteger(iterations)) return false;
  if (iterations < MIN_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) return false;
  if (typeof kdf.salt !== 'string' || !/^[A-Za-z0-9+/]{20,}={0,2}$/.test(kdf.salt)) return false;
  if (!cipher || cipher.name !== 'AES-GCM') return false;
  if (typeof cipher.iv !== 'string' || !/^[A-Za-z0-9+/]{16}={0,2}$/.test(cipher.iv)) return false;
  if (typeof value.data !== 'string') return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value.data) && value.data.length >= 24;
}

/* Snapshots written before the payload was encrypted. Read once, migrated on
   the next push, then deleted from the server. */
export function isLegacyPayload(value) {
  return !!value && typeof value === 'object' && Array.isArray(value.challenges);
}
