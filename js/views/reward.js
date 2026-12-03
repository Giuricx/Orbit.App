/* ORBIT — Ultimate reward page. */

import { getState, rewardStatus, summary } from '../store.js';
import { REWARD, CATEGORY_BY_ID } from '../data.js';
import { icon } from '../icons.js';
import { esc, num } from '../ui.js';
import { macbook } from '../art.js';

export function renderReward(root) {
  const state = getState();
  const r = rewardStatus(state);
  const s = summary(state);
  const completedCount = s.completed.length;
  const remaining = Math.max(0, REWARD.xp - r.xp);

  const conds = r.conditions.map((c) => `
    <div class="cond ${c.met ? 'met' : ''}">
      <span class="ck">${icon(c.met ? 'check' : 'lock')}</span>
      <div class="cond-body">
        <div class="cond-title">${esc(c.label)}</div>
        <div class="cond-sub">${esc(c.detail)} · ${esc(c.detailValue)}</div>
      </div>
      <span class="small mono" style="color:${c.met ? 'var(--green)' : 'var(--dim)'}">${c.met ? 'Met' : 'Pending'}</span>
    </div>`).join('');

  const tiersDone = s.difficultyBreakdown.filter((d) => d.count > 0);
  const highestTier = tiersDone.length ? tiersDone[tiersDone.length - 1].label : '—';

  const catChips = r.categories.map((id) => {
    const c = CATEGORY_BY_ID[id];
    return `<span class="pill cat" style="color:${c.color}"><span class="dot"></span>${esc(c.label)}</span>`;
  }).join('') || '<span class="small muted">No categories represented yet.</span>';

  root.innerHTML = `<div class="stack-sm" style="gap:var(--gap)">
    <section class="reward-hero">
      <div class="reward-visual">
        ${macbook()}
        <div class="rv-caption">Reward placeholder — not ordered</div>
      </div>
      <div>
        <div class="eyebrow">Ultimate reward</div>
        <h2 class="reward-title">${esc(REWARD.title)}</h2>
        <p class="reward-desc">${esc(REWARD.description)}</p>

        <div class="reward-metrics">
          <div class="rm-item"><div class="rm-k">Required</div><div class="rm-v">${num(REWARD.xp)} <small>XP</small></div></div>
          <div class="rm-item"><div class="rm-k">Current</div><div class="rm-v">${num(r.xp)} <small>XP</small></div></div>
          <div class="rm-item"><div class="rm-k">Progress</div><div class="rm-v">${Math.floor(r.pct)}<small>%</small></div></div>
          <div class="rm-item"><div class="rm-k">Status</div><div style="margin-top:5px">
            <span class="unlock-pill ${r.unlocked ? 'on' : 'off'}">${icon(r.unlocked ? 'check' : 'lock')}${r.unlocked ? 'Unlocked' : 'Locked'}</span>
          </div></div>
        </div>

        <div class="bar tall" style="margin-top:18px"><i style="width:${Math.max(1, r.pct)}%"></i></div>
        <div class="row-between" style="margin-top:7px">
          <span class="small mono muted">${num(r.xp)} / ${num(REWARD.xp)} XP</span>
          <span class="small muted">${r.unlocked ? 'All conditions complete' : `${num(remaining)} XP remaining`}</span>
        </div>
      </div>
    </section>

    <div class="split">
      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Unlock conditions</div><div class="card-sub">All three are required</div></div>
          <span class="pill">${r.conditions.filter((c) => c.met).length} / ${r.conditions.length} met</span>
        </div>
        <div class="cond-list">${conds}</div>
        <div class="callout" style="margin-top:14px">${icon('info')}<div>ORBIT never purchases, orders or claims anything. This page only tracks whether you have earned the reward.</div></div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Trajectory summary</div><div class="card-sub">What you have built so far</div></div>
        </div>
        <div class="stack-sm">
          <div class="mini-stat"><div class="ms-label">XP earned</div><div class="ms-value">${num(r.xp)}</div><div class="ms-note">${Math.floor(r.pct)}% of the reward</div></div>
          <div class="mini-stat"><div class="ms-label">Challenges completed</div><div class="ms-value">${completedCount}</div><div class="ms-note">${s.active.length} still active</div></div>
          <div class="mini-stat">
            <div class="ms-label">Categories represented</div>
            <div class="ch-card-meta" style="margin-top:8px">${catChips}</div>
            <div class="ms-note" style="margin-top:6px">${r.categories.length} of 3 required</div>
          </div>
          <div class="mini-stat"><div class="ms-label">Highest tier completed</div><div class="ms-value" style="font-size:15px">${r.hasEpic ? 'Epic or Legendary' : highestTier}</div><div class="ms-note">${r.hasEpic ? 'Condition satisfied' : 'Complete an Epic or Legendary challenge'}</div></div>
        </div>
        <div style="margin-top:14px"><a class="link-quiet" href="#/challenges">Find a challenge to close the gap ${icon('arrowRight')}</a></div>
      </div>
    </div>
  </div>`;
}
