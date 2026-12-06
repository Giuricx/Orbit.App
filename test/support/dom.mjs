/* Minimal browser surface for the sync client tests: storage, events, online
   state. Enough for js/sync.js, nothing more. */

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
  clear() { this.map.clear(); }
}

export const storage = new FakeStorage();

globalThis.localStorage = storage;

globalThis.navigator ??= {};
globalThis.navigator.onLine = true;

const listeners = new Map();

globalThis.document = {
  dispatchEvent(event) {
    for (const handler of listeners.get(event.type) || []) handler(event);
    return true;
  },
  addEventListener(type, handler) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(handler);
  },
  removeEventListener(type, handler) {
    listeners.get(type)?.delete(handler);
  },
};

globalThis.CustomEvent ??= class CustomEvent {
  constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
};

globalThis.window = {
  addEventListener() {},
};
