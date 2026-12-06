/* Access-gate helpers for the tests: the passphrase the Worker sees, and the
   cookie a browser would hold after unlocking. Both are test-only values. */

export const TEST_PASS = 'test-only-passphrase';

export async function gateCookie(pass = TEST_PASS) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`orbit-gate-v1:${pass}`),
  );
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `orbit_gate=${hex}`;
}

export async function gateEnv(extra = {}, pass = TEST_PASS) {
  return { ORBIT_PASS: pass, ...extra };
}
