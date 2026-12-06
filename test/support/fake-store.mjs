/* Stand-in for js/store.js: the sync client only needs a state to send, a
   deterministic comparison string, and a merge that replaces the copy. */

let state = {
  app: 'ORBIT',
  version: '1.0.0',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  settings: { appName: 'ORBIT', reduceMotion: false, compact: false, autoLockMinutes: 5, lockOnBackground: true },
  challenges: [],
  deleted: [],
};
let locked = false;

const clone = (value) => JSON.parse(JSON.stringify(value));

export function getState() { return state; }
export function isLocked() { return locked; }
export function subscribe() { return () => {}; }
export function canonicalPayload(src = state) { return clone(src); }

export function payloadString(src = state) {
  const payload = clone(src);
  delete payload.updatedAt;
  return JSON.stringify(payload);
}

export function mergePayload(payload) { state = clone(payload); }

/* Test helpers, not part of the real module. */
export function __setState(next) { state = clone(next); }
export function __setLocked(next) { locked = !!next; }
export function __state() { return state; }
