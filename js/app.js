/* ORBIT — shell: navigation, routing and global interactions. */

import { getState, subscribe, totalXP, levelInfo } from './store.js';
import { initSync, hydrateSync } from './sync.js';
import { requireUnlock } from './lock.js';
import { initAutoLock } from './autolock.js';
import { icon } from './icons.js';
import { openChallengeForm, handleChallengeAction } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderChallenges } from './views/challenges.js';
import { renderStatistics } from './views/statistics.js';
import { renderMilestones } from './views/milestones.js';
import { renderReward } from './views/reward.js';
import { renderSettings } from './views/settings.js';

const ROUTES = {
  dashboard: { label: 'Dashboard', title: 'Dashboard', sub: 'Build your own trajectory.', render: renderDashboard },
  challenges: { label: 'Challenges', title: 'Challenges', sub: 'Create, activate and complete your challenges.', render: renderChallenges },
  statistics: { label: 'Statistics', title: 'Statistics', sub: 'Everything measured from your real data.', render: renderStatistics },
  milestones: { label: 'Milestones', title: 'Milestones', sub: 'Badges earned by total XP.', render: renderMilestones },
  reward: { label: 'Reward', title: 'Reward', sub: 'PROJECT: MAC — the ultimate reward.', render: renderReward },
  settings: { label: 'Settings', title: 'Settings', sub: 'Application, sync and backup.', render: renderSettings },
};

const NAV = [
  { id: 'dashboard', icon: 'dashboard', short: 'Home' },
  { id: 'challenges', icon: 'target', short: 'Challenges' },
  { id: 'statistics', icon: 'chart', short: 'Stats' },
  { id: 'milestones', icon: 'award', short: 'Badges' },
  { id: 'settings', icon: 'settings', short: 'Settings' },
];

let current = { id: 'dashboard', params: {} };

function parseRoute() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const id = ROUTES[path] ? path : 'dashboard';
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  return { id, params };
}

function renderNav(activeId) {
  const sidebar = document.getElementById('sidebarNav');
  const bottom = document.getElementById('bottomNav');
  sidebar.innerHTML = NAV.map((n) => `
    <a class="nav-link ${n.id === activeId ? 'is-active' : ''}" href="#/${n.id}" ${n.id === activeId ? 'aria-current="page"' : ''}>
      <span class="nav-ico">${icon(n.icon)}</span><span>${ROUTES[n.id].label}</span>
    </a>`).join('');
  bottom.innerHTML = NAV.map((n) => `
    <a class="bn-link ${n.id === activeId ? 'is-active' : ''}" href="#/${n.id}" ${n.id === activeId ? 'aria-current="page"' : ''}>
      ${icon(n.icon)}<span>${n.short}</span>
    </a>`).join('');
}

function updateChrome(routeId) {
  const state = getState();
  const appName = state.settings.appName || 'ORBIT';
  const brand = document.getElementById('brandName');
  if (brand) brand.textContent = appName;
  document.title = `${appName} — Personal Achievement System`;
  document.body.classList.toggle('reduce-motion', !!state.settings.reduceMotion);
  document.body.classList.toggle('compact', !!state.settings.compact);

  const xp = totalXP(state);
  const lvl = levelInfo(xp);
  const chip = document.getElementById('levelChip');
  if (chip) {
    chip.innerHTML = `<span class="lc-orb">${lvl.level}</span>
      <span class="lc-body">
        <div class="lc-name">${lvl.name}</div>
        <div class="lc-xp">${xp.toLocaleString('en-US')} XP</div>
      </span>`;
  }

  /* "New challenge" belongs to the Challenges page only. */
  const newBtn = document.getElementById('newChallengeBtn');
  if (newBtn) newBtn.hidden = routeId !== 'challenges';

  const route = ROUTES[routeId] || ROUTES.dashboard;
  const title = document.getElementById('pageTitle');
  const sub = document.getElementById('pageSub');
  if (title) title.textContent = route.title;
  if (sub) sub.textContent = route.sub;
}

function mountView(id, params, scroll) {
  const view = document.getElementById('view');
  const root = document.createElement('div');
  view.innerHTML = '';
  view.appendChild(root);
  current = { id, params };
  ROUTES[id].render(root, params);
  if (scroll) window.scrollTo(0, 0);
}

function renderRoute(scroll = true) {
  const { id, params } = parseRoute();
  updateChrome(id);
  renderNav(id);
  mountView(id, params, scroll);
}

/* Re-render the active view whenever stored data changes. */
subscribe(() => {
  updateChrome(current.id);
  mountView(current.id, current.params, false);
});

document.addEventListener('click', (e) => {
  if (e.target.closest('.modal')) return;

  const newBtn = e.target.closest('[data-action="new-challenge"]');
  if (newBtn) {
    e.preventDefault();
    openChallengeForm();
    return;
  }

  const opBtn = e.target.closest('[data-op][data-id]');
  if (opBtn) {
    e.preventDefault();
    handleChallengeAction(opBtn.getAttribute('data-op'), opBtn.getAttribute('data-id'));
  }
});

window.addEventListener('hashchange', () => renderRoute(true));

/* Nothing is rendered, and no state is read, before the vault is unlocked. */
async function boot() {
  if (!location.hash) history.replaceState(null, '', '#/dashboard');
  const unlocked = await requireUnlock();
  if (!unlocked) return;
  /* The sync code is sealed with the vault key, so it can only be read once
     the vault is open — and before the first render, so Settings shows it. */
  await hydrateSync();
  renderRoute(false);
  initSync();
  /* After an auto-lock the app repaints from the freshly decrypted vault. */
  initAutoLock({ onResume: () => { renderRoute(false); } });
}

boot();
