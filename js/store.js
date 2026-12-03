/* ORBIT — application state, persistence and derived calculations. */

import {
  STORAGE_KEY, APP_VERSION, LEVELS, MILESTONES, CATEGORIES, DIFFICULTIES,
  DIFFICULTY_BY_ID, CATEGORY_BY_ID, REWARD, LIBRARY_BY_ID,
} from './data.js';
import { getCachedPayload, isVaultUnlocked, savePayload } from './vault.js';

const listeners = new Set();
let state = null;
let storageAvailable = true;
/* True between a lock and the next unlock: no plaintext state is kept. */
let locked = false;
/* True once this session has read an encrypted payload, so a blank read can
   never be written back over a real vault. */
let hasVault = false;

const AUTO_LOCK_OPTIONS = [0, 1, 5, 15, 30];

const STATUSES = ['available', 'active', 'completed', 'cancelled'];

/* Ids end up in HTML attributes, in data-deleted lists and in sync payloads, so
   they are treated as untrusted input: only a short, boring charset is allowed
   and anything else is replaced with a freshly generated id. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeId(value) {
  return typeof value === 'string' && SAFE_ID.test(value);
}

function uid() {
  return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function blankState() {
  return {
    version: APP_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: { appName: 'ORBIT', reduceMotion: false, compact: false, autoLockMinutes: 5, lockOnBackground: true },
    challenges: [],
    deleted: [],
  };
}

function sanitizeChallenge(raw) {
  if (!raw || typeof raw !== 'object' || !raw.title) return null;
  const xpRaw = Number(raw.xp);
  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const rawTemplate = typeof raw.templateId === 'string' ? raw.templateId.trim() : '';
  return {
    id: isSafeId(rawId) ? rawId : uid(),
    title: String(raw.title).trim().slice(0, 140),
    description: String(raw.description || '').slice(0, 1200),
    notes: String(raw.notes || '').slice(0, 1200),
    category: CATEGORY_BY_ID[raw.category] ? raw.category : 'build',
    difficulty: DIFFICULTY_BY_ID[raw.difficulty] ? raw.difficulty : 'medium',
    xp: Number.isFinite(xpRaw) ? Math.max(0, Math.min(100000, Math.round(xpRaw))) : 0,
    status: STATUSES.includes(raw.status) ? raw.status : 'available',
    templateId: SAFE_TEMPLATE_ID.test(rawTemplate) ? rawTemplate : null,
    deadline: raw.deadline ? String(raw.deadline) : null,
    createdAt: raw.createdAt || new Date().toISOString(),
    activatedAt: raw.activatedAt || null,
    completedAt: raw.completedAt || null,
    cancelledAt: raw.cancelledAt || null,
  };
}

function normalize(raw) {
  const s = blankState();
  if (!raw || typeof raw !== 'object') return s;
  if (raw.settings && typeof raw.settings === 'object') {
    const name = String(raw.settings.appName || '').trim();
    s.settings.appName = (name || 'ORBIT').slice(0, 40);
    s.settings.reduceMotion = !!raw.settings.reduceMotion;
    s.settings.compact = !!raw.settings.compact;
    const autoLock = Number(raw.settings.autoLockMinutes);
    s.settings.autoLockMinutes = AUTO_LOCK_OPTIONS.includes(autoLock) ? autoLock : 5;
    s.settings.lockOnBackground = raw.settings.lockOnBackground !== false;
  }
  s.createdAt = raw.createdAt || s.createdAt;
  const seen = new Set();
  (Array.isArray(raw.challenges) ? raw.challenges : []).forEach((c) => {
    const cs = sanitizeChallenge(c);
    if (cs && !seen.has(cs.id)) { seen.add(cs.id); s.challenges.push(cs); }
  });
  s.challenges.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || a.id.localeCompare(b.id));
  s.deleted = [...new Set((Array.isArray(raw.deleted) ? raw.deleted : [])
    .filter((id) => isSafeId(id)))].slice(-400);
  s.updatedAt = raw.updatedAt || s.updatedAt;
  return s;
}

/* Once the vault is unlocked, storage is the decrypted payload held in memory.
   The plaintext localStorage key is only a fallback for data that has not been
   migrated yet; the vault removes it after a verified migration. */
function readStorage() {
  if (locked) return null;
  if (isVaultUnlocked()) { hasVault = true; return getCachedPayload(); }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn('[ORBIT] Could not read saved data.', err);
    return null;
  }
}

function writeStorage() {
  if (locked) return;
  /* The vault exists but is not open: never fall back to plaintext, and never
     save an empty state in its place. */
  if (hasVault && !isVaultUnlocked()) return;
  if (isVaultUnlocked()) {
    savePayload(state).then((ok) => { storageAvailable = ok; });
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageAvailable = true;
  } catch (err) {
    storageAvailable = false;
    console.warn('[ORBIT] Could not save data to local storage.', err);
  }
}

function commit() {
  if (locked) return;
  state.updatedAt = new Date().toISOString();
  writeStorage();
  listeners.forEach((fn) => {
    try { fn(state); } catch (err) { console.error(err); }
  });
}

export function getState() {
  /* While locked, hand out a throwaway blank state: nothing of the real data
     is reachable and nothing can be written back over the vault. */
  if (locked) return normalize(blankState());
  if (!state) {
    const raw = readStorage();
    /* A vault exists but cannot be read: hand out a throwaway blank instead of
       caching it as the real state. */
    if (!raw && hasVault && !isVaultUnlocked()) return normalize(blankState());
    state = normalize(raw || blankState());
  }
  return state;
}

/* ----------------------------- lock and resume ----------------------------- */

export function isLocked() { return locked && !isVaultUnlocked(); }

/* Called after the key has been dropped: forget the decrypted state. */
export function clearSensitiveState() {
  locked = true;
  state = null;
}
export function hasVaultSession() { return hasVault; }

/* Called once the vault is unlocked again: rebuild state from the decrypted
   payload, so the app continues exactly where it was. */
export function resumeFromVault() {
  if (!isVaultUnlocked()) return false;
  hasVault = true;
  locked = false;
  state = null;
  return true;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isStorageAvailable() { return storageAvailable; }

/* ----------------------------- mutations ----------------------------- */

export function addChallenge(input) {
  const ch = sanitizeChallenge({
    ...input,
    id: uid(),
    status: 'available',
    createdAt: new Date().toISOString(),
  });
  if (!ch) return null;
  getState().challenges.unshift(ch);
  commit();
  return ch;
}

export function addFromLibrary(templateId) {
  const tpl = LIBRARY_BY_ID[templateId];
  if (!tpl) return null;
  return addChallenge({
    title: tpl.title,
    description: tpl.description,
    category: tpl.category,
    difficulty: tpl.difficulty,
    xp: tpl.xp,
    templateId: tpl.id,
  });
}

export function updateChallenge(id, patch) {
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch || ch.status === 'completed' || ch.status === 'cancelled') return null;
  if (patch.title !== undefined) ch.title = String(patch.title).trim().slice(0, 140);
  if (patch.description !== undefined) ch.description = String(patch.description).slice(0, 1200);
  if (patch.notes !== undefined) ch.notes = String(patch.notes).slice(0, 1200);
  if (patch.category !== undefined && CATEGORY_BY_ID[patch.category]) ch.category = patch.category;
  if (patch.difficulty !== undefined && DIFFICULTY_BY_ID[patch.difficulty]) ch.difficulty = patch.difficulty;
  if (patch.xp !== undefined) ch.xp = Math.max(0, Math.min(100000, Math.round(Number(patch.xp) || 0)));
  if (patch.deadline !== undefined) ch.deadline = patch.deadline || null;
  commit();
  return ch;
}

export function activateChallenge(id) {
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch || ch.status === 'completed' || ch.status === 'cancelled') return null;
  if (ch.status === 'active') return ch;
  ch.status = 'active';
  ch.activatedAt = new Date().toISOString();
  commit();
  return ch;
}

export function cancelChallenge(id) {
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch || ch.status !== 'active') return null;
  ch.status = 'cancelled';
  ch.cancelledAt = new Date().toISOString();
  commit();
  return ch;
}

export function deleteChallenge(id) {
  const s = getState();
  const ch = s.challenges.find((c) => c.id === id);
  if (!ch || ch.status === 'completed') return false;
  s.challenges = s.challenges.filter((c) => c.id !== id);
  /* Remember the deletion so a later sync cannot bring it back. */
  s.deleted = [...new Set([...(s.deleted || []), id])].slice(-400);
  commit();
  return true;
}

export function completeChallenge(id) {
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch || ch.status === 'completed' || ch.status === 'cancelled') return null;
  const xpBefore = totalXP();
  const levelBefore = levelInfo(xpBefore);
  const unlockedBefore = new Set(milestonesInfo(xpBefore).filter((m) => m.unlocked).map((m) => m.id));

  ch.status = 'completed';
  ch.completedAt = new Date().toISOString();

  const xpAfter = totalXP();
  const levelAfter = levelInfo(xpAfter);
  const unlockedAfter = milestonesInfo(xpAfter).filter((m) => m.unlocked && !unlockedBefore.has(m.id));
  commit();
  return {
    challenge: ch,
    xpGained: ch.xp,
    xpBefore, xpAfter,
    levelBefore, levelAfter,
    leveledUp: levelAfter.level > levelBefore.level,
    milestones: unlockedAfter,
    rewardUnlocked: rewardStatus().unlocked,
  };
}

export function updateSettings(patch) {
  const s = getState();
  if (patch.appName !== undefined) {
    const clean = String(patch.appName).trim().slice(0, 40);
    s.settings.appName = clean || 'ORBIT';
  }
  if (patch.reduceMotion !== undefined) s.settings.reduceMotion = !!patch.reduceMotion;
  if (patch.compact !== undefined) s.settings.compact = !!patch.compact;
  if (patch.autoLockMinutes !== undefined) {
    const autoLock = Number(patch.autoLockMinutes);
    if (AUTO_LOCK_OPTIONS.includes(autoLock)) s.settings.autoLockMinutes = autoLock;
  }
  if (patch.lockOnBackground !== undefined) s.settings.lockOnBackground = !!patch.lockOnBackground;
  commit();
}

export function resetAll() {
  const removed = getState().challenges.map((c) => c.id);
  state = blankState();
  state.deleted = [...new Set([...(state.deleted || []), ...removed])].slice(-400);
  commit();
}

export function exportPayload() {
  const s = getState();
  return {
    app: 'ORBIT',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: s.settings,
    challenges: s.challenges,
    deleted: s.deleted || [],
  };
}

export function importPayload(text) {
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { return { ok: false, error: 'That file is not valid JSON.' }; }

  const list = Array.isArray(parsed) ? parsed : parsed && parsed.challenges;
  if (!Array.isArray(list)) return { ok: false, error: 'No challenges found in this file.' };

  const next = normalize({
    settings: (parsed && parsed.settings) || getState().settings,
    challenges: list,
    deleted: parsed && parsed.deleted,
    createdAt: parsed && parsed.createdAt,
  });
  state = next;
  commit();
  return { ok: true, count: next.challenges.length };
}

/* ----------------------------- selectors ----------------------------- */

export function totalXP(s = getState()) {
  return s.challenges
    .filter((c) => c.status === 'completed')
    .reduce((sum, c) => sum + (Number(c.xp) || 0), 0);
}

export function levelInfo(xp) {
  const total = Math.max(0, Math.round(xp) || 0);
  let idx = 0;
  for (let i = 0; i < LEVELS.length; i++) if (total >= LEVELS[i].xp) idx = i;
  const cur = LEVELS[idx];
  const next = LEVELS[idx + 1] || null;
  if (!next) {
    return {
      level: cur.level, name: cur.name, min: cur.xp, maxXp: cur.xp, next: null,
      isMax: true, progress: 1, toNext: 0, span: 0, into: total - cur.xp, total,
    };
  }
  const span = next.xp - cur.xp;
  const into = total - cur.xp;
  return {
    level: cur.level, name: cur.name, min: cur.xp, next, isMax: false,
    progress: Math.min(1, Math.max(0, into / span)), toNext: next.xp - total,
    span, into, total,
  };
}

export function milestonesInfo(xp) {
  return MILESTONES.map((m) => ({
    ...m,
    unlocked: xp >= m.xp,
    progress: Math.min(1, xp / m.xp),
    remaining: Math.max(0, m.xp - xp),
  }));
}

export function nextMilestone(xp) {
  return milestonesInfo(xp).find((m) => !m.unlocked) || null;
}

export function categoryBreakdown(s = getState()) {
  return CATEGORIES.map((cat) => {
    const done = s.challenges.filter((c) => c.status === 'completed' && c.category === cat.id);
    return {
      ...cat,
      xp: done.reduce((a, c) => a + c.xp, 0),
      count: done.length,
    };
  });
}

export function difficultyBreakdown(s = getState()) {
  return DIFFICULTIES.map((d) => ({
    ...d,
    count: s.challenges.filter((c) => c.status === 'completed' && c.difficulty === d.id).length,
  }));
}

export function monthlyXP(s = getState(), months = 6) {
  const now = new Date();
  const buckets = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    buckets.push({ key, label: d.toLocaleString('en-US', { month: 'short' }), xp: 0, count: 0 });
  }
  const byKey = Object.fromEntries(buckets.map((b) => [b.key, b]));
  s.challenges.forEach((c) => {
    if (c.status !== 'completed' || !c.completedAt) return;
    const d = new Date(c.completedAt);
    if (Number.isNaN(d.getTime())) return;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (byKey[key]) { byKey[key].xp += c.xp; byKey[key].count += 1; }
  });
  return buckets;
}

export function rewardStatus(s = getState()) {
  const xp = totalXP(s);
  const completed = s.challenges.filter((c) => c.status === 'completed');
  const cats = [...new Set(completed.map((c) => c.category))];
  const hasEpic = completed.some((c) => c.difficulty === 'epic' || c.difficulty === 'legendary');
  const conditions = REWARD.requirements.map((r) => {
    if (r.id === 'xp') return { ...r, met: xp >= REWARD.xp, detailValue: `${Math.min(xp, REWARD.xp).toLocaleString()} / ${REWARD.xp.toLocaleString()} XP` };
    if (r.id === 'categories') return { ...r, met: cats.length >= 3, detailValue: `${cats.length} of 6 categories` };
    return { ...r, met: hasEpic, detailValue: hasEpic ? 'Completed' : 'Not yet' };
  });
  return {
    xp,
    required: REWARD.xp,
    pct: Math.min(100, (xp / REWARD.xp) * 100),
    categories: cats,
    hasEpic,
    conditions,
    unlocked: xp >= REWARD.xp && cats.length >= 3 && hasEpic,
  };
}

/* ----------------------------- cross-device sync ----------------------------- */

const STATUS_RANK = { completed: 3, active: 2, available: 1, cancelled: 0 };

function activityTime(c) {
  return Math.max(
    0,
    ...['completedAt', 'cancelledAt', 'activatedAt', 'createdAt']
      .map((key) => (c[key] ? new Date(c[key]).getTime() : 0))
      .filter((t) => Number.isFinite(t)),
  );
}

/* Which copy of the same challenge wins when two devices disagree. */
function preferredChallenge(a, b) {
  const rankA = STATUS_RANK[a.status] || 0;
  const rankB = STATUS_RANK[b.status] || 0;
  if (rankA !== rankB) return rankA > rankB ? a : b;
  return activityTime(b) > activityTime(a) ? b : a;
}

/* A canonical, comparable payload of everything worth syncing. */
export function canonicalPayload(src = getState()) {
  const challenges = (src.challenges || []).map((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    notes: c.notes,
    category: c.category,
    difficulty: c.difficulty,
    xp: c.xp,
    status: c.status,
    templateId: c.templateId || null,
    deadline: c.deadline || null,
    createdAt: c.createdAt,
    activatedAt: c.activatedAt || null,
    completedAt: c.completedAt || null,
    cancelledAt: c.cancelledAt || null,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));

  return {
    app: 'ORBIT',
    version: APP_VERSION,
    createdAt: src.createdAt || '',
    updatedAt: src.updatedAt || '',
    settings: {
      appName: (src.settings && src.settings.appName) || 'ORBIT',
      reduceMotion: !!(src.settings && src.settings.reduceMotion),
      compact: !!(src.settings && src.settings.compact),
      autoLockMinutes: (src.settings && Number(src.settings.autoLockMinutes)) || 0,
      lockOnBackground: !(src.settings && src.settings.lockOnBackground === false),
    },
    challenges,
    deleted: [...new Set(src.deleted || [])].sort(),
  };
}

/* Comparison ignores the timestamp, so a sync that changed nothing is a no-op. */
export function payloadString(src) {
  const payload = canonicalPayload(src);
  delete payload.updatedAt;
  return JSON.stringify(payload);
}

/* Merge a payload from another device into this one: challenges are united by
   id, deletions are honoured on both sides, settings follow the freshest copy. */
export function mergePayload(payload) {
  const local = getState();
  const remote = normalize({
    settings: payload && payload.settings,
    challenges: payload && payload.challenges,
    deleted: payload && payload.deleted,
    createdAt: payload && payload.createdAt,
  });

  const map = new Map();
  remote.challenges.forEach((c) => map.set(c.id, c));
  local.challenges.forEach((c) => {
    const existing = map.get(c.id);
    map.set(c.id, existing ? preferredChallenge(existing, c) : c);
  });

  const deleted = [...new Set([...(local.deleted || []), ...(remote.deleted || [])])].slice(-400);
  const gone = new Set(deleted);
  const challenges = [...map.values()]
    .filter((c) => !gone.has(c.id))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || a.id.localeCompare(b.id));

  const remoteStamp = payload && payload.updatedAt ? new Date(payload.updatedAt).getTime() : 0;
  const localStamp = local.updatedAt ? new Date(local.updatedAt).getTime() : 0;
  const remoteSettings = (payload && payload.settings) || null;
  let settings = local.settings;
  if (remoteStamp > localStamp) {
    settings = { ...local.settings, ...(remoteSettings || {}) };
  } else if (remoteStamp === localStamp && remoteSettings) {
    /* Equal timestamps: pick one deterministically, or two devices would keep
       pushing the same difference at each other forever. */
    if (JSON.stringify(remoteSettings) > JSON.stringify(local.settings)) {
      settings = { ...local.settings, ...remoteSettings };
    }
  }

  /* Both devices must describe the same timeline, otherwise every sync looks
     like a change and pushes again (and a lost push can drop a deletion). */
  const createdStamps = [local.createdAt, payload && payload.createdAt]
    .filter((v) => typeof v === 'string' && v)
    .sort();

  state = normalize({
    settings,
    challenges,
    deleted,
    createdAt: createdStamps[0] || new Date().toISOString(),
    updatedAt: new Date(Math.max(remoteStamp, localStamp)).toISOString(),
  });
  commit();
  return state;
}

export function summary(s = getState()) {
  const xp = totalXP(s);
  const active = s.challenges.filter((c) => c.status === 'active');
  const completed = s.challenges
    .filter((c) => c.status === 'completed')
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  const available = s.challenges.filter((c) => c.status === 'available');
  const cancelled = s.challenges.filter((c) => c.status === 'cancelled');
  const level = levelInfo(xp);
  const reward = rewardStatus(s);
  return {
    xp, level, active, completed, available, cancelled,
    totalStarted: active.length + completed.length + cancelled.length,
    completionRate: active.length + completed.length + cancelled.length
      ? Math.round((completed.length / (active.length + completed.length + cancelled.length)) * 100)
      : 0,
    milestones: milestonesInfo(xp),
    nextMilestone: nextMilestone(xp),
    reward,
    categoryBreakdown: categoryBreakdown(s),
    difficultyBreakdown: difficultyBreakdown(s),
    monthly: monthlyXP(s),
  };
}
