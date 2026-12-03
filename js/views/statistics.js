/* ORBIT — Statistics, generated entirely from stored challenge data. */

import { getState, summary } from '../store.js';
import { CATEGORY_BY_ID } from '../data.js';
import { esc, num, fmtDate, catPill, diffPill } from '../ui.js';
import { donut, areaChart, hbars } from '../charts.js';

export function renderStatistics(root) {
  const s = summary(getState());

  const catXp = s.categoryBreakdown.map((c) => ({ label: c.label, value: c.xp, color: c.color }));
  const catCounts = s.categoryBreakdown.map((c) => ({ label: c.label, value: c.count, color: c.color }));
  const diffCounts = s.difficultyBreakdown.map((d) => ({ label: d.label, value: d.count, color: d.color }));
  const avg = s.completed.length ? Math.round(s.xp / s.completed.length) : 0;
  const monthXp = s.monthly.length ? s.monthly[s.monthly.length - 1].xp : 0;
  const strongest = s.completed.length ? [...s.categoryBreakdown].sort((a, b) => b.xp - a.xp)[0] : null;

  const statStrip = `<div class="stat-strip">
    <div class="mini-stat"><div class="ms-label">Total XP</div><div class="ms-value">${num(s.xp)}</div><div class="ms-note">${monthXp ? `+${num(monthXp)} this month` : 'none this month'}</div></div>
    <div class="mini-stat"><div class="ms-label">Completed</div><div class="ms-value">${s.completed.length}</div><div class="ms-note">all time</div></div>
    <div class="mini-stat"><div class="ms-label">Avg XP</div><div class="ms-value">${s.completed.length ? num(avg) : '—'}</div><div class="ms-note">per challenge</div></div>
    <div class="mini-stat"><div class="ms-label">Completion rate</div><div class="ms-value">${s.completionRate}%</div><div class="ms-note">of started</div></div>
  </div>`;

  const monthlyCard = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">XP over time</div><div class="card-sub">Last six months</div></div>
      <span class="pill">${num(s.monthly.reduce((a, b) => a + b.xp, 0))} XP</span>
    </div>
    ${areaChart(s.monthly.map((m) => ({ label: m.label, value: m.xp })), { height: 180, id: 'monthly' })}
    <div class="small muted" style="margin-top:8px">${s.monthly.map((m) => `${m.label} ${num(m.xp)}`).join(' · ')}</div>
  </section>`;

  const xpDonut = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">XP by category</div><div class="card-sub">${strongest ? `Strongest: ${esc(strongest.label)}` : 'No data yet'}</div></div>
    </div>
    ${s.xp > 0 ? `<div class="donut-wrap">${donut(catXp, { centerValue: num(s.xp), centerLabel: 'Total XP', title: 'XP by category' })}</div>
      <div class="chart-legend" style="justify-content:center">
        ${catXp.filter((c) => c.value > 0).map((c) => `<span class="legend-item"><span class="sw" style="background:${c.color}"></span>${esc(c.label)} <span class="lv">${num(c.value)}</span></span>`).join('')}
      </div>`
      : `<div class="chart-empty">Complete a challenge to fill this chart.</div>`}
  </section>`;

  const breakdown = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">Where you win</div><div class="card-sub">Completed by category and difficulty</div></div>
    </div>
    ${s.completed.length
      ? `${hbars(catCounts, { unit: 'done' })}<div class="divider"></div>${hbars(diffCounts, { unit: 'done' })}`
      : `<div class="chart-empty">Nothing completed yet.</div>`}
  </section>`;

  const history = s.completed.map((ch) => {
    const cat = CATEGORY_BY_ID[ch.category];
    return `<tr>
      <td class="title">${esc(ch.title)}</td>
      <td>${catPill(ch.category)}</td>
      <td>${diffPill(ch.difficulty)}</td>
      <td class="num" style="color:var(--muted)">${fmtDate(ch.completedAt)}</td>
      <td class="num" style="color:var(--accent-3)">+${num(ch.xp)}</td>
    </tr>`;
  }).join('');

  const historyCard = `<section class="card">
    <div class="card-head">
      <div><div class="card-title">History</div><div class="card-sub">Every completed challenge</div></div>
      <span class="pill">${s.completed.length} total</span>
    </div>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Challenge</th><th>Category</th><th>Level</th><th>Completed</th><th style="text-align:right">XP</th></tr></thead>
        <tbody>
          ${history || `<tr class="row-empty"><td colspan="5">Your history will appear here.</td></tr>`}
        </tbody>
      </table>
    </div>
  </section>`;

  root.innerHTML = `<div class="stack-lg">
    ${statStrip}
    ${monthlyCard}
    <div class="split-even">${xpDonut}${breakdown}</div>
    ${historyCard}
  </div>`;
}
