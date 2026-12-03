/* ORBIT — Milestones & badges. */

import { getState, summary } from '../store.js';
import { icon } from '../icons.js';
import { esc, num } from '../ui.js';

export function renderMilestones(root) {
  const s = summary(getState());
  const unlocked = s.milestones.filter((m) => m.unlocked);
  const next = s.nextMilestone;
  const xpPct = Math.round(Math.min(100, (s.xp / 5000) * 100));

  const badges = s.milestones.map((m) => `
    <article class="badge-card ${m.unlocked ? 'unlocked' : 'locked'}">
      ${m.unlocked ? '' : `<span class="badge-lock">${icon('lock')}</span>`}
      <div class="badge-disc">${icon(m.unlocked ? m.icon : 'lock')}</div>
      <div class="bc-name">${esc(m.name)}</div>
      <div class="bc-req">${num(m.xp)} XP</div>
      <div class="bc-state">${m.unlocked ? 'Unlocked' : 'Locked'}</div>
      <div class="bc-progress">
        <div class="bar thin"><i style="width:${m.unlocked ? 100 : Math.max(2, m.progress * 100)}%"></i></div>
      </div>
      <div class="small muted" style="font-size:10.5px">${m.unlocked ? 'Badge earned' : `${num(m.remaining)} XP to unlock`}</div>
    </article>`).join('');

  root.innerHTML = `<div class="stack-sm" style="gap:var(--gap)">
    <div class="card card-glow">
      <div class="card-head" style="margin-bottom:16px">
        <div>
          <div class="card-title">Badge collection</div>
          <div class="card-sub">Each milestone unlocks permanently when your total XP reaches its threshold</div>
        </div>
        <span class="pill">${unlocked.length} of ${s.milestones.length} unlocked</span>
      </div>

      <div class="row-between" style="align-items:flex-end">
        <div>
          <div class="mono" style="font-size:22px;font-weight:600">${num(s.xp)} <span class="muted" style="font-size:12px;font-weight:400">total XP</span></div>
          <div class="small muted" style="margin-top:2px">${unlocked.length === s.milestones.length ? 'Every milestone complete. Final Orbit.' : `${next ? `${esc(next.name)} is ${num(next.remaining)} XP away` : ''}`}</div>
        </div>
        <span class="mono small" style="color:var(--accent-3)">${xpPct}% of 5,000 XP</span>
      </div>
      <div class="bar tall" style="margin-top:11px"><i style="width:${Math.max(1, (s.xp / 5000) * 100)}%"></i></div>
      <div class="row-between" style="margin-top:7px">
        <span class="small muted mono">0 XP</span>
        <span class="small muted mono">5,000 XP — Final Orbit</span>
      </div>
    </div>

    <div class="badge-grid">${badges}</div>

    <a class="card" href="#/reward" style="display:flex;align-items:center;gap:13px">
      <span class="badge-hex" style="background:var(--accent);color:#fff">${icon('gift')}</span>
      <span style="flex:1;min-width:0">
        <span style="display:block;font-size:15px;font-weight:600">Ultimate reward</span>
        <span class="small muted">PROJECT: MAC — ${Math.floor(s.reward.pct)}% of the way there</span>
      </span>
      <span class="ch-chevron">${icon('chevronRight')}</span>
    </a>

    <p class="group-note" style="text-align:center">Badges unlock automatically from total XP, are awarded once, and are never lost — there is no decay and nothing to claim.</p>
  </div>`;
}
