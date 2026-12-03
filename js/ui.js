/* ORBIT — shared UI helpers: formatting, pills, modals, toasts, challenge flows. */

import {
  CATEGORY_BY_ID, DIFFICULTY_BY_ID, DIFFICULTIES, CATEGORIES, APP_VERSION,
} from './data.js';
import {
  getState, addChallenge, addFromLibrary, updateChallenge, activateChallenge,
  cancelChallenge, completeChallenge, deleteChallenge, totalXP, rewardStatus, isSafeId,
} from './store.js';
import { icon } from './icons.js';

/* ----------------------------- formatting ----------------------------- */

const HTML_ESCAPES = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

/* Text content escape. */
export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/* Attribute escape: same character set, used for every value interpolated into
   a quoted attribute (data-id, value, style variables). Keeping it separate
   makes the intent explicit at each call site, so a new attribute can never be
   written without escaping just because it "looked like" text. */
export function escAttr(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

export function num(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

export function fmtDate(iso, withYear = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
  });
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${fmtDate(iso)} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export function todayInput() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayDiff(dateStr) {
  const today = new Date(todayInput() + 'T00:00:00');
  const target = new Date(String(dateStr) + 'T00:00:00');
  return Math.round((target - today) / 86400000);
}

export function deadlineMeta(ch) {
  if (!ch.deadline) return null;
  const diff = dayDiff(ch.deadline);
  const over = diff < 0 && ch.status !== 'completed' && ch.status !== 'cancelled';
  let label;
  if (diff === 0) label = 'Due today';
  else if (diff === 1) label = 'Due tomorrow';
  else if (diff > 1) label = `Due in ${diff} days`;
  else if (diff === -1) label = '1 day overdue';
  else label = `${Math.abs(diff)} days overdue`;
  return { label, over, date: fmtDate(ch.deadline) };
}

/* ----------------------------- pills ----------------------------- */

export function catPill(categoryId) {
  const c = CATEGORY_BY_ID[categoryId];
  if (!c) return '';
  return `<span class="pill cat" style="color:${c.color}"><span class="dot"></span>${esc(c.label)}</span>`;
}

export function diffPill(difficultyId) {
  const d = DIFFICULTY_BY_ID[difficultyId];
  if (!d) return '';
  return `<span class="pill" style="color:${d.color}"><span class="dot"></span>${esc(d.label)}</span>`;
}

export function statusPill(status) {
  const labels = { available: 'Available', active: 'Active', completed: 'Completed', cancelled: 'Cancelled' };
  return `<span class="pill status-${status}">${esc(labels[status] || status)}</span>`;
}

/* ----------------------------- modal ----------------------------- */

let modalKeyHandler = null;
let lastFocused = null;
let activeModal = null;

export function openModal(opts) {
  const { title, subtitle = '', body = '', footer = '', wide = false, onMount } = opts;
  closeModal(true);
  lastFocused = document.activeElement;

  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" data-modal-backdrop>
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-head">
          <div>
            <div class="modal-title" id="modal-title">${esc(title)}</div>
            ${subtitle ? `<div class="modal-sub">${esc(subtitle)}</div>` : ''}
          </div>
          <button class="modal-close" type="button" data-modal-close aria-label="Close dialog">${icon('x')}</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
      </div>
    </div>`;

  const backdrop = root.querySelector('[data-modal-backdrop]');
  const modal = root.querySelector('.modal');

  const close = () => closeModal();
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  root.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  modalKeyHandler = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const focusables = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    }
  };
  document.addEventListener('keydown', modalKeyHandler);
  document.body.style.overflow = 'hidden';
  activeModal = { close };

  if (onMount) onMount(modal, close);
  const firstField = modal.querySelector('.modal-body input, .modal-body select, .modal-body textarea');
  if (firstField) setTimeout(() => firstField.focus({ preventScroll: true }), 50);
  return close;
}

export function closeModal(silent = false) {
  const root = document.getElementById('modal-root');
  if (modalKeyHandler) {
    document.removeEventListener('keydown', modalKeyHandler);
    modalKeyHandler = null;
  }
  document.body.style.overflow = '';
  if (root) root.innerHTML = '';
  activeModal = null;
  if (!silent && lastFocused && typeof lastFocused.focus === 'function') {
    try { lastFocused.focus({ preventScroll: true }); } catch { /* noop */ }
  }
  lastFocused = null;
}

export function isModalOpen() { return !!activeModal; }

export function openConfirm({ title, body, confirmLabel = 'Confirm', danger = false, onConfirm }) {
  const close = openModal({
    title,
    body: `<div class="callout ${danger ? 'danger' : ''}">${icon('info')}<div>${body}</div></div>`,
    footer: `<button class="btn" type="button" data-modal-close>Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm>${esc(confirmLabel)}</button>`,
  });
  const confirmBtn = document.querySelector('[data-confirm]');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => { close(); onConfirm(); });
  }
}

/* ----------------------------- toasts / celebration ----------------------------- */

export function toast({ title, body = '', iconName = 'check', variant = '', timeout = 4200 }) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.innerHTML = `<div class="t-ico">${icon(iconName)}</div>
    <div style="flex:1;min-width:0">
      <div class="t-title">${esc(title)}</div>
      ${body ? `<div class="t-body">${esc(body)}</div>` : ''}
    </div>`;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 280);
  }, timeout);
}

export function celebrateXP({ xp, subtitle = '' }) {
  const reduced = document.body.classList.contains('reduce-motion');
  const burst = document.createElement('div');
  burst.className = 'xp-burst';
  burst.innerHTML = `<div class="xb-num">+${num(xp)}</div>
    <div class="xb-label">XP earned</div>
    ${subtitle ? `<div class="xb-sub">${esc(subtitle)}</div>` : ''}`;
  document.body.appendChild(burst);

  if (!reduced) {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight * 0.34;
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      s.className = 'spark';
      const angle = (Math.PI * 2 * i) / 16 + Math.random() * 0.5;
      const dist = 70 + Math.random() * 110;
      s.style.left = `${cx}px`;
      s.style.top = `${cy}px`;
      s.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      s.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
      s.style.animationDelay = `${Math.random() * 0.12}s`;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 1200);
    }
  }

  setTimeout(() => burst.classList.add('fade'), 1500);
  setTimeout(() => burst.remove(), 2050);
}

/* ----------------------------- challenge actions ----------------------------- */

export function completeFlow(id) {
  const before = getState().challenges.find((c) => c.id === id);
  if (!before) return;
  const result = completeChallenge(id);
  if (!result) return;

  celebrateXP({ xp: result.xpGained, subtitle: before.title });

  if (result.leveledUp) {
    setTimeout(() => toast({
      title: `Level ${result.levelAfter.level} — ${result.levelAfter.name}`,
      body: 'Your trajectory just advanced.',
      iconName: 'sparkle',
      timeout: 6000,
    }), 500);
  }
  result.milestones.forEach((m, i) => {
    setTimeout(() => toast({
      title: `Milestone unlocked — ${m.name}`,
      body: `${num(m.xp)} XP badge added to your collection.`,
      iconName: 'award',
      timeout: 6000,
    }), 900 + i * 350);
  });
  if (result.rewardUnlocked) {
    setTimeout(() => toast({
      title: 'PROJECT: MAC unlocked',
      body: 'All conditions complete. Your reward is ready on the Reward page.',
      iconName: 'trophy',
      timeout: 7000,
    }), 1400);
  }
}

const CHALLENGE_OPS = new Set(['detail', 'edit', 'activate', 'complete', 'cancel', 'delete']);

export function handleChallengeAction(op, id) {
  /* Both values arrive from the DOM: only known operations and well-formed ids
     ever reach the store. */
  if (!CHALLENGE_OPS.has(op) || !isSafeId(id)) return;
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch) return;

  switch (op) {
    case 'detail': openChallengeDetail(id); break;
    case 'edit': openChallengeForm(id); break;
    case 'activate': {
      const res = activateChallenge(id);
      if (res) toast({ title: 'Challenge activated', body: res.title, iconName: 'play' });
      break;
    }
    case 'complete': completeFlow(id); break;
    case 'cancel': {
      openConfirm({
        title: 'Cancel this challenge?',
        body: `"${esc(ch.title)}" will move to cancelled. You keep every XP you have already earned — nothing is lost.`,
        confirmLabel: 'Cancel challenge',
        onConfirm: () => {
          const res = cancelChallenge(id);
          if (res) toast({ title: 'Challenge cancelled', body: 'No XP was lost.', iconName: 'x' });
        },
      });
      break;
    }
    case 'delete': {
      openConfirm({
        title: 'Delete this challenge?',
        body: `"${esc(ch.title)}" will be removed permanently. This cannot be undone.`,
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: () => {
          if (deleteChallenge(id)) toast({ title: 'Challenge deleted', iconName: 'trash' });
        },
      });
      break;
    }
    default: break;
  }
}

/* ----------------------------- challenge cards ----------------------------- */

export function challengeCard(ch) {
  const cat = CATEGORY_BY_ID[ch.category] || CATEGORIES[0];
  const dl = deadlineMeta(ch);
  const actions = [];

  if (ch.status === 'available') {
    actions.push(`<button class="btn btn-sm btn-primary" type="button" data-op="activate" data-id="${escAttr(ch.id)}">Activate</button>`);
    actions.push(`<button class="btn btn-sm" type="button" data-op="edit" data-id="${escAttr(ch.id)}" aria-label="Edit challenge">${icon('edit')}</button>`);
  } else if (ch.status === 'active') {
    actions.push(`<button class="btn btn-sm btn-primary" type="button" data-op="complete" data-id="${escAttr(ch.id)}">Complete</button>`);
    actions.push(`<button class="btn btn-sm" type="button" data-op="cancel" data-id="${escAttr(ch.id)}" aria-label="Cancel challenge">${icon('x')}</button>`);
  } else if (ch.status === 'cancelled') {
    actions.push(`<button class="btn btn-sm" type="button" data-op="delete" data-id="${escAttr(ch.id)}" aria-label="Delete challenge">${icon('trash')}</button>`);
  }

  const metaLine = ch.status === 'completed'
    ? `Completed ${fmtDate(ch.completedAt, false)}`
    : ch.status === 'cancelled'
      ? `Cancelled ${fmtDate(ch.cancelledAt, false)}`
      : `Added ${fmtDate(ch.createdAt, false)}`;

  return `<article class="ch-card ${ch.status}" style="--cat-color:${cat.color}">
    <div class="ch-card-top">
      <div style="min-width:0">
        <div class="ch-card-meta" style="margin-bottom:8px">${catPill(ch.category)}${statusPill(ch.status)}</div>
        <h3 class="ch-card-title">${esc(ch.title)}</h3>
      </div>
      <span class="xp-tag">${num(ch.xp)}<small>XP</small></span>
    </div>
    <p class="ch-card-desc">${esc(ch.description || 'No description.')}</p>
    <div class="ch-card-meta">
      ${diffPill(ch.difficulty)}
      ${ch.deadline && ch.status !== 'completed' ? `<span class="pill ${dl && dl.over ? 'due-over' : ''}">${esc(dl.label)}</span>` : ''}
    </div>
    <div class="ch-card-foot">
      <span class="small muted">${metaLine}</span>
      <div class="ch-card-actions">
        <button class="btn btn-sm btn-ghost" type="button" data-op="detail" data-id="${escAttr(ch.id)}">Details</button>
        ${actions.join('')}
      </div>
    </div>
  </article>`;
}

/* ----------------------------- detail modal ----------------------------- */

export function openChallengeDetail(id) {
  const ch = getState().challenges.find((c) => c.id === id);
  if (!ch) return;
  const cat = CATEGORY_BY_ID[ch.category];

  const actionButtons = [];
  if (ch.status === 'available') {
    actionButtons.push(`<button class="btn btn-primary" type="button" data-op="activate" data-id="${escAttr(id)}">${icon('play')} Activate</button>`);
    actionButtons.push(`<button class="btn" type="button" data-op="edit" data-id="${escAttr(id)}">${icon('edit')} Edit</button>`);
    actionButtons.push(`<button class="btn btn-danger" type="button" data-op="delete" data-id="${escAttr(id)}">${icon('trash')} Delete</button>`);
  } else if (ch.status === 'active') {
    actionButtons.push(`<button class="btn btn-primary" type="button" data-op="complete" data-id="${escAttr(id)}">${icon('check')} Complete challenge</button>`);
    actionButtons.push(`<button class="btn" type="button" data-op="edit" data-id="${escAttr(id)}">${icon('edit')} Edit</button>`);
    actionButtons.push(`<button class="btn btn-danger" type="button" data-op="cancel" data-id="${escAttr(id)}">Cancel</button>`);
  } else if (ch.status === 'cancelled') {
    actionButtons.push(`<button class="btn btn-danger" type="button" data-op="delete" data-id="${escAttr(id)}">${icon('trash')} Delete</button>`);
  }

  const body = `
    <div class="ch-card-meta" style="margin-bottom:12px">${catPill(ch.category)}${diffPill(ch.difficulty)}${statusPill(ch.status)}</div>
    ${ch.description ? `<p class="detail-note">${esc(ch.description)}</p>` : ''}
    ${ch.notes ? `<div class="callout" style="margin-top:12px">${icon('info')}<div><strong style="display:block;color:var(--text);margin-bottom:2px">Notes</strong>${esc(ch.notes)}</div></div>` : ''}
    <div class="detail-grid" style="margin-top:16px">
      <div class="detail-item"><div class="dt">XP reward</div><div class="dd mono" style="color:var(--accent-3)">${num(ch.xp)} XP</div></div>
      <div class="detail-item"><div class="dt">Category</div><div class="dd" style="color:${cat.color}">${esc(cat.label)}</div></div>
      <div class="detail-item"><div class="dt">Created</div><div class="dd">${fmtDate(ch.createdAt)}</div></div>
      <div class="detail-item"><div class="dt">Deadline</div><div class="dd">${ch.deadline ? fmtDate(ch.deadline) : 'None'}</div></div>
      ${ch.activatedAt ? `<div class="detail-item"><div class="dt">Activated</div><div class="dd">${fmtDate(ch.activatedAt)}</div></div>` : ''}
      ${ch.completedAt ? `<div class="detail-item"><div class="dt">Completed</div><div class="dd" style="color:var(--green)">${fmtDate(ch.completedAt)}</div></div>` : ''}
      ${ch.cancelledAt ? `<div class="detail-item"><div class="dt">Cancelled</div><div class="dd">${fmtDate(ch.cancelledAt)}</div></div>` : ''}
      <div class="detail-item"><div class="dt">Source</div><div class="dd">${ch.templateId ? 'Challenge library' : 'Custom challenge'}</div></div>
    </div>`;

  openModal({
    title: ch.title,
    subtitle: ch.status === 'completed' ? `Completed ${fmtDateTime(ch.completedAt)}` : 'Challenge details',
    body,
    wide: true,
    footer: `<div class="spacer"></div>${actionButtons.join('')}<button class="btn btn-ghost" type="button" data-modal-close>Close</button>`,
    onMount: (modal, close) => {
      modal.querySelectorAll('[data-op]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const op = btn.getAttribute('data-op');
          close();
          handleChallengeAction(op, id);
        });
      });
    },
  });
}

/* ----------------------------- create / edit form ----------------------------- */

export function openChallengeForm(id = null) {
  const editing = id ? getState().challenges.find((c) => c.id === id) : null;
  if (id && (!editing || editing.status === 'completed' || editing.status === 'cancelled')) {
    toast({ title: 'This challenge can no longer be edited', iconName: 'info' });
    return;
  }

  const c = editing || { category: 'academic', difficulty: 'medium', xp: 150, deadline: '', notes: '', description: '', title: '' };
  const catOptions = CATEGORIES.map((cat) => `<option value="${cat.id}" ${c.category === cat.id ? 'selected' : ''}>${esc(cat.label)}</option>`).join('');
  const diffOptions = DIFFICULTIES.map((d) => `<option value="${d.id}" ${c.difficulty === d.id ? 'selected' : ''}>${esc(d.label)} · ${d.min}–${d.max} XP</option>`).join('');
  const tier = DIFFICULTY_BY_ID[c.difficulty] || DIFFICULTIES[1];

  const body = `
    <form class="form-grid" id="challenge-form" novalidate>
      <div class="field full" data-field="title">
        <label for="cf-title">Challenge name</label>
        <input class="input" id="cf-title" name="title" maxlength="140" placeholder="e.g. Publish my first project on GitHub" value="${escAttr(c.title)}" />
      </div>
      <div class="field full" data-field="description">
        <label for="cf-desc">Description</label>
        <textarea class="textarea" id="cf-desc" name="description" maxlength="1200" placeholder="What exactly counts as done?">${esc(c.description)}</textarea>
      </div>
      <div class="field" data-field="category">
        <label for="cf-cat">Category</label>
        <select class="select" id="cf-cat" name="category">${catOptions}</select>
      </div>
      <div class="field" data-field="difficulty">
        <label for="cf-diff">Difficulty</label>
        <select class="select" id="cf-diff" name="difficulty">${diffOptions}</select>
      </div>
      <div class="field" data-field="xp">
        <label for="cf-xp">XP reward</label>
        <input class="input mono" id="cf-xp" name="xp" type="number" min="1" max="100000" step="5" value="${escAttr(c.xp)}" />
        <span class="hint" data-xp-hint>${esc(tier.label)} tier usually ${tier.min}–${tier.max} XP</span>
      </div>
      <div class="field">
        <label for="cf-deadline">Deadline <span style="text-transform:none;letter-spacing:0;color:var(--dim)">(optional)</span></label>
        <input class="input" id="cf-deadline" name="deadline" type="date" value="${escAttr(c.deadline || '')}" />
      </div>
      <div class="field full">
        <label for="cf-notes">Notes <span style="text-transform:none;letter-spacing:0;color:var(--dim)">(optional)</span></label>
        <input class="input" id="cf-notes" name="notes" maxlength="1200" placeholder="Your own rules, context or plan" value="${escAttr(c.notes)}" />
      </div>
    </form>
    <div class="callout" style="margin-top:14px">${icon('info')}<div>XP is granted once, only when the challenge is marked complete. It can't be changed after completion.</div></div>`;

  openModal({
    title: editing ? 'Edit challenge' : 'New challenge',
    subtitle: editing ? 'Changes apply to this challenge only' : 'Define the challenge, then activate it when you start',
    body,
    wide: true,
    footer: `<button class="btn" type="button" data-modal-close>Cancel</button>
      <button class="btn btn-primary" type="button" data-save>${editing ? 'Save changes' : 'Create challenge'}</button>`,
    onMount: (modal, close) => {
      const xpInput = modal.querySelector('#cf-xp');
      const diffSelect = modal.querySelector('#cf-diff');
      const hint = modal.querySelector('[data-xp-hint]');
      const form = modal.querySelector('#challenge-form');
      let lastSuggested = Number(xpInput.value);

      const updateHint = () => {
        const d = DIFFICULTY_BY_ID[diffSelect.value] || DIFFICULTIES[1];
        if (hint) hint.textContent = `${d.label} tier usually ${d.min}–${d.max} XP`;
      };
      diffSelect.addEventListener('change', () => {
        updateHint();
        const current = Number(xpInput.value);
        if (!current || current === lastSuggested) {
          const d = DIFFICULTY_BY_ID[diffSelect.value];
          xpInput.value = d.defaultXp;
          lastSuggested = d.defaultXp;
        }
      });

      const save = () => {
        form.querySelectorAll('.field').forEach((f) => {
          f.classList.remove('invalid');
          const e = f.querySelector('.err');
          if (e) e.remove();
        });
        const err = (name, msg) => {
          const field = form.querySelector(`[data-field="${name}"]`);
          if (!field) return;
          field.classList.add('invalid');
          const el = document.createElement('span');
          el.className = 'err';
          el.textContent = msg;
          field.appendChild(el);
        };

        const data = {
          title: form.title.value.trim(),
          description: form.description.value.trim(),
          category: form.category.value,
          difficulty: form.difficulty.value,
          xp: Number(form.xp.value),
          deadline: form.deadline.value || null,
          notes: form.notes.value.trim(),
        };

        let ok = true;
        if (!data.title) { err('title', 'Give this challenge a name.'); ok = false; }
        if (!Number.isFinite(data.xp) || data.xp < 1) { err('xp', 'Enter an XP reward of at least 1.'); ok = false; }
        if (data.xp > 100000) { err('xp', 'Keep XP under 100,000.'); ok = false; }
        if (!ok) {
          const firstBad = form.querySelector('.field.invalid input, .field.invalid select, .field.invalid textarea');
          if (firstBad) firstBad.focus();
          return;
        }

        if (editing) {
          updateChallenge(editing.id, data);
          toast({ title: 'Challenge updated', body: data.title, iconName: 'check' });
        } else {
          addChallenge(data);
          toast({ title: 'Challenge created', body: 'Available in your challenges — activate it when you start.', iconName: 'plus' });
        }
        close();
      };

      modal.querySelector('[data-save]').addEventListener('click', save);
      form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      form.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'number') { e.preventDefault(); save(); }
      });
    },
  });
}

/* ----------------------------- library ----------------------------- */

export function addLibraryChallenge(templateId) {
  const added = addFromLibrary(templateId);
  if (added) {
    toast({
      title: 'Added to your challenges',
      body: `"${added.title}" is now available. Activate it when you start.`,
      iconName: 'plus',
    });
  }
  return added;
}

/* ----------------------------- misc ----------------------------- */

export function downloadJSON(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function appMeta() {
  const s = getState();
  return {
    name: s.settings.appName || 'ORBIT',
    version: APP_VERSION,
    xp: totalXP(s),
    reward: rewardStatus(s),
  };
}
