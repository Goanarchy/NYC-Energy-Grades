// Gráficos SVG puros y animaciones ligeras (respetando prefers-reduced-motion).

import { GRADE_META, I18N } from './config.js';
import { scoreToGrade } from './data.js';

const prefersReduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function countUp(el, to, { decimals = 0, prefix = '', suffix = '', duration = 680 } = {}) {
  if (!el || !Number.isFinite(to)) return;
  const fmt = (v) =>
    `${prefix}${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
  if (prefersReduced()) {
    el.textContent = fmt(to);
    return;
  }
  const t0 = performance.now();
  function frame(now) {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - (1 - p) ** 3;
    el.textContent = fmt(to * eased);
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

export function gaugeSvg(score, color = '#1FAA59', label = 'ENERGY STAR') {
  const r = 52;
  const circ = Math.PI * r; // semicírculo
  const pct = score != null ? Math.max(0, Math.min(100, score)) / 100 : 0;
  const dashOffset = circ * (1 - pct);
  return `
    <svg class="neg-gauge" viewBox="0 0 140 86" width="140" height="86" aria-label="${label} ${score ?? 'N/A'}">
      <path d="M 18 72 A ${r} ${r} 0 0 1 122 72" fill="none" stroke="rgba(148,163,184,0.2)" stroke-width="12" stroke-linecap="round"/>
      <path class="neg-gauge-arc" d="M 18 72 A ${r} ${r} 0 0 1 122 72" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round"
        stroke-dasharray="${circ}" stroke-dashoffset="${dashOffset}" style="--dash-circ:${circ};--dash-target:${dashOffset}"/>
      <text x="70" y="64" text-anchor="middle" fill="currentColor" font-size="28" font-weight="900">${score != null ? score : '—'}</text>
      <text x="70" y="80" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-weight="700" letter-spacing="0.6">${label}</text>
    </svg>
  `;
}

export function historyBars(histObj, lang = 'es') {
  const t = I18N[lang] || I18N.es;
  if (!histObj || typeof histObj !== 'object') {
    return `<p class="neg-muted">${t.noHistory}</p>`;
  }
  const years = Object.keys(histObj)
    .map((y) => parseInt(y, 10))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!years.length) return `<p class="neg-muted">${t.noHistory}</p>`;

  const w = 320;
  const h = 114;
  const padX = 22;
  const barW = Math.min(46, Math.floor((w - padX * 2) / years.length) - 10);
  const gap = Math.floor((w - padX * 2 - barW * years.length) / Math.max(1, years.length - 1));

  const bars = years.map((yr, i) => {
    const score = histObj[yr];
    const g = scoreToGrade(score);
    const gm = GRADE_META[g] || GRADE_META.N;
    const x = years.length === 1 ? (w - barW) / 2 : padX + i * (barW + gap);
    const bh = score != null ? Math.max(8, Math.round((score / 100) * 62)) : 6;
    const y = 78 - bh;
    return `
      <g>
        <rect class="neg-anim-bar" x="${x}" y="${y}" width="${barW}" height="${bh}" rx="6" fill="${gm.color}" opacity="${score != null ? 0.95 : 0.45}"/>
        <text x="${x + barW / 2}" y="${y - 5}" text-anchor="middle" fill="currentColor" font-size="11" font-weight="700">${score != null ? score : 'N/A'}</text>
        <text x="${x + barW / 2}" y="94" text-anchor="middle" fill="#94a3b8" font-size="10" font-weight="600">${yr}</text>
        <text x="${x + barW / 2}" y="108" text-anchor="middle" fill="${gm.color}" font-size="10" font-weight="800">${g}</text>
      </g>
    `;
  }).join('');

  return `<svg class="neg-hist-svg" viewBox="0 0 ${w} ${h}" width="100%" aria-label="ENERGY STAR history">${bars}</svg>`;
}

export function monthlyChart(rows, lang = 'es') {
  if (!Array.isArray(rows) || !rows.length) {
    return `<p class="neg-muted">${lang === 'es' ? 'Sin datos mensuales para este año.' : 'No monthly data for this year.'}</p>`;
  }
  const monthOrder = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabels = lang === 'es'
    ? ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
    : monthOrder;
  const parsed = rows.map((r) => {
    const lbl = String(r.month || '');
    const mStr = lbl.split('-')[1] || lbl.slice(0, 3);
    const mIdx = monthOrder.findIndex((m) => mStr.toLowerCase().startsWith(m.toLowerCase()));
    const elec = Number(r.electricity_use_grid_kbtu_);
    const gas = Number(r.natural_gas_use_kbtu);
    return {
      m: mIdx >= 0 ? mIdx : 99,
      label: mIdx >= 0 ? monthLabels[mIdx] : lbl,
      elec: Number.isFinite(elec) && elec > 0 ? elec : 0,
      gas: Number.isFinite(gas) && gas > 0 ? gas : 0,
    };
  }).sort((a, b) => a.m - b.m);

  const maxTot = Math.max(1, ...parsed.map((p) => p.elec + p.gas));
  const w = 340;
  const h = 152;
  const padL = 8;
  const padR = 8;
  const bw = Math.floor((w - padL - padR) / Math.max(1, parsed.length)) - 5;

  const bars = parsed.map((p, i) => {
    const x = padL + i * (bw + 5);
    const eH = Math.round((p.elec / maxTot) * 105);
    const gH = Math.round((p.gas / maxTot) * 105);
    const tip = `${p.label}: ${(p.elec + p.gas).toLocaleString('en-US', { maximumFractionDigits: 0 })} kBtu (Elec ${Math.round(p.elec).toLocaleString('en-US')} · Gas ${Math.round(p.gas).toLocaleString('en-US')})`;
    return `
      <g class="neg-m-bar">
        <title>${tip}</title>
        <rect x="${x}" y="${122 - eH}" width="${bw}" height="${eH}" rx="3" fill="#38bdf8"/>
        <rect x="${x}" y="${122 - eH - gH}" width="${bw}" height="${gH}" rx="3" fill="#f59e0b"/>
        <text x="${x + bw / 2}" y="138" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-weight="600">${p.label}</text>
      </g>
    `;
  }).join('');

  return `
    <svg class="neg-monthly-svg" viewBox="0 0 ${w} ${h}" width="100%">
      <line x1="${padL}" y1="122" x2="${w - padR}" y2="122" stroke="rgba(148,163,184,0.28)" stroke-width="1"/>
      ${bars}
    </svg>
    <div class="neg-chart-legend">
      <span><i style="background:#38bdf8"></i>${lang === 'es' ? 'Electricidad' : 'Electricity'}</span>
      <span><i style="background:#f59e0b"></i>${lang === 'es' ? 'Gas natural' : 'Natural gas'}</span>
    </div>
  `;
}

export function mixDonut({ elec = 0, gas = 0, steam = 0, oil = 0 }, lang = 'es') {
  const parts = [
    { key: lang === 'es' ? 'Electricidad' : 'Electricity', val: Math.max(0, elec), color: '#38bdf8' },
    { key: lang === 'es' ? 'Gas' : 'Gas', val: Math.max(0, gas), color: '#f59e0b' },
    { key: lang === 'es' ? 'Vapor' : 'Steam', val: Math.max(0, steam), color: '#a78bfa' },
    { key: lang === 'es' ? 'Combustible' : 'Fuel oil', val: Math.max(0, oil), color: '#f43f5e' },
  ].filter((p) => p.val > 0);
  const total = parts.reduce((a, b) => a + b.val, 0);
  if (!total) return `<p class="neg-muted">—</p>`;

  const r = 42;
  const circ = 2 * Math.PI * r;
  let off = 0;
  const arcs = parts.map((p) => {
    const dash = (p.val / total) * circ;
    const seg = `<circle cx="56" cy="56" r="${r}" fill="none" stroke="${p.color}" stroke-width="14" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-off}" transform="rotate(-90 56 56)"/>`;
    off += dash;
    return seg;
  }).join('');

  const legend = parts.map((p) => `
    <div class="neg-mix-row">
      <i style="background:${p.color}"></i>
      <span>${p.key}</span>
      <strong>${((p.val / total) * 100).toFixed(0)}%</strong>
    </div>
  `).join('');

  return `
    <div class="neg-mix-wrap">
      <svg viewBox="0 0 112 112" width="112" height="112">${arcs}</svg>
      <div class="neg-mix-legend">${legend}</div>
    </div>
  `;
}

export function percentileBar(pct, color = '#1FAA59') {
  return `
    <div class="neg-pct-track">
      <div class="neg-pct-fill" style="width:${Math.max(2, Math.min(100, pct))}%;background:${color}"></div>
      <div class="neg-pct-dot" style="left:${Math.max(2, Math.min(98, pct))}%;background:${color}"></div>
    </div>
  `;
}

export function compareBar(value, median, unit = '', lang = 'es') {
  if (!(value > 0) || !(median > 0)) return '';
  const max = Math.max(value, median) * 1.15;
  const vPct = (value / max) * 100;
  const mPct = (median / max) * 100;
  const better = value <= median;
  const medLabel = lang === 'es' ? 'Mediana' : 'Median';
  return `
    <div class="neg-cmp-bar">
      <div class="neg-cmp-track">
        <div class="neg-cmp-fill" style="width:${vPct}%;background:${better ? '#1FAA59' : '#F28C28'}"></div>
        <div class="neg-cmp-med" style="left:${mPct}%" title="${medLabel}: ${median.toLocaleString('en-US')} ${unit}"></div>
      </div>
      <div class="neg-cmp-meta">
        <span><strong>${value.toLocaleString('en-US', { maximumFractionDigits: 1 })}</strong> ${unit}</span>
        <span>${medLabel}: ${median.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit}</span>
      </div>
    </div>
  `;
}

export function ll97Bars(ll97, lang = 'es') {
  const max = Math.max(ll97.emissions, ll97.limit2024, ll97.limit2030, 1) * 1.12;
  const emW = (ll97.emissions / max) * 100;
  const em30W = (ll97.emissions2030 / max) * 100;
  const l24W = (ll97.limit2024 / max) * 100;
  const l30W = (ll97.limit2030 / max) * 100;
  const ok24 = ll97.excess2024 <= 0;
  const ok30 = ll97.excess2030 <= 0;
  return `
    <div class="neg-ll97-rows">
      <div class="neg-ll97-row">
        <div class="neg-ll97-head">
          <span>2024–2029</span>
          <strong class="${ok24 ? 'ok' : 'bad'}">${ok24 ? (lang === 'es' ? 'Cumple' : 'Compliant') : `-$${ll97.penalty2024.toLocaleString('en-US')}/${lang === 'es' ? 'año' : 'yr'}`}</strong>
        </div>
        <div class="neg-cmp-track">
          <div class="neg-cmp-fill" style="width:${emW}%;background:${ok24 ? '#1FAA59' : '#E03131'}"></div>
          <div class="neg-cmp-med" style="left:${l24W}%" title="${ll97.limit2024} tCO₂e"></div>
        </div>
        <div class="neg-cmp-meta">
          <span>${ll97.emissions.toLocaleString('en-US')} tCO₂e</span>
          <span>${lang === 'es' ? 'Límite' : 'Limit'}: ${ll97.limit2024.toLocaleString('en-US')} tCO₂e</span>
        </div>
      </div>
      <div class="neg-ll97-row">
        <div class="neg-ll97-head">
          <span>2030–2034</span>
          <strong class="${ok30 ? 'ok' : 'bad'}">${ok30 ? (lang === 'es' ? 'Cumple' : 'Compliant') : `-$${ll97.penalty2030.toLocaleString('en-US')}/${lang === 'es' ? 'año' : 'yr'}`}</strong>
        </div>
        <div class="neg-cmp-track">
          <div class="neg-cmp-fill" style="width:${em30W}%;background:${ok30 ? '#1FAA59' : '#F28C28'}"></div>
          <div class="neg-cmp-med" style="left:${l30W}%" title="${ll97.limit2030} tCO₂e"></div>
        </div>
        <div class="neg-cmp-meta">
          <span>${ll97.emissions2030.toLocaleString('en-US')} tCO₂e*</span>
          <span>${lang === 'es' ? 'Límite' : 'Limit'}: ${ll97.limit2030.toLocaleString('en-US')} tCO₂e</span>
        </div>
      </div>
    </div>
  `;
}
