/* Stand-in for the two vault functions the sync client uses. It seals the sync
   code with a real AES-GCM key, so the tests can check that nothing readable is
   written to storage, and it refuses while "locked" like the real vault. */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
let unlocked = true;

const toB64 = (bytes) => Buffer.from(bytes).toString('base64');
const fromB64 = (text) => new Uint8Array(Buffer.from(String(text), 'base64'));

export async function sealSecret(text) {
  if (!unlocked) throw new Error('vault_locked');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(String(text)));
  return { v: 1, iv: toB64(iv), data: toB64(new Uint8Array(sealed)) };
}

export async function openSecret(sealed) {
  if (!unlocked) throw new Error('vault_locked');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(sealed.iv) }, key, fromB64(sealed.data),
  );
  return decoder.decode(plain);
}

/* Test helpers. */
export function __lock(next) { unlocked = !next; }
export function __resetKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    .then((next) => { key = next; });
}
