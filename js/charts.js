/* ORBIT — small dependency-free SVG / HTML charts. */

const nf = (n) => Math.round(n).toLocaleString('en-US');

export function donut(items, opts = {}) {
  const { centerValue = '', centerLabel = 'TOTAL', title = '' } = opts;
  const size = 176;
  const thickness = 12.5;
  const r = (100 - thickness) / 2 - 2;
  const C = 2 * Math.PI * r;
  const total = items.reduce((a, i) => a + (i.value || 0), 0);
  const cx = 50;
  const cy = 50;
  let offset = 0;

  const track = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="#e8e1d5" stroke-width="${thickness}" />`;

  const slices = total > 0
    ? items.filter((i) => i.value > 0).map((i) => {
      const frac = i.value / total;
      const rawLen = frac * C;
      const len = Math.max(0.6, rawLen - 2.2);
      const el = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${i.color}" stroke-width="${thickness}"
        stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" stroke-linecap="butt"
        transform="rotate(-90 50 50)" opacity="0.95"><title>${escapeXml(i.label)}: ${nf(i.value)}</title></circle>`;
      offset += rawLen;
      return el;
    }).join('')
    : '';

  return `<svg class="chart-svg" viewBox="0 0 100 100" role="img" aria-label="${escapeXml(title || 'Breakdown chart')}">
    ${track}${slices}
    <text x="50" y="48" text-anchor="middle" class="donut-center">${escapeXml(centerValue)}</text>
    <text x="50" y="59" text-anchor="middle" class="donut-center-sub">${escapeXml(centerLabel)}</text>
  </svg>`;
}

export function areaChart(points, opts = {}) {
  const { accent = '#7b2ff2', unit = 'XP', height = 200, id = 'area' } = opts;
  const W = 640;
  const H = height;
  const padL = 40;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const n = points.length;
  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const stepRaw = maxVal / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(stepRaw || 1)));
  const step = Math.max(1, Math.ceil(stepRaw / mag) * mag);
  const top = step * 4;

  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i) => (n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const yAt = (v) => padT + (1 - v / top) * plotH;

  const grid = [0, 1, 2, 3, 4].map((i) => {
    const v = step * i;
    const y = yAt(v);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e8e1d5" stroke-width="1" />
      <text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" class="axis-label">${v >= 1000 ? (v / 1000) + 'k' : v}</text>`;
  }).join('');

  const linePts = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.value).toFixed(1)}`);
  const line = `M${linePts.join(' L')}`;
  const area = `${line} L${xAt(n - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const dots = points.map((p, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(p.value).toFixed(1)}" r="3.1"
      fill="#ffffff" stroke="${accent}" stroke-width="1.8">
      <title>${escapeXml(p.label)}: ${nf(p.value)} ${unit}</title></circle>`).join('');

  const xLabels = points.map((p, i) => `<text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="axis-label">${escapeXml(p.label)}</text>`).join('');

  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Monthly progression">
    <defs>
      <linearGradient id="grad-${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.30" />
        <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
      </linearGradient>
    </defs>
    ${grid}
    <path d="${area}" fill="url(#grad-${id})" />
    <path d="${line}" fill="none" stroke="${accent}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    ${dots}${xLabels}
  </svg>`;
}

export function hbars(items, opts = {}) {
  const { format = (n) => nf(n), unit = '' } = opts;
  const top = Math.max(1, ...items.map((i) => i.value));
  return `<div class="meter-list">${items.map((i) => `
    <div class="meter">
      <div class="meter-top">
        <span class="mt-name">${i.color ? `<span class="dot" style="width:6px;height:6px;border-radius:50%;background:${i.color}"></span>` : ''}${escapeXml(i.label)}</span>
        <span class="mt-val"><b>${format(i.value)}</b> ${unit}${i.note ? ` · ${escapeXml(i.note)}` : ''}</span>
      </div>
      <div class="bar thin"><i style="width:${Math.max(0.6, (i.value / top) * 100)}%;background:${i.color || 'linear-gradient(90deg,#7b2ff2,#b98cff)'}"></i></div>
    </div>`).join('')}</div>`;
}

export function legend(items) {
  return `<div class="chart-legend">${items.filter((i) => i.value > 0).map((i) => `
    <span class="legend-item"><span class="sw" style="background:${i.color}"></span>${escapeXml(i.label)}
    <span class="lv">${nf(i.value)}</span></span>`).join('')}</div>`;
}

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  }[ch]));
}
