/* ORBIT — automatic locking.

   The vault key lives in memory only, so locking simply drops it: the screen is
   emptied, the decrypted state is forgotten, and the unlock screen takes over.
   Everything already saved is encrypted in IndexedDB, so nothing is lost — the
   next unlock reads it back and the app continues where it was. */

import {
  getState, isLocked, clearSensitiveState, resumeFromVault,
} from './store.js';
import { isVaultUnlocked, lockVault } from './vault.js';
import { showLockScreen } from './lock.js';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'];
const CHECK_EVERY_MS = 5000;
const ACTIVITY_THROTTLE_MS = 1000;

let lastActivity = Date.now();
let lastRecorded = 0;
let locking = false;
let wired = false;
let onResume = null;

function noteActivity() {
  const now = Date.now();
  if (now - lastRecorded < ACTIVITY_THROTTLE_MS) return;
  lastRecorded = now;
  lastActivity = now;
}

function idleLimitMs() {
  const minutes = Number(getState().settings.autoLockMinutes);
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60000 : 0;
}

function locksOnBackground() {
  return getState().settings.lockOnBackground !== false;
}

/* Remove everything rendered from the decrypted data before the gate appears. */
function wipeScreen() {
  ['view', 'modal-root', 'toast-root'].forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.innerHTML = '';
  });
  document.querySelectorAll('.xp-burst, .spark').forEach((node) => node.remove());
}

export async function lockNow(reason = 'manual') {
  if (locking || !isVaultUnlocked()) return false;
  locking = true;
  try {
    wipeScreen();
    /* Refuse state reads and writes from this moment, then let the queued
       encrypted writes finish before the key is dropped. */
    clearSensitiveState();
    const lockedOk = await lockVault();
    if (!lockedOk) {
      resumeFromVault();
      if (typeof onResume === 'function') onResume();
      return false;
    }
    await showLockScreen(reason);
    resumeFromVault();
    lastActivity = Date.now();
    if (typeof onResume === 'function') onResume();
    return true;
  } finally {
    locking = false;
  }
}

function tick() {
  if (locking || !isVaultUnlocked() || isLocked()) return;
  const limit = idleLimitMs();
  if (limit && Date.now() - lastActivity >= limit) lockNow('idle');
}

function handleVisibility() {
  if (document.visibilityState === 'hidden') {
    if (locksOnBackground()) lockNow('background');
  } else {
    lastActivity = Date.now();
  }
}

export function initAutoLock({ onResume: resumeHandler } = {}) {
  onResume = typeof resumeHandler === 'function' ? resumeHandler : onResume;
  if (wired) return;
  wired = true;
  lastActivity = Date.now();
  ACTIVITY_EVENTS.forEach((name) => {
    window.addEventListener(name, noteActivity, { passive: true });
  });
  document.addEventListener('visibilitychange', handleVisibility);
  setInterval(tick, CHECK_EVERY_MS);
}
