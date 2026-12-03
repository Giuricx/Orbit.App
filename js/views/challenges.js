/* ORBIT — Challenges view: management + challenge library. */

import { getState } from '../store.js';
import { CATEGORIES, DIFFICULTIES, LIBRARY } from '../data.js';
import { icon } from '../icons.js';
import { esc, escAttr, num, challengeCard, addLibraryChallenge } from '../ui.js';

const filters = { q: '', category: 'all', difficulty: 'all', status: 'all', tab: 'mine' };
const ORDER = { active: 0, available: 1, completed: 2, cancelled: 3 };

function sortChallenges(list) {
  return [...list].sort((a, b) => {
    if (ORDER[a.status] !== ORDER[b.status]) return ORDER[a.status] - ORDER[b.status];
    if (a.status === 'completed') return new Date(b.completedAt) - new Date(a.completedAt);
    if (a.status === 'active' && a.deadline && b.deadline) return new Date(a.deadline) - new Date(b.deadline);
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
}

function matches(ch) {
  if (filters.category !== 'all' && ch.category !== filters.category) return false;
  if (filters.difficulty !== 'all' && ch.difficulty !== filters.difficulty) return false;
  if (filters.status !== 'all' && ch.status !== filters.status) return false;
  if (filters.q) {
    const q = filters.q.toLowerCase();
    const hay = `${ch.title} ${ch.description} ${ch.notes}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function resultsMarkup() {
  const state = getState();
  const all = sortChallenges(state.challenges);
  const list = all.filter(matches);
  const anyFilter = filters.q || filters.category !== 'all' || filters.difficulty !== 'all' || filters.status !== 'all';

  if (!list.length) {
    if (!state.challenges.length) {
      return `<div class="empty" style="grid-column:1/-1">
        <strong>Your challenge list is empty</strong>
        Start from the curated library, or create something of your own.
        <div style="margin-top:12px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" type="button" data-switch-library>Browse challenge library</button>
          <button class="btn btn-sm" type="button" data-new-challenge-inline>Create custom challenge</button>
        </div>
      </div>`;
    }
    return `<div class="empty" style="grid-column:1/-1">
      <strong>No challenges match</strong>
      Try a different search or clear the filters.
      <div style="margin-top:12px"><button class="btn btn-sm" type="button" data-clear-filters>Clear filters</button></div>
    </div>`;
  }

  const label = `${list.length} of ${all.length} challenge${all.length === 1 ? '' : 's'}${anyFilter ? ' shown' : ''}`;
  return `<div class="small muted" style="grid-column:1/-1;margin-bottom:2px" id="challenge-count">${label}</div>
    ${list.map(challengeCard).join('')}`;
}

function minePanel() {
  const catOptions = `<option value="all">Category</option>` + CATEGORIES.map((c) => `<option value="${c.id}" ${filters.category === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
  const diffOptions = `<option value="all">Difficulty</option>` + DIFFICULTIES.map((d) => `<option value="${d.id}" ${filters.difficulty === d.id ? 'selected' : ''}>${esc(d.label)}</option>`).join('');
  const statusOptions = [['all', 'Status'], ['available', 'Available'], ['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled']]
    .map(([v, l]) => `<option value="${v}" ${filters.status === v ? 'selected' : ''}>${l}</option>`).join('');

  return `<div class="toolbar">
      <div class="search-field">
        ${icon('search')}
        <input class="input" id="ch-search" type="search" placeholder="Search challenges" value="${escAttr(filters.q)}" aria-label="Search challenges" />
      </div>
      <select class="select field-filter" id="f-cat" aria-label="Filter by category">${catOptions}</select>
      <select class="select field-filter" id="f-diff" aria-label="Filter by difficulty">${diffOptions}</select>
      <select class="select field-filter" id="f-status" aria-label="Filter by status">${statusOptions}</select>
    </div>
    <div class="ch-grid" id="challenge-results">${resultsMarkup()}</div>`;
}

function libraryPanel() {
  const state = getState();
  const existing = new Set(state.challenges.filter((c) => c.templateId && c.status !== 'cancelled').map((c) => c.templateId));

  const groups = CATEGORIES.map((cat) => {
    const items = LIBRARY.filter((t) => t.category === cat.id);
    return `<section class="lib-cat">
      <div class="lib-head">
        <span style="color:${cat.color};display:inline-flex;width:15px;height:15px">${icon(cat.icon)}</span>
        <h3>${esc(cat.label)}</h3>
        <span class="lib-count">${items.length} templates</span>
      </div>
      <div class="ch-grid">
        ${items.map((t) => {
          const added = existing.has(t.id);
          const d = DIFFICULTIES.find((x) => x.id === t.difficulty);
          return `<article class="ch-card" style="--cat-color:${cat.color}">
            <div class="ch-card-top">
              <div style="min-width:0">
                <div class="ch-card-meta" style="margin-bottom:8px">
                  <span class="pill" style="color:${d.color}"><span class="dot"></span>${esc(d.label)}</span>
                </div>
                <h3 class="ch-card-title">${esc(t.title)}</h3>
              </div>
              <span class="xp-tag">${num(t.xp)}<small>XP</small></span>
            </div>
            <p class="ch-card-desc">${esc(t.description)}</p>
            <div class="ch-card-foot">
              <span class="small muted">Challenge library</span>
              ${added
                ? `<span class="pill status-completed">${icon('check')} In your list</span>`
                : `<button class="btn btn-sm" type="button" data-add-template="${t.id}">${icon('plus')} Add challenge</button>`}
            </div>
          </article>`;
        }).join('')}
      </div>
    </section>`;
  }).join('');

  return `<div class="callout" style="margin-bottom:18px">${icon('info')}<div>Library challenges are templates — nothing is activated automatically. Add one to your list, then activate it when you start.</div></div>
    ${groups}`;
}

function shell() {
  const state = getState();
  return `<div class="tabs" role="tablist">
      <button class="tab ${filters.tab === 'mine' ? 'is-on' : ''}" type="button" role="tab" aria-selected="${filters.tab === 'mine'}" data-tab="mine">My challenges <span class="count">${state.challenges.length}</span></button>
      <button class="tab ${filters.tab === 'library' ? 'is-on' : ''}" type="button" role="tab" aria-selected="${filters.tab === 'library'}" data-tab="library">Challenge library <span class="count">${LIBRARY.length}</span></button>
    </div>
    <div id="challenge-panel">${filters.tab === 'library' ? libraryPanel() : minePanel()}</div>`;
}

function refreshResults(root) {
  const box = root.querySelector('#challenge-results');
  if (box) box.innerHTML = resultsMarkup();
}

export function renderChallenges(root, params = {}) {
  if (params.tab === 'library' || params.tab === 'mine') filters.tab = params.tab;

  const draw = () => { root.innerHTML = shell(); };
  draw();

  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-tab], [data-clear-filters], [data-switch-library], [data-new-challenge-inline], [data-add-template]');
    if (!target) return;

    if (target.matches('[data-tab]')) {
      filters.tab = target.getAttribute('data-tab');
      draw();
      return;
    }
    if (target.matches('[data-clear-filters]')) {
      Object.assign(filters, { q: '', category: 'all', difficulty: 'all', status: 'all' });
      draw();
      return;
    }
    if (target.matches('[data-switch-library]')) {
      filters.tab = 'library';
      draw();
      return;
    }
    if (target.matches('[data-new-challenge-inline]')) {
      document.querySelector('[data-action="new-challenge"]')?.click();
      return;
    }
    if (target.matches('[data-add-template]')) {
      addLibraryChallenge(target.getAttribute('data-add-template'));
      draw();
    }
  });

  root.addEventListener('input', (e) => {
    if (e.target.id === 'ch-search') {
      filters.q = e.target.value;
      refreshResults(root);
    }
  });

  root.addEventListener('change', (e) => {
    if (e.target.id === 'f-cat') { filters.category = e.target.value; refreshResults(root); }
    if (e.target.id === 'f-diff') { filters.difficulty = e.target.value; refreshResults(root); }
    if (e.target.id === 'f-status') { filters.status = e.target.value; refreshResults(root); }
  });
}
