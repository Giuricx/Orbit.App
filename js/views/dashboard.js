/* ORBIT — Dashboard: the essentials, nothing else. */

import { getState, summary } from '../store.js';
import { CATEGORY_BY_ID } from '../data.js';
import { icon } from '../icons.js';
import { esc, escAttr, num, fmtDate, deadlineMeta } from '../ui.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Still orbiting';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function renderDashboard(root) {
  const state = getState();
  const s = summary(state);
  const lvl = s.level;
  const monthXp = s.monthly.length ? s.monthly[s.monthly.length - 1].xp : 0;
  const doneCats = s.categoryBreakdown.filter((c) => c.count > 0).length;
  const nextM = s.nextMilestone;
  const toNext = lvl.isMax ? 0 : lvl.toNext;
  const levelEnd = lvl.isMax ? lvl.min : lvl.next.xp;

  const hero = `<section class="level-hero">
    <div class="lh-top">
      <span class="lh-orb">${lvl.level}</span>
      <div class="lh-id">
        <div class="lh-kicker">${greeting()}</div>
        <div class="lh-name">Level ${lvl.level} · ${esc(lvl.name)}</div>
      </div>
      <div class="lh-xp"><strong>${num(s.xp)}</strong><span>XP</span></div>
    </div>
    <div class="bar tall"><i style="width:${Math.max(1.5, lvl.progress * 100)}%"></i></div>
    <div class="lh-foot">
      <span>${lvl.isMax ? 'Maximum level reached' : `${num(toNext)} XP to ${esc(lvl.next.name)}`}</span>
      <span class="mono muted">${num(Math.min(s.xp, levelEnd))} / ${num(levelEnd)}</span>
    </div>
    <div class="lh-links">
      ${nextM ? `<a class="lh-chip" href="#/milestones">${icon(nextM.icon)} Next badge: ${esc(nextM.name)} · ${num(nextM.remaining)} XP</a>` : `<a class="lh-chip" href="#/milestones">${icon('trophy')} Every badge unlocked</a>`}
      <a class="lh-chip" href="#/reward">${icon('gift')} Reward ${Math.floor(s.reward.pct)}%</a>
    </div>
  </section>`;

  const statCards = `<div class="stat-grid">
    <div class="stat-card">
      <div class="sc-label">Total XP</div>
      <div class="sc-value">${num(s.xp)}</div>
      <div class="sc-note">${monthXp > 0 ? `+${num(monthXp)} this month` : 'None this month yet'}</div>
    </div>
    <div class="stat-card">
      <div class="sc-label">Completed</div>
      <div class="sc-value">${s.completed.length}</div>
      <div class="sc-note">${doneCats > 0 ? `Across ${doneCats} ${doneCats === 1 ? 'category' : 'categories'}` : 'No challenges yet'}</div>
    </div>
    <div class="stat-card">
      <div class="sc-label">Active</div>
      <div class="sc-value">${s.active.length}</div>
      <div class="sc-note">${s.available.length} available</div>
    </div>
    <div class="stat-card">
      <div class="sc-label">Next level</div>
      <div class="sc-value">${lvl.isMax ? '—' : num(toNext)}<small>XP</small></div>
      <div class="sc-note">${lvl.isMax ? 'Elite — top level' : esc(lvl.next.name)}</div>
    </div>
  </div>`;

  const activeRows = s.active.length
    ? s.active.slice(0, 5).map((ch) => {
      const cat = CATEGORY_BY_ID[ch.category];
      const dl = deadlineMeta(ch);
      return `<button class="ch-row as-button" type="button" data-op="detail" data-id="${escAttr(ch.id)}">
        <span class="ch-ico" style="color:${cat.color}">${icon(cat.icon)}</span>
        <span class="ch-main">
          <span class="ch-title">${esc(ch.title)}</span>
          <span class="ch-meta">${esc(cat.label)}${dl ? ` · ${esc(dl.label)}` : ''}</span>
        </span>
        <span class="ch-xp">${num(ch.xp)} XP</span>
        <span class="ch-chevron">${icon('chevronRight')}</span>
      </button>`;
    }).join('')
    : `<div class="empty"><strong>Nothing in progress</strong>Pick a challenge from the library and activate it when you start.<div style="margin-top:10px"><a class="btn btn-sm" href="#/challenges?tab=library">Open library</a></div></div>`;

  const activeCard = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">In progress</div><div class="card-sub">${s.active.length} active</div></div>
      <a class="link-quiet" href="#/challenges">All ${icon('chevronRight')}</a>
    </div>
    <div class="ch-list">${activeRows}</div>
  </section>`;

  const recentRows = s.completed.length
    ? s.completed.slice(0, 5).map((ch) => {
      const cat = CATEGORY_BY_ID[ch.category];
      return `<div class="ch-row">
        <span class="ch-ico done">${icon('check')}</span>
        <span class="ch-main">
          <span class="ch-title">${esc(ch.title)}</span>
          <span class="ch-meta">${esc(cat.label)} · ${fmtDate(ch.completedAt, false)}</span>
        </span>
        <span class="ch-xp done">+${num(ch.xp)}</span>
      </div>`;
    }).join('')
    : `<div class="empty"><strong>No achievements yet</strong>Complete your first challenge and it appears here.<div style="margin-top:10px"><a class="btn btn-sm" href="#/challenges?tab=library">Browse challenges</a></div></div>`;

  const recentCard = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">Recent</div><div class="card-sub">Latest completions</div></div>
      <a class="link-quiet" href="#/statistics">History ${icon('chevronRight')}</a>
    </div>
    <div class="ch-list">${recentRows}</div>
  </section>`;

  root.innerHTML = `<div class="stack-lg">
    ${hero}
    ${statCards}
    <div class="split-even">${activeCard}${recentCard}</div>
  </div>`;
}
