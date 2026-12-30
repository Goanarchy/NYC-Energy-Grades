// Nuevo perfil de edificio dinámico: hero con galería multi-fuente (Wikidata, Commons, aérea Esri + contorno, Street View),
// tema por letra, 7 pestañas con indicador deslizante, LL97, ACRIS, LPC, Wikipedia, violaciones, 311, sistemas y Fuentes.

import {
  CONTACT_TYPE_LABELS,
  DATASETS,
  FLAGS,
  GRADE_META,
  I18N,
  OFFICIAL_LINKS,
} from './config.js';
import { cleanText, displayTitle, normalizeBbl, parseBblParts, parseScore, primaryId } from './data.js';
import { downloadLabelPng, renderLabelSvg } from './label.js';
import {
  compareBar,
  countUp,
  gaugeSvg,
  historyBars,
  ll97Bars,
  mixDonut,
  monthlyChart,
  percentileBar,
} from './charts.js';
import { estimateLL97 } from './ll97.js';
import { buildSlides, mountGallery, renderAerialDataUrl } from './photos.js';
import {
  fetch311Summary,
  fetchAcris,
  fetchBoilers,
  fetchCommonsNearby,
  fetchCoolingTowers,
  fetchDatasetUpdated,
  fetchDob2022ByBbl,
  fetchDobNowFiling,
  fetchDobViolationsSummary,
  fetchDofValue,
  fetchElevators,
  fetchEnergyViolations,
  fetchFootprintByBin,
  fetchHpd,
  fetchHpdViolationsSummary,
  fetchLl84Detail,
  fetchLpc,
  fetchMonthly,
  fetchOwnerPortfolio,
  fetchPluto,
  fetchWikidataByBin,
  fetchWikiSummary,
} from './sources.js';
import {
  getLeadMeta,
  isComparing,
  isFavorite,
  pushRecent,
  restoreFavorite,
  setLeadMeta,
  toggleCompare,
  toggleFavorite,
} from './favorites.js';
import { buildOutreachPitch, computeLeadScore } from './leads.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(val, decimals = 0) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: decimals });
}

function fmtUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtDate(raw, lang = 'es') {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  return d.toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function cleanDobBiz(raw) {
  const s = cleanText(raw);
  if (!s || /^(pr|n\/a|na|none|not applicable|null|unknown|-+)$/i.test(s)) return '';
  return s;
}

function nextGradeGoal(score, lang) {
  const t = I18N[lang] || I18N.es;
  if (score == null || !Number.isFinite(score)) return '';
  if (score >= 85) return `<div class="neg-goal-pill ok">🏆 ${esc(t.goalMaxGrade)}</div>`;
  const target = score >= 70 ? [85, 'A'] : score >= 55 ? [70, 'B'] : [55, 'C'];
  const diff = target[0] - score;
  return `<div class="neg-goal-pill">🎯 ${esc(t.goalNextGrade(diff, target[1]))}</div>`;
}

function computePeerPercentile(info, store) {
  if (!store || info.score == null || !info.type) return null;
  const targetYr = info.labelYear || store.meta?.latestReportYear + 1;
  const sameTypeBoro = [];
  const sameTypeCity = [];
  for (const r of store.rows) {
    if (r[7] == null || r[10] !== info.type) continue;
    if (targetYr && r[9] && r[9] !== targetYr) continue;
    sameTypeCity.push(r[7]);
    if (info.borough && r[13] === info.borough) sameTypeBoro.push(r[7]);
  }
  const useBoro = sameTypeBoro.length >= 30;
  const pool = useBoro ? sameTypeBoro : sameTypeCity;
  if (pool.length < 5) return null;
  const below = pool.filter((s) => s < info.score).length;
  const above = pool.filter((s) => s > info.score).length;
  return {
    pct: Math.round((below / pool.length) * 100),
    rank: above + 1,
    total: pool.length,
    scope: useBoro ? info.borough : 'NYC',
    type: info.type,
  };
}

const celebratedPids = new Set();

const TABS = [
  { id: 'overview', key: 'tabOverview' },
  { id: 'energy', key: 'tabEnergy' },
  { id: 'building', key: 'tabBuilding' },
  { id: 'owner', key: 'tabOwner' },
  { id: 'compliance', key: 'tabCompliance' },
  { id: 'history', key: 'tabHistory' },
  { id: 'sources', key: 'tabSources' },
];

export function createProfilePanel({
  panelEl,
  onClose,
  getLang,
  showToast,
  getStore,
  onOpenLightbox,
  onToggleOrbit,
  onCompareChange,
  onFocusCoords,
  onOpenBuilding,
}) {
  let renderSeq = 0;
  let activeTab = 'overview';
  let galleryCtrl = null;
  let currentCtx = null;
  let tabLoaded = new Set();
  let orbiting = false;
  let sheetHeight = null;

  function withViewTransition(fn) {
    if (document.startViewTransition && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      try {
        const vt = document.startViewTransition(fn);
        vt?.ready?.catch(() => {});
        vt?.finished?.catch(() => {});
        vt?.updateCallbackDone?.catch(() => {});
        return vt;
      } catch { /* fallback */ }
    }
    fn();
    return null;
  }

  function applyGradeTheme(grade) {
    const gm = GRADE_META[grade] || GRADE_META.N;
    panelEl.style.setProperty('--grade', gm.color);
    panelEl.style.setProperty('--grade-text', gm.text);
    document.body.style.setProperty('--active-grade', gm.color);
    document.body.classList.add('profile-open');
  }

  function clearGradeTheme() {
    document.body.classList.remove('profile-open');
    document.body.style.removeProperty('--active-grade');
  }

  function spawnGradeSparkles(hostEl) {
    if (!hostEl || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const wrap = document.createElement('div');
    wrap.className = 'neg-sparkles';
    for (let i = 0; i < 8; i++) {
      const s = document.createElement('span');
      const ang = (i / 8) * Math.PI * 2;
      s.style.setProperty('--dx', `${Math.round(Math.cos(ang) * 44)}px`);
      s.style.setProperty('--dy', `${Math.round(Math.sin(ang) * 34)}px`);
      wrap.appendChild(s);
    }
    hostEl.appendChild(wrap);
    setTimeout(() => wrap.remove(), 950);
  }

  function moveTabIndicator() {
    const bar = panelEl.querySelector('.neg-tabs');
    const ind = panelEl.querySelector('.neg-tab-indicator');
    const btn = panelEl.querySelector(`.neg-tab-btn[data-tab="${activeTab}"]`);
    if (!bar || !ind || !btn) return;
    ind.style.width = `${btn.offsetWidth}px`;
    ind.style.transform = `translateX(${btn.offsetLeft}px)`;
    btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }

  function setTab(tabId, { focus = false } = {}) {
    if (!TABS.some((t) => t.id === tabId)) return;
    activeTab = tabId;
    let activeBtn = null;
    panelEl.querySelectorAll('.neg-tab-btn').forEach((b) => {
      const active = b.dataset.tab === tabId;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
      if (active) activeBtn = b;
    });
    panelEl.querySelectorAll('.neg-tab-pane').forEach((p) => {
      p.classList.toggle('active', p.dataset.pane === tabId);
    });
    if (focus && activeBtn) activeBtn.focus();
    moveTabIndicator();
    ensureTabLoaded(tabId);
  }

  function bindSheetDrag() {
    const handle = panelEl.querySelector('.neg-sheet-handle');
    if (!handle) return;
    let startY = null;
    let startH = 0;

    handle.addEventListener('pointerdown', (e) => {
      if (window.innerWidth > 780) return;
      startY = e.clientY;
      startH = panelEl.getBoundingClientRect().height;
      handle.setPointerCapture(e.pointerId);
      panelEl.style.transition = 'none';
    });
    handle.addEventListener('pointermove', (e) => {
      if (startY == null) return;
      const dy = startY - e.clientY;
      const vh = window.innerHeight;
      const next = Math.max(vh * 0.25, Math.min(vh * 0.94, startH + dy));
      panelEl.style.height = `${next}px`;
    });
    const endDrag = () => {
      if (startY == null) return;
      startY = null;
      panelEl.style.transition = '';
      const vh = window.innerHeight;
      const h = panelEl.getBoundingClientRect().height;
      const pct = h / vh;
      if (pct < 0.22) {
        panelEl.style.height = '';
        closePanel();
        return;
      }
      const snaps = [0.32, 0.62, 0.92];
      const best = snaps.reduce((a, b) => (Math.abs(b - pct) < Math.abs(a - pct) ? b : a));
      sheetHeight = `${Math.round(best * 100)}vh`;
      panelEl.style.height = sheetHeight;
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  function openPanel() {
    panelEl.classList.add('open');
    panelEl.setAttribute('aria-hidden', 'false');
    if (window.innerWidth <= 780 && sheetHeight) {
      panelEl.style.height = sheetHeight;
    }
  }

  function closePanel() {
    renderSeq += 1;
    galleryCtrl?.destroy();
    galleryCtrl = null;
    currentCtx = null;
    orbiting = false;
    onToggleOrbit?.(false);
    clearGradeTheme();
    if (document.activeElement && panelEl.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    panelEl.classList.remove('open');
    panelEl.setAttribute('aria-hidden', 'true');
    panelEl.style.height = '';
    sheetHeight = null;
    onClose?.();
  }

  function shareUrl(hash, title) {
    const url = `${location.origin}${location.pathname}${hash}`;
    const t = I18N[getLang()] || I18N.es;
    if (navigator.share) {
      navigator.share({ title, url }).catch(() => {});
      return;
    }
    navigator.clipboard?.writeText(url)
      .then(() => showToast?.(t.copied))
      .catch(() => showToast?.(url));
  }

  function renderChips(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const el = panelEl.querySelector('#neg-hero-chips');
    if (!el) return;
    const chips = [];
    const flags = ctx.info.flags || 0;
    if (ctx.info.grade === 'F' || (flags & FLAGS.BENCH_F)) {
      chips.push(`<span class="neg-hchip red">${esc(t.chipBenchF)}</span>`);
    }
    if (flags & FLAGS.LABEL_VIOL) {
      chips.push(`<span class="neg-hchip red">${esc(t.chipLabelViol)}</span>`);
    }
    if (ctx.lpc) {
      chips.push(`<span class="neg-hchip gold">${esc(t.chipLandmark)}</span>`);
    }
    const cert = ctx.ll84Latest?.energy_star_certification;
    if (cert && !/not available|n\/a/i.test(cert)) {
      chips.push(`<span class="neg-hchip green">${esc(t.chipCertified)}</span>`);
    }
    if (ctx.ll97?.penalty2024 > 0) {
      chips.push(`<span class="neg-hchip orange">${esc(t.chipLl97Fine(fmtUsd(ctx.ll97.penalty2024)))}</span>`);
    }
    if (ctx.ll97?.greenPct >= 50) {
      chips.push(`<span class="neg-hchip green">⚡ ${Math.round(ctx.ll97.greenPct)}% Green Power</span>`);
    }
    if (ctx.ll97?.onsiteKwh > 0) {
      chips.push(`<span class="neg-hchip green">☀ Solar</span>`);
    }
    const storeLatestYr = (getStore?.()?.meta?.latestReportYear || 2025) + 1;
    if (!ctx.uncovered && ctx.info.grade !== 'F' && ctx.info.labelYear && ctx.info.labelYear < storeLatestYr) {
      chips.push(`<span class="neg-hchip orange">⚠ CY${ctx.info.labelYear - 1}</span>`);
    }
    if (isFavorite(ctx.keyId)) {
      chips.push(`<span class="neg-hchip star">⭐ ${esc(t.favorites)}</span>`);
    }
    el.innerHTML = chips.join('');
  }

  function renderHeaderShell(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const { info, uncovered } = ctx;
    const gm = uncovered ? { color: '#475467', text: '#fff' } : (GRADE_META[info.grade] || GRADE_META.N);
    const title = uncovered ? (info.addr || (info.bbl ? `BBL ${info.bbl}` : 'NYC Building')) : displayTitle(info.name, info.addr);
    const favActive = isFavorite(ctx.keyId);
    const cmpActive = isComparing(info.pid || ctx.keyId);
    const isGradeF = !uncovered && info.grade === 'F';

    panelEl.innerHTML = `
      <div class="neg-sheet-handle" aria-hidden="true"><span></span></div>
      <div class="neg-hero">
        <div id="neg-hero-gallery" class="neg-gallery"></div>
        <div class="neg-hero-grad"></div>
        <div class="neg-hero-tools">
          <button class="neg-hbtn ${favActive ? 'active' : ''}" id="neg-fav-btn" title="${esc(t.favorites)}" aria-label="${esc(t.favorites)}">${favActive ? '★' : '☆'}</button>
          ${!uncovered ? `<button class="neg-hbtn ${cmpActive ? 'active' : ''}" id="neg-cmp-btn" title="${esc(t.compare)}" aria-label="${esc(t.compare)}">⇄</button>` : ''}
          <button class="neg-hbtn" id="neg-orbit-btn" title="${esc(t.orbit)}" aria-label="${esc(t.orbit)}">🎥</button>
          <button class="neg-hbtn" id="neg-share-btn" title="${esc(t.share)}" aria-label="${esc(t.share)}">↗</button>
          <button class="neg-hbtn close" id="neg-close-btn" title="${esc(t.close)}" aria-label="${esc(t.close)}">✕</button>
        </div>
        <div class="neg-hero-overlay">
          <div class="neg-hero-badge-wrap">
            <div class="neg-hero-badge" style="background:${gm.color};color:${gm.text}">${uncovered ? '—' : esc(info.grade)}</div>
          </div>
          <div class="neg-hero-text">
            <h2 class="neg-hero-title">${esc(title)}</h2>
            <p class="neg-hero-addr">${esc(info.addr || '—')} · ${esc(info.borough || 'NYC')}${info.zip ? ` ${esc(info.zip)}` : ''}</p>
            <div class="neg-hero-chips" id="neg-hero-chips"></div>
          </div>
        </div>
      </div>

      <nav class="neg-tabs" role="tablist">
        ${TABS.map((tb) => `<button class="neg-tab-btn ${tb.id === activeTab ? 'active' : ''}" data-tab="${tb.id}" role="tab" aria-selected="${tb.id === activeTab}">${esc(t[tb.key])}</button>`).join('')}
        <span class="neg-tab-indicator"></span>
      </nav>

      <div class="neg-detail-scroll">
        <div class="neg-tab-pane ${activeTab === 'overview' ? 'active' : ''}" data-pane="overview" id="neg-pane-overview"></div>
        <div class="neg-tab-pane ${activeTab === 'energy' ? 'active' : ''}" data-pane="energy" id="neg-pane-energy"></div>
        <div class="neg-tab-pane ${activeTab === 'building' ? 'active' : ''}" data-pane="building" id="neg-pane-building"></div>
        <div class="neg-tab-pane ${activeTab === 'owner' ? 'active' : ''}" data-pane="owner" id="neg-pane-owner"></div>
        <div class="neg-tab-pane ${activeTab === 'compliance' ? 'active' : ''}" data-pane="compliance" id="neg-pane-compliance"></div>
        <div class="neg-tab-pane ${activeTab === 'history' ? 'active' : ''}" data-pane="history" id="neg-pane-history"></div>
        <div class="neg-tab-pane ${activeTab === 'sources' ? 'active' : ''}" data-pane="sources" id="neg-pane-sources"></div>
      </div>
    `;

    bindSheetDrag();
    panelEl.querySelector('#neg-close-btn')?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    panelEl.querySelector('#neg-close-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      closePanel();
    });
    panelEl.querySelector('#neg-share-btn')?.addEventListener('click', () => {
      const hash = info.pid ? `#p=${encodeURIComponent(info.pid)}` : `#bbl=${primaryId(info.bbl, 'bbl')}`;
      shareUrl(hash, title);
    });
    panelEl.querySelector('#neg-orbit-btn')?.addEventListener('click', (e) => {
      orbiting = !orbiting;
      e.currentTarget.classList.toggle('active', orbiting);
      onToggleOrbit?.(orbiting);
    });
    panelEl.querySelector('#neg-fav-btn')?.addEventListener('click', () => toggleCurrentFavorite());
    panelEl.querySelector('#neg-cmp-btn')?.addEventListener('click', () => toggleCurrentCompare());

    panelEl.querySelectorAll('.neg-tab-btn').forEach((b) => {
      b.addEventListener('click', () => setTab(b.dataset.tab));
    });

    if (isGradeF || uncovered) {
      // Nada extra: los chips se rellenan abajo
    }
    renderChips(ctx);
    requestAnimationFrame(moveTabIndicator);
  }

  function toggleCurrentFavorite() {
    if (!currentCtx) return;
    const t = I18N[getLang()] || I18N.es;
    const res = toggleFavorite({
      pid: currentCtx.info.pid,
      bbl: primaryId(currentCtx.info.bbl, 'bbl'),
      name: displayTitle(currentCtx.info.name, currentCtx.info.addr),
      addr: currentCtx.info.addr,
      grade: currentCtx.uncovered ? 'N' : currentCtx.info.grade,
      score: currentCtx.info.score,
    });
    const btn = panelEl.querySelector('#neg-fav-btn');
    if (btn) {
      btn.textContent = res.added ? '★' : '☆';
      btn.classList.toggle('active', res.added);
    }
    renderChips(currentCtx);
    if (res.added) {
      showToast?.(t.favAdded);
    } else {
      showToast?.(t.favRemoved, {
        duration: 4200,
        actionLabel: t.undo,
        onAction: () => {
          restoreFavorite(res.removed);
          if (currentCtx && btn) {
            btn.textContent = '★';
            btn.classList.add('active');
            renderChips(currentCtx);
          }
        },
      });
    }
  }

  function toggleCurrentCompare() {
    if (!currentCtx || currentCtx.uncovered) return;
    const t = I18N[getLang()] || I18N.es;
    const res = toggleCompare(currentCtx.info.pid);
    if (!res.ok && res.reason === 'full') {
      showToast?.(t.compareFull);
      return;
    }
    const btn = panelEl.querySelector('#neg-cmp-btn');
    if (btn) btn.classList.toggle('active', res.added);
    showToast?.(res.added ? t.compareAdded : t.compareRemoved);
    onCompareChange?.(res.list);
  }

  function renderOverviewPane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-overview');
    if (!pane) return;
    const { info, uncovered } = ctx;
    const bbl = primaryId(info.bbl, 'bbl');
    const gm = GRADE_META[info.grade] || GRADE_META.N;

    if (uncovered) {
      pane.innerHTML = `
        <div class="neg-uncovered-card stagger">
          <h4>${esc(t.notCoveredTitle)}</h4>
          <p>${esc(t.notCoveredDesc)}</p>
        </div>
        <div class="neg-kpi-grid stagger" style="--d:1">
          <div class="neg-kpi-card"><span>${esc(t.kpiDof)}</span><strong id="neg-ov-dof">…</strong></div>
          <div class="neg-kpi-card"><span>BBL / BIN</span><strong>${esc(bbl || '—')}</strong></div>
        </div>
        <div class="neg-owner-preview stagger" style="--d:2" id="neg-ov-owner">
          <div class="neg-skeleton short"></div>
        </div>
        ${renderQuickActions(info, bbl, t)}
      `;
      bindQuickActions(pane, info, bbl, t);
      return;
    }

    const peer = computePeerPercentile(info, getStore?.());
    const lead = computeLeadScore(info, {
      ll97Penalty2024: ctx.ll97?.penalty2024 || 0,
      ll97Penalty2030: ctx.ll97?.penalty2030 || 0,
    });
    const crm = getLeadMeta(ctx.keyId);
    const crmOptions = lang === 'es'
      ? [['new', 'Nuevo'], ['contacted', 'Contactado'], ['proposal', 'Propuesta'], ['won', 'Ganado'], ['skip', 'Descartar']]
      : [['new', 'New'], ['contacted', 'Contacted'], ['proposal', 'Proposal'], ['won', 'Won'], ['skip', 'Skip']];

    const leadCardHtml = `
      <div class="neg-lead-card tier-${lead.tier.toLowerCase()} stagger" style="--d:1" id="neg-lead-card">
        <div class="neg-lead-top">
          <div class="neg-lead-score-wrap">
            <span class="neg-lead-pill ${lead.tier.toLowerCase()}">${lead.tier === 'HOT' ? '🔥' : lead.tier === 'WARM' ? '⚡' : '👁'} ${lead.tier} · ${lead.score}/100</span>
            <span class="neg-lead-title">${lang === 'es' ? 'Lead Score' : 'Lead Score'}</span>
          </div>
          <select class="neg-crm-select" id="neg-crm-status" aria-label="${lang === 'es' ? 'Estado comercial' : 'Lead status'}">
            ${crmOptions.map(([v, l]) => `<option value="${v}" ${crm.status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <div class="neg-lead-reasons" id="neg-lead-reasons">
          ${lead.reasons.slice(0, 4).map((r) => `<span>${esc(r[lang] || r.en)}</span>`).join('')}
        </div>
        <input class="neg-crm-note" id="neg-crm-note" type="text" value="${esc(crm.note || '')}" placeholder="${lang === 'es' ? 'Nota rápida de seguimiento (guardada local)…' : 'Quick call note (saved locally)…'}">
      </div>
    `;

    const peerHtml = peer
      ? `<div class="neg-peer-card stagger" style="--d:2">
          <div class="neg-peer-text">${esc(t.peerPhrase(peer.pct, peer.type, peer.scope, peer.rank.toLocaleString('en-US'), peer.total.toLocaleString('en-US')))}</div>
          ${percentileBar(peer.pct, gm.color)}
        </div>`
      : '';

    const storeLatestYr = (getStore?.()?.meta?.latestReportYear || 2025) + 1;
    const isStale = info.grade !== 'F' && info.labelYear && info.labelYear < storeLatestYr;
    const gradeSub = info.grade === 'F' ? t.gradeFTag : t.computedGradeTag(info.labelYear);

    pane.innerHTML = `
      <div class="neg-ov-top stagger">
        ${gaugeSvg(info.score, gm.color, 'ENERGY STAR')}
        <div class="neg-ov-summary">
          <div class="neg-ov-tag">${esc(gradeSub)}</div>
          <div class="neg-ov-type">${esc(info.type || (info.grade === 'F' ? (lang === 'es' ? 'Sin reporte LL84' : 'Benchmarking missing') : '—'))}</div>
          <div class="neg-ov-meta">${info.gfa ? `${fmtNum(info.gfa)} ft²` : ''}${info.yearBuilt ? ` · ${info.yearBuilt}` : ''}</div>
          ${isStale ? `<div class="neg-stale-note">⚠ ${esc(t.staleReport(info.labelYear - 1))}</div>` : ''}
          ${nextGradeGoal(info.score, lang)}
          ${info.dobGrade ? `<div class="neg-dob2022-mini">${esc(t.dob2022Badge(info.dobGrade, null))}</div>` : ''}
        </div>
      </div>

      <div class="neg-kpi-grid stagger" style="--d:1">
        <div class="neg-kpi-card"><span>${esc(t.kpiEui)}</span><strong id="neg-ov-eui">${info.eui != null ? `${fmtNum(info.eui, 1)} kBtu/ft²` : '…'}</strong><small id="neg-ov-eui-med"></small></div>
        <div class="neg-kpi-card"><span>${esc(t.kpiGhg)}</span><strong id="neg-ov-ghg">…</strong><small>tCO₂e</small></div>
        <div class="neg-kpi-card"><span>${esc(t.kpiLl97)}</span><strong id="neg-ov-ll97">…</strong><small id="neg-ov-ll97-sub"></small></div>
        <div class="neg-kpi-card"><span>${esc(t.kpiDof)}</span><strong id="neg-ov-dof">…</strong><small id="neg-ov-dof-yr"></small></div>
      </div>

      ${leadCardHtml}
      ${peerHtml}

      <div class="neg-label-card stagger" style="--d:3">
        <div class="neg-label-svg-wrap">${renderLabelSvg(info, lang)}</div>
        <div class="neg-label-actions">
          <button class="neg-btn neg-btn-primary ripple" id="neg-dl-png">⬇ ${esc(t.downloadPng)}</button>
          <a class="neg-btn ripple" href="${OFFICIAL_LINKS.dobNow}" target="_blank" rel="noopener">DOB NOW ↗</a>
        </div>
        <p class="neg-micro-note"><strong>${esc(t.labelDisclaimer)}.</strong> ${esc(t.labelNote)}</p>
      </div>

      <div class="neg-owner-preview stagger" style="--d:4" id="neg-ov-owner">
        <div class="neg-skeleton short"></div>
      </div>

      ${renderQuickActions(info, bbl, t)}
    `;

    pane.querySelector('#neg-dl-png')?.addEventListener('click', () => downloadLabelPng(info, lang));
    pane.querySelector('#neg-crm-status')?.addEventListener('change', (e) => {
      setLeadMeta(ctx.keyId, { status: e.target.value });
    });
    let noteTimer = null;
    const noteInput = pane.querySelector('#neg-crm-note');
    const flushNote = () => {
      clearTimeout(noteTimer);
      if (noteInput) setLeadMeta(ctx.keyId, { note: noteInput.value.trim() });
    };
    noteInput?.addEventListener('input', () => {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(flushNote, 200);
    });
    noteInput?.addEventListener('change', flushNote);
    noteInput?.addEventListener('blur', flushNote);
    bindQuickActions(pane, info, bbl, t);
  }

  function renderQuickActions(info, bbl, t) {
    return `
      <div class="neg-quick-actions stagger" style="--d:5">
        <a class="neg-btn" href="${OFFICIAL_LINKS.googleMaps(info.lat, info.lon, info.addr)}" target="_blank" rel="noopener">🧭 ${esc(t.directions)}</a>
        ${info.lat && info.lon ? `<a class="neg-btn" href="${OFFICIAL_LINKS.streetView(info.lat, info.lon)}" target="_blank" rel="noopener">👁 ${esc(t.streetView)}</a>` : ''}
        <button class="neg-btn" id="neg-copy-addr">📋 ${esc(t.copyAddr)}</button>
        ${bbl ? `<button class="neg-btn" id="neg-copy-bbl">📋 ${esc(t.copyBbl)}</button>` : ''}
      </div>
    `;
  }

  function bindQuickActions(pane, info, bbl, t) {
    pane.querySelector('#neg-copy-addr')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(`${info.addr}, ${info.borough || 'New York'}, NY ${info.zip || ''}`).then(() => showToast?.(t.copiedText));
    });
    pane.querySelector('#neg-copy-bbl')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(bbl).then(() => showToast?.(t.copiedText));
    });
  }

  function updateOverviewLive(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const latest = ctx.ll84Latest;
    const euiEl = panelEl.querySelector('#neg-ov-eui');
    if (euiEl) {
      if (latest?.site_eui_kbtu_ft && Number(latest.site_eui_kbtu_ft) > 0) {
        countUp(euiEl, Number(latest.site_eui_kbtu_ft), { decimals: 1, suffix: ' kBtu/ft²' });
        const medEl = panelEl.querySelector('#neg-ov-eui-med');
        if (medEl && latest.national_median_site_eui && Number(latest.national_median_site_eui) > 0) {
          medEl.textContent = `${t.vsNational}: ${fmtNum(latest.national_median_site_eui, 1)}`;
        }
      } else if (!ctx.info.eui) {
        euiEl.textContent = '—';
      }
    }
    const ghgEl = panelEl.querySelector('#neg-ov-ghg');
    if (ghgEl) {
      const ghg = Number(latest?.total_location_based_ghg || latest?.net_emissions_metric_tons);
      if (ghg > 0) countUp(ghgEl, ghg, { decimals: 1 });
      else ghgEl.textContent = '—';
    }
    const ll97El = panelEl.querySelector('#neg-ov-ll97');
    if (ll97El) {
      if (ctx.ll97) {
        if (ctx.ll97.penalty2024 > 0) {
          countUp(ll97El, ctx.ll97.penalty2024, { prefix: '$' });
          const sub = panelEl.querySelector('#neg-ov-ll97-sub');
          if (sub) sub.textContent = `${fmtNum(ctx.ll97.excess2024, 1)} tCO₂e`;
        } else {
          ll97El.textContent = t.ll97Compliant;
          ll97El.classList.add('ok');
        }
      } else {
        ll97El.textContent = '—';
      }
    }
    const dofEl = panelEl.querySelector('#neg-ov-dof');
    if (dofEl) {
      const mv = Number(ctx.dof?.curmkttot);
      if (mv > 0) {
        countUp(dofEl, mv, { prefix: '$' });
        const yr = panelEl.querySelector('#neg-ov-dof-yr');
        if (yr && ctx.dof?.year) yr.textContent = `FY ${ctx.dof.year}`;
      } else {
        dofEl.textContent = '—';
      }
    }

    const leadLive = computeLeadScore(ctx.info, {
      ll97Penalty2024: ctx.ll97?.penalty2024 || 0,
      ll97Penalty2030: ctx.ll97?.penalty2030 || 0,
    });
    const leadCard = panelEl.querySelector('#neg-lead-card');
    if (leadCard) {
      const pill = leadCard.querySelector('.neg-lead-pill');
      if (pill) {
        pill.className = `neg-lead-pill ${leadLive.tier.toLowerCase()}`;
        pill.textContent = `${leadLive.tier === 'HOT' ? '🔥' : leadLive.tier === 'WARM' ? '⚡' : '👁'} ${leadLive.tier} · ${leadLive.score}/100`;
      }
      leadCard.className = `neg-lead-card tier-${leadLive.tier.toLowerCase()}`;
      const rBox = leadCard.querySelector('#neg-lead-reasons');
      if (rBox) {
        rBox.innerHTML = leadLive.reasons.slice(0, 4).map((r) => `<span>${esc(r[lang] || r.en)}</span>`).join('');
      }
    }

    const ownerPrev = panelEl.querySelector('#neg-ov-owner');
    if (ownerPrev) {
      const plutoOwner = ctx.pluto?.ownername || ctx.dof?.owner || '';
      const lastDeed = ctx.acris?.find((d) => d.docType === 'DEED' || d.docType === 'DEEDO');
      const buyer = lastDeed?.buyers?.[0]?.name || '';
      ownerPrev.innerHTML = `
        <div class="neg-owner-prev-row">
          <div>
            <small>${esc(t.ownerPluto)}</small>
            <strong>${esc(plutoOwner || t.noOwnerData)}</strong>
            ${buyer && buyer !== plutoOwner ? `<span class="neg-muted">ACRIS: ${esc(buyer)}</span>` : ''}
          </div>
          <button class="neg-btn" id="neg-jump-owner">${esc(t.viewContacts)}</button>
        </div>
      `;
      ownerPrev.querySelector('#neg-jump-owner')?.addEventListener('click', () => setTab('owner'));
    }
  }

  async function renderEnergyPane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-energy');
    if (!pane) return;
    if (ctx.uncovered || ctx.info.grade === 'F') {
      pane.innerHTML = `<div class="neg-uncovered-card"><h4>${esc(ctx.info.grade === 'F' ? t.gradeFTag : t.notCoveredTitle)}</h4><p>${esc(t.notCoveredDesc)}</p></div>`;
      return;
    }

    const latest = ctx.ll84Latest;
    const availYears = [2025, 2024, 2023, 2022];
    const defaultYr = parseInt(latest?.report_year, 10) || 2025;

    const eui = Number(latest?.site_eui_kbtu_ft);
    const euiMed = Number(latest?.national_median_site_eui);
    const srcEui = Number(latest?.source_eui_kbtu_ft);
    const srcMed = Number(latest?.national_median_source_eui);
    const waterVal = fmtNum(latest?.water_use_all_water_sources, 0);
    const cert = latest?.energy_star_certification;
    const reason = latest?.reason_s_for_no_score;

    pane.innerHTML = `
      <section class="neg-section">
        <div class="neg-sec-row">
          <h3>${esc(t.monthlyTitle)}</h3>
          <div class="neg-yr-chips" id="neg-monthly-yrs">
            ${availYears.map((y) => `<button class="neg-yr-chip ${y === defaultYr ? 'active' : ''}" data-myr="${y}">${y}</button>`).join('')}
          </div>
        </div>
        <div id="neg-monthly-box"><div class="neg-skeleton"></div></div>
      </section>

      <section class="neg-section">
        <h3>${esc(t.mixTitle)}</h3>
        ${ctx.ll97 ? mixDonut(ctx.ll97.mix, lang) : `<p class="neg-muted">—</p>`}
      </section>

      <section class="neg-section">
        <h3>${esc(t.ll97Title)}</h3>
        ${ctx.ll97
          ? `<div id="neg-ll97-bars-box">${ll97Bars(ctx.ll97, lang)}</div>
             <div class="neg-sim-card">
               <div class="neg-sim-head">
                 <strong>🎛 ${esc(t.simTitle)}</strong>
                 <button class="neg-yr-chip" id="neg-sim-reset">${esc(t.simReset)}</button>
               </div>
               <label class="neg-sim-row"><span>${esc(t.elecLabel)} <b id="neg-sim-ev">0%</b></span><input type="range" id="neg-sim-e" min="0" max="60" value="0" step="5"></label>
               <label class="neg-sim-row"><span>${esc(t.gasLabel)} / ${esc(t.oilLabel)} <b id="neg-sim-fv">0%</b></span><input type="range" id="neg-sim-f" min="0" max="100" value="0" step="5"></label>
               <label class="neg-sim-row"><span>${esc(t.steamLabel)} <b id="neg-sim-sv">0%</b></span><input type="range" id="neg-sim-s" min="0" max="80" value="0" step="5"></label>
               <div class="neg-sim-out" id="neg-sim-out"></div>
             </div>
             ${ctx.ll97.maybeArt321 ? `<div class="neg-note-chip">ℹ ${esc(t.art321Note)}</div>` : ''}
             <p class="neg-micro-note">${lang === 'es' ? 'Grupo ESPM' : 'ESPM Group'}: <strong>${esc(ctx.ll97.group)}</strong> (${esc(ctx.ll97.method === 'weighted' ? (lang === 'es' ? 'ponderado por usos' : 'area-weighted') : (lang === 'es' ? 'uso principal' : 'primary use'))} · ${esc(ctx.ll97.rule)}). ${esc(t.ll97Note)}</p>`
          : `<p class="neg-muted">${esc(t.ll97NoData)}</p>`}
      </section>

      <section class="neg-section">
        <h3>${esc(t.vsNational)}</h3>
        ${eui > 0 && euiMed > 0 ? `<div class="neg-cmp-label">${esc(t.siteEui)}</div>${compareBar(eui, euiMed, 'kBtu/ft²', lang)}` : ''}
        ${srcEui > 0 && srcMed > 0 ? `<div class="neg-cmp-label">${esc(t.sourceEui)}</div>${compareBar(srcEui, srcMed, 'kBtu/ft²', lang)}` : ''}
        ${!(eui > 0 && euiMed > 0) && !(srcEui > 0 && srcMed > 0) ? `<p class="neg-muted">—</p>` : ''}
      </section>

      <div class="neg-kv-grid">
        <div class="neg-kv"><span>${esc(t.waterTitle)}</span><strong>${waterVal !== '—' ? `${waterVal} kgal` : '—'}</strong></div>
        <div class="neg-kv"><span>${esc(t.electric)}</span><strong>${fmtNum(latest?.electricity_use_grid_purchase_1, 0) !== '—' ? `${fmtNum(latest.electricity_use_grid_purchase_1, 0)} kWh` : '—'}</strong></div>
        <div class="neg-kv"><span>${esc(t.gas)}</span><strong>${fmtNum(latest?.natural_gas_use_kbtu, 0) !== '—' ? `${fmtNum(latest.natural_gas_use_kbtu, 0)} kBtu` : '—'}</strong></div>
        <div class="neg-kv"><span>${esc(t.steamLabel)}</span><strong>${fmtNum(latest?.district_steam_use_kbtu, 0) !== '—' ? `${fmtNum(latest.district_steam_use_kbtu, 0)} kBtu` : '—'}</strong></div>
      </div>

      ${cert && !/not available|n\/a/i.test(cert) ? `<div class="neg-note-chip">🏅 ${esc(t.cert)}: ${esc(cert)}</div>` : ''}
      ${latest?.percent_of_electricity_that && Number(latest.percent_of_electricity_that) > 0 ? `<div class="neg-note-chip">⚡ Green Power / RECs: <strong>${fmtNum(latest.percent_of_electricity_that, 0)}%</strong>${latest.green_power_offsite_kwh && Number(latest.green_power_offsite_kwh) > 0 ? ` (${fmtNum(latest.green_power_offsite_kwh, 0)} kWh off-site)` : ''}</div>` : ''}
      ${latest?.leed_us_project_id && !/not available|n\/a/i.test(latest.leed_us_project_id) ? `<div class="neg-note-chip">🌿 LEED ID: <strong>${esc(latest.leed_us_project_id)}</strong></div>` : ''}
      ${reason && !/not available|n\/a/i.test(reason) && ctx.info.score == null ? `<div class="neg-note-chip">${esc(t.reasonNoScore)}: ${esc(reason)}</div>` : ''}
    `;

    // Conectar simulador interactivo LL97
    if (ctx.ll97) {
      const eIn = pane.querySelector('#neg-sim-e');
      const fIn = pane.querySelector('#neg-sim-f');
      const sIn = pane.querySelector('#neg-sim-s');
      const eLbl = pane.querySelector('#neg-sim-ev');
      const fLbl = pane.querySelector('#neg-sim-fv');
      const sLbl = pane.querySelector('#neg-sim-sv');
      const barsBox = pane.querySelector('#neg-ll97-bars-box');
      const outBox = pane.querySelector('#neg-sim-out');
      const baseP24 = ctx.ll97.penalty2024;
      const baseP30 = ctx.ll97.penalty2030;
      const runSim = () => {
        const ec = Number(eIn?.value || 0);
        const fc = Number(fIn?.value || 0);
        const sc = Number(sIn?.value || 0);
        if (eLbl) eLbl.textContent = ec ? `-${ec}%` : '0%';
        if (fLbl) fLbl.textContent = fc ? `-${fc}%` : '0%';
        if (sLbl) sLbl.textContent = sc ? `-${sc}%` : '0%';
        const sim = estimateLL97(ctx.ll84Latest, { elecCutPct: ec, fuelCutPct: fc, steamCutPct: sc });
        if (!sim || !barsBox || !outBox) return;
        barsBox.innerHTML = ll97Bars(sim, lang);
        const save24 = Math.max(0, baseP24 - sim.penalty2024);
        const save30 = Math.max(0, baseP30 - sim.penalty2030);
        const fmtSave = (v) => `$${Math.round(Math.max(0, v)).toLocaleString('en-US')}`;
        if (ec === 0 && fc === 0 && sc === 0) {
          outBox.textContent = lang === 'es'
            ? 'Mueve los controles para simular reducción eléctrica, electrificación o eficiencia en vapor.'
            : 'Adjust sliders to simulate electric cuts, fuel electrification, or steam efficiency.';
        } else {
          outBox.innerHTML = lang === 'es'
            ? `Ahorro est. 2024–29: <strong>${fmtSave(save24)}/año</strong> · 2030–34: <strong>${fmtSave(save30)}/año</strong> (${fmtSave((save24 + save30) * 5)} en 10 años)`
            : `Est. savings 2024–29: <strong>${fmtSave(save24)}/yr</strong> · 2030–34: <strong>${fmtSave(save30)}/yr</strong> (${fmtSave((save24 + save30) * 5)} over 10 yrs)`;
        }
      };
      eIn?.addEventListener('input', runSim);
      fIn?.addEventListener('input', runSim);
      sIn?.addEventListener('input', runSim);
      pane.querySelector('#neg-sim-reset')?.addEventListener('click', () => {
        if (eIn) eIn.value = '0';
        if (fIn) fIn.value = '0';
        if (sIn) sIn.value = '0';
        runSim();
      });
      runSim();
    }

    const loadYr = async (yr) => {
      const box = pane.querySelector('#neg-monthly-box');
      if (!box) return;
      box.innerHTML = `<div class="neg-skeleton"></div>`;
      const rows = await fetchMonthly(ctx.info.pid, yr);
      if (ctx !== currentCtx) return;
      box.innerHTML = monthlyChart(rows, lang);
    };

    pane.querySelectorAll('[data-myr]').forEach((b) => {
      b.addEventListener('click', () => {
        pane.querySelectorAll('[data-myr]').forEach((x) => x.classList.toggle('active', x === b));
        loadYr(Number(b.dataset.myr));
      });
    });

    loadYr(defaultYr);
  }

  async function renderBuildingPane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-building');
    if (!pane) return;
    pane.innerHTML = `<div class="neg-skeleton"></div><div class="neg-skeleton short"></div>`;

    const bin = primaryId(ctx.info.bin, 'bin');
    const [wikiSum, elevs, towers, boilers] = await Promise.all([
      ctx.wikidata?.wikiTitle ? fetchWikiSummary(ctx.wikidata.wikiTitle) : Promise.resolve(null),
      bin ? fetchElevators(bin) : Promise.resolve(null),
      bin ? fetchCoolingTowers(bin) : Promise.resolve(null),
      bin ? fetchBoilers(bin) : Promise.resolve(null),
    ]);
    if (ctx !== currentCtx) return;
    ctx.wikiSummary = wikiSum;

    const p = ctx.pluto;
    const lpc = ctx.lpc;
    const heightFt = ctx.footprint?.properties?.height_roof ? Math.round(Number(ctx.footprint.properties.height_roof)) : ctx.info.heightFt;

    const wikiHtml = wikiSum
      ? `<section class="neg-section">
          <h3>${esc(t.wikiTitle)}</h3>
          <div class="neg-wiki-card">
            <p>${esc(wikiSum.extract)}</p>
            <a href="${wikiSum.url}" target="_blank" rel="noopener">Wikipedia ↗</a>
          </div>
        </section>`
      : '';

    const lpcHtml = lpc
      ? `<section class="neg-section">
          <h3>${esc(t.lpcTitle)}</h3>
          <div class="neg-kv-grid">
            <div class="neg-kv"><span>${esc(t.architect)}</span><strong>${esc(lpc.arch_build || ctx.wikidata?.architect || '—')}</strong></div>
            <div class="neg-kv"><span>${esc(t.style)}</span><strong>${esc(lpc.style_prim || '—')}</strong></div>
            <div class="neg-kv"><span>${esc(t.datesBuilt)}</span><strong>${esc(lpc.date_combo || '—')}</strong></div>
            <div class="neg-kv"><span>${esc(t.district)}</span><strong>${esc(lpc.hist_dist || '—')}</strong></div>
            <div class="neg-kv"><span>${esc(t.origUse)}</span><strong>${esc(lpc.use_orig || '—')}</strong></div>
            <div class="neg-kv"><span>${esc(t.developer)}</span><strong>${esc(lpc.own_devel || '—')}</strong></div>
          </div>
        </section>`
      : (ctx.wikidata?.architect ? `<section class="neg-section"><h3>Wikidata</h3><div class="neg-kv-grid"><div class="neg-kv"><span>${esc(t.architect)}</span><strong>${esc(ctx.wikidata.architect)}</strong></div><div class="neg-kv"><span>${lang === 'es' ? 'Altura Wikidata' : 'Wikidata height'}</span><strong>${ctx.wikidata.height ? `${ctx.wikidata.height} m` : '—'}</strong></div></div></section>` : '');

    const altered = [p?.yearalter1, p?.yearalter2].filter((y) => Number(y) > 0).join(', ') || '—';

    pane.innerHTML = `
      ${wikiHtml}
      ${lpcHtml}
      <section class="neg-section">
        <h3>${esc(t.plutoTitle)}</h3>
        <div class="neg-kv-grid">
          <div class="neg-kv"><span>${esc(t.bldgClass)}</span><strong>${esc(p?.bldgclass || '—')}</strong></div>
          <div class="neg-kv"><span>${esc(t.zoning)}</span><strong>${esc(p?.zonedist1 || '—')}</strong></div>
          <div class="neg-kv"><span>${esc(t.floors)}</span><strong>${p?.numfloors ? fmtNum(p.numfloors, 0) : (ctx.wikidata?.floors || '—')}</strong></div>
          <div class="neg-kv"><span>${esc(t.units)}</span><strong>${p ? `${fmtNum(p.unitsres, 0)} / ${fmtNum(p.unitstotal, 0)}` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.lotArea)}</span><strong>${p?.lotarea ? `${fmtNum(p.lotarea, 0)} ft²` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.bldgArea)}</span><strong>${p?.bldgarea ? `${fmtNum(p.bldgarea, 0)} ft²` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.yearBuilt)}</span><strong>${p?.yearbuilt && Number(p.yearbuilt) > 0 ? Math.trunc(Number(p.yearbuilt)) : (ctx.info.yearBuilt || '—')}</strong></div>
          <div class="neg-kv"><span>${esc(t.altered)}</span><strong>${esc(altered)}</strong></div>
          <div class="neg-kv"><span>${esc(t.heightLabel)}</span><strong>${heightFt ? `${heightFt} ft (${Math.round(heightFt * 0.3048)} m)` : '—'}</strong></div>
          <div class="neg-kv"><span>BBL / BIN</span><strong>${esc(primaryId(ctx.info.bbl, 'bbl') || '—')} / ${esc(bin || '—')}</strong></div>
        </div>
      </section>

      <section class="neg-section">
        <h3>${esc(t.systemsTitle)}</h3>
        <div class="neg-kv-grid">
          <div class="neg-kv"><span>${esc(t.elevators)}</span><strong>${elevs ? `${elevs.total} (${elevs.active} act.)` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.coolingTowers)}</span><strong>${towers ? towers.total : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.boilers)}</span><strong>${boilers ? boilers.total : '—'}</strong></div>
        </div>
        ${!elevs && !towers && !boilers ? `<p class="neg-muted">${esc(t.noSystemsData)}</p>` : ''}
      </section>
    `;
  }

  function renderOwnerPane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-owner');
    if (!pane) return;
    const bbl = primaryId(ctx.info.bbl, 'bbl');
    const parts = parseBblParts(bbl);

    const plutoHtml = ctx.pluto?.ownername
      ? `<div class="neg-owner-card">
          <div class="neg-owner-label">${esc(t.ownerPluto)}</div>
          <div class="neg-owner-name">${esc(ctx.pluto.ownername)}</div>
          ${ctx.pluto.ownertype ? `<div class="neg-owner-sub">${lang === 'es' ? 'Tipo' : 'Type'}: ${esc(ctx.pluto.ownertype)}</div>` : ''}
        </div>`
      : `<div class="neg-owner-card muted"><div class="neg-owner-label">${esc(t.ownerPluto)}</div><div class="neg-muted">${esc(t.noOwnerData)}</div></div>`;

    const dofHtml = ctx.dof
      ? `<div class="neg-owner-card">
          <div class="neg-owner-label">${esc(t.ownerDof)} · FY ${esc(ctx.dof.year || '')}</div>
          <div class="neg-owner-name">${esc(fmtUsd(ctx.dof.curmkttot))}</div>
          <div class="neg-owner-sub">${esc(ctx.dof.owner || '')} · ${lang === 'es' ? 'Tasado' : 'Assessed'}: ${esc(fmtUsd(ctx.dof.curacttot))}</div>
        </div>`
      : '';

    const dobBiz = cleanDobBiz(ctx.dobNow?.owner_s_business_name);
    const dobPerson = cleanText(`${ctx.dobNow?.owner_first_name || ''} ${ctx.dobNow?.owner_last_name || ''}`);
    const dobHtml = ctx.dobNow && (dobBiz || dobPerson)
      ? `<div class="neg-owner-card">
          <div class="neg-owner-label">${esc(t.ownerDob)} · ${esc(fmtDate(ctx.dobNow.filing_date, lang))}</div>
          ${dobBiz ? `<div class="neg-owner-name">${esc(dobBiz)}</div>` : (dobPerson ? `<div class="neg-owner-name">${esc(dobPerson)}</div>` : '')}
          <div class="neg-owner-sub">${dobBiz && dobPerson ? `${esc(dobPerson)}${ctx.dobNow.owner_type ? ' · ' : ''}` : ''}${esc(ctx.dobNow.owner_type || '')}</div>
        </div>`
      : `<div class="neg-owner-card muted"><div class="neg-owner-label">${esc(t.ownerDob)}</div><div class="neg-muted">${esc(t.noDobData)}</div></div>`;

    const acrisHtml = ctx.acris?.length
      ? ctx.acris.map((d) => `
          <div class="neg-acris-item">
            <div class="neg-acris-head">
              <strong>${esc(d.docLabel[lang] || d.docType)}</strong>
              <span>${esc(fmtDate(d.date, lang))}${d.amount ? ` · <b>${esc(fmtUsd(d.amount))}</b>` : ''}</span>
            </div>
            ${d.sellers.length ? `<div class="neg-acris-party"><span>${esc(t.acrisSeller)}:</span> ${esc(d.sellers.map((s) => s.name).join(', '))}</div>` : ''}
            ${d.buyers.length ? `<div class="neg-acris-party"><span>${esc(t.acrisBuyer)}:</span> ${esc(d.buyers.map((b) => b.name).join(', '))}</div>` : ''}
            <a class="neg-micro-link" href="${OFFICIAL_LINKS.acrisDoc(d.docId)}" target="_blank" rel="noopener">ACRIS #${esc(d.docId)} ↗</a>
          </div>
        `).join('')
      : `<p class="neg-muted">${esc(t.acrisNone)}</p>`;

    const hpdHtml = renderHpdContacts(ctx.hpd, lang, t);

    pane.innerHTML = `
      <p class="neg-privacy-note">🔒 ${esc(t.privacyNote)}</p>
      <div class="neg-label-actions" style="margin-bottom:12px">
        <button class="neg-btn neg-btn-primary" id="neg-copy-pitch">✉ ${lang === 'es' ? 'Copiar Pitch' : 'Copy Pitch'}</button>
        <button class="neg-btn" id="neg-copy-contacts">📋 ${esc(t.copyContacts)}</button>
        <button class="neg-btn" id="neg-dl-vcard">👤 ${esc(t.downloadVcard)}</button>
      </div>
      ${plutoHtml}
      ${ctx.pluto?.ownername ? `<div class="neg-portfolio-box" id="neg-portfolio-box"><button class="neg-btn neg-full" id="neg-load-portfolio">🏢 ${lang === 'es' ? 'Buscar otros edificios de este propietario' : 'Find other buildings by this owner'}</button></div>` : ''}
      ${dofHtml}
      ${dobHtml}
      <div class="neg-owner-card">
        <div class="neg-owner-label">${esc(t.contactsHpd)}</div>
        ${hpdHtml}
      </div>
      <section class="neg-section">
        <h3>${esc(t.acrisTitle)}</h3>
        ${acrisHtml}
      </section>
      ${parts ? `
      <section class="neg-section">
        <h3>${lang === 'es' ? 'Registros oficiales' : 'Official records'}</h3>
        <div class="neg-links-grid">
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.bisProfile(parts.boro, parts.block, parts.lot)}" target="_blank" rel="noopener">DOB BIS ↗</a>
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.zola(parts.boro, parts.block, parts.lot)}" target="_blank" rel="noopener">ZoLa ↗</a>
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.hpdOnline}" target="_blank" rel="noopener">HPD Online ↗</a>
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.acris(parts.boro, parts.block, parts.lot)}" target="_blank" rel="noopener">ACRIS ↗</a>
        </div>
      </section>` : ''}
    `;

    pane.querySelector('#neg-copy-pitch')?.addEventListener('click', () => {
      const lead = computeLeadScore(ctx.info, {
        ll97Penalty2024: ctx.ll97?.penalty2024 || 0,
        ll97Penalty2030: ctx.ll97?.penalty2030 || 0,
      });
      const pitch = buildOutreachPitch({
        info: ctx.info,
        lead,
        ll97: ctx.ll97,
        ownerName: ctx.pluto?.ownername || ctx.dof?.owner || '',
        lang,
      });
      navigator.clipboard?.writeText(pitch).then(() => showToast?.(lang === 'es' ? 'Pitch listo para enviar (copiado)' : 'Sales pitch copied to clipboard'));
    });
    pane.querySelector('#neg-load-portfolio')?.addEventListener('click', async () => {
      const box = pane.querySelector('#neg-portfolio-box');
      if (!box || !ctx.pluto?.ownername) return;
      box.innerHTML = `<div class="neg-skeleton short"></div>`;
      const lots = await fetchOwnerPortfolio(ctx.pluto.ownername, bbl);
      if (ctx !== currentCtx) return;
      if (!lots.length) {
        box.innerHTML = `<p class="neg-muted">${lang === 'es' ? 'No se encontraron otras propiedades con este nombre exacto en PLUTO.' : 'No other properties matched this exact owner name in PLUTO.'}</p>`;
        return;
      }
      const store = getStore?.();
      box.innerHTML = `
        <div class="neg-owner-card">
          <div class="neg-owner-label">${lang === 'es' ? `Portafolio detectado (${lots.length} lotes)` : `Owner portfolio (${lots.length} lots)`}</div>
          <div class="neg-port-list">
            ${lots.slice(0, 15).map((lot) => {
              const idx = store?.byBbl?.get(lot.bbl);
              const row = idx !== undefined ? store.rows[idx] : null;
              const g = row ? row[8] : '—';
              const gm = GRADE_META[g] || { color: '#475569', text: '#fff' };
              const sqft = Number(lot.bldgarea) > 0 ? `${Math.round(Number(lot.bldgarea)).toLocaleString('en-US')} ft²` : '';
              return `<button class="neg-port-item" data-pf-pid="${row ? esc(row[0]) : ''}" data-pf-bbl="${esc(lot.bbl)}">
                <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(g)}</span>
                <div><strong>${esc(lot.address || `BBL ${lot.bbl}`)}</strong><small>${esc(lot.borough || '')}${sqft ? ` · ${sqft}` : ''}</small></div>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;
      box.querySelectorAll('.neg-port-item').forEach((b) => {
        b.addEventListener('click', () => {
          onOpenBuilding?.({ pid: b.dataset.pfPid, bbl: b.dataset.pfBbl });
        });
      });
    });
    pane.querySelector('#neg-copy-contacts')?.addEventListener('click', () => {
      const text = buildPlainContacts(ctx);
      navigator.clipboard?.writeText(text).then(() => showToast?.(t.copiedText));
    });
    pane.querySelector('#neg-dl-vcard')?.addEventListener('click', () => downloadVcard(ctx));
  }

  function renderHpdContacts(hpd, lang, t) {
    if (!hpd?.contacts?.length) return `<p class="neg-muted">${esc(t.noHpdData)}</p>`;
    const order = ['CorporateOwner', 'IndividualOwner', 'JointOwner', 'HeadOfficer', 'Agent', 'SiteManager', 'Officer', 'Shareholder', 'Lessee'];
    const sorted = [...hpd.contacts].sort((a, b) => {
      const ia = order.indexOf(a.type);
      const ib = order.indexOf(b.type);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return `
      <div class="neg-hpd-meta">${esc(t.hpdRegMeta(hpd.reg.registrationid, fmtDate(hpd.reg.lastregistrationdate, lang), fmtDate(hpd.reg.registrationenddate, lang)))}</div>
      <div class="neg-contacts-list">
        ${sorted.map((c) => {
          const role = CONTACT_TYPE_LABELS[c.type]?.[lang] || c.type;
          const person = cleanText(`${c.firstname || ''} ${c.middleinitial || ''} ${c.lastname || ''}`);
          const corp = cleanText(c.corporationname);
          const street = cleanText(`${c.businesshousenumber || ''} ${c.businessstreetname || ''} ${c.businessapartment || ''}`);
          const city = cleanText(`${c.businesscity || ''}${c.businesscity && c.businessstate ? ', ' : ''}${c.businessstate || ''} ${c.businesszip || ''}`);
          return `
            <div class="neg-contact-item">
              <div class="neg-contact-role">${esc(role)}${c.title ? ` · ${esc(c.title)}` : ''}</div>
              ${corp ? `<div class="neg-contact-main">${esc(corp)}</div>` : ''}
              ${person ? `<div class="neg-contact-sub">${esc(person)}</div>` : ''}
              ${street || city ? `<div class="neg-contact-addr">${esc(`${street}${street && city ? ', ' : ''}${city}`)}</div>` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function buildPlainContacts(ctx) {
    const lines = [`${displayTitle(ctx.info.name, ctx.info.addr)} (${ctx.info.addr}) — BBL ${primaryId(ctx.info.bbl, 'bbl')}`];
    if (ctx.pluto?.ownername) lines.push(`PLUTO Owner: ${ctx.pluto.ownername}`);
    if (ctx.dobNow) {
      const p = cleanText(`${ctx.dobNow.owner_first_name || ''} ${ctx.dobNow.owner_last_name || ''}`);
      lines.push(`DOB NOW: ${ctx.dobNow.owner_s_business_name || ''} ${p}`.trim());
    }
    if (ctx.hpd?.contacts?.length) {
      lines.push('HPD Contacts:');
      for (const c of ctx.hpd.contacts) {
        const p = cleanText(`${c.firstname || ''} ${c.lastname || ''}`);
        const a = cleanText(`${c.businesshousenumber || ''} ${c.businessstreetname || ''}, ${c.businesscity || ''} ${c.businessstate || ''} ${c.businesszip || ''}`);
        lines.push(`- [${c.type}] ${c.corporationname || ''} ${p} | ${a}`.trim());
      }
    }
    lines.push('Note: NYC Open Data does not publish owner phone numbers or emails.');
    return lines.join('\n');
  }

  function downloadVcard(ctx) {
    const org = ctx.pluto?.ownername || ctx.hpd?.contacts?.[0]?.corporationname || displayTitle(ctx.info.name, ctx.info.addr);
    const first = ctx.hpd?.contacts?.find((c) => c.firstname || c.lastname);
    const fn = first ? cleanText(`${first.firstname || ''} ${first.lastname || ''}`) : org;
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${fn}`,
      `ORG:${org}`,
      `ADR;TYPE=WORK:;;${ctx.info.addr || ''};${ctx.info.borough || 'New York'};NY;${ctx.info.zip || ''};USA`,
      `NOTE:BBL ${primaryId(ctx.info.bbl, 'bbl')} · Source: NYC Open Data (no phone/email published)`,
      'END:VCARD',
    ].join('\r\n');
    const blob = new Blob([vcf], { type: 'text/vcard' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nyc-owner-${primaryId(ctx.info.bbl, 'bbl') || 'building'}.vcf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  async function renderCompliancePane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-compliance');
    if (!pane) return;
    pane.innerHTML = `<div class="neg-skeleton"></div><div class="neg-skeleton short"></div>`;

    const bbl = primaryId(ctx.info.bbl, 'bbl');
    const [dobSum, hpdViol, c311] = await Promise.all([
      bbl ? fetchDobViolationsSummary(bbl) : Promise.resolve(null),
      bbl ? fetchHpdViolationsSummary(bbl) : Promise.resolve(null),
      bbl ? fetch311Summary(bbl) : Promise.resolve(null),
    ]);
    if (ctx !== currentCtx) return;

    const eViols = ctx.energyViols || [];
    const hasActive = (pred) => eViols.some((v) => /active/i.test(v.violation_status || '') && pred(String(v.violation_type || '').toUpperCase()));
    const ll84Bad = ctx.info.grade === 'F' || hasActive((vt) => vt === 'FTF-EN-BENCH' || vt === 'DQ-EN-BENCH');
    const ll33Bad = hasActive((vt) => vt.startsWith('FTP-EN-EGRDE'));
    const ll87Bad = hasActive((vt) => vt === 'FTF-EN-EARCX');
    const ll97Bad = hasActive((vt) => vt.includes('LL97'));

    const light = (bad, label, na = false) => `
      <div class="neg-law-card ${na ? 'na' : bad ? 'alert' : 'ok'}">
        <span class="neg-law-dot"></span>
        <div>
          <strong>${esc(label)}</strong>
          <small>${esc(na ? t.statusNa : bad ? t.statusAlert : t.statusOk)}</small>
        </div>
      </div>
    `;

    const violRows = eViols.length
      ? eViols.slice(0, 12).map((v) => `
          <div class="neg-viol-item">
            <div class="neg-viol-head">
              <strong>${esc(v.violation_type)}</strong>
              <span class="neg-viol-status ${/active/i.test(v.violation_status || '') ? 'bad' : 'ok'}">${esc(v.violation_status || '—')}</span>
            </div>
            <small>${esc(fmtDate(v.violation_issue_date))} · ${esc(v.device_type || '')}</small>
            ${v.violation_remarks ? `<p>${esc(v.violation_remarks)}</p>` : ''}
          </div>
        `).join('')
      : `<p class="neg-muted">${esc(t.noEnergyViols)}</p>`;

    pane.innerHTML = `
      <section class="neg-section">
        <h3>${esc(t.complianceTitle)}</h3>
        <div class="neg-law-grid">
          ${light(ll84Bad, t.lawLl84, ctx.uncovered)}
          ${light(ll33Bad, t.lawLl33, ctx.uncovered)}
          ${light(ll87Bad, t.lawLl87, ctx.uncovered)}
          ${light(ll97Bad || (ctx.ll97?.penalty2024 > 0), t.lawLl97, ctx.uncovered && !ll97Bad)}
        </div>
      </section>

      <section class="neg-section">
        <h3>${esc(t.energyViolList)} (${eViols.length})</h3>
        ${violRows}
      </section>

      <section class="neg-section">
        <h3>${esc(t.otherViolSummary)}</h3>
        <div class="neg-kv-grid">
          <div class="neg-kv"><span>${esc(t.dobViolLabel)}</span><strong>${dobSum ? `${dobSum.dobOpen} / ${dobSum.dobTotal}` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.ecbViolLabel)}</span><strong>${dobSum ? `${dobSum.ecbOpen} / ${dobSum.ecbTotal}` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.hpdViolLabel)}</span><strong>${hpdViol ? `${hpdViol.total} (A:${hpdViol.A} B:${hpdViol.B} C:${hpdViol.C})` : '—'}</strong></div>
          <div class="neg-kv"><span>${esc(t.c311Label)}</span><strong>${c311 ? c311.total : '—'}</strong></div>
        </div>
        ${c311?.top?.length ? `<div class="neg-311-list">${c311.top.map((r) => `<span class="neg-311-pill">${esc(r.type)} (${r.count})</span>`).join('')}</div>` : ''}
      </section>
    `;
  }

  function renderHistoryPane(ctx) {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-history');
    if (!pane) return;

    const events = [];
    const yb = ctx.pluto?.yearbuilt && Number(ctx.pluto.yearbuilt) > 0 ? Math.trunc(Number(ctx.pluto.yearbuilt)) : ctx.info.yearBuilt;
    if (yb) events.push({ year: String(yb), title: lang === 'es' ? 'Construcción original' : 'Original construction', sub: ctx.lpc?.arch_build || '' });
    if (ctx.pluto?.yearalter1 && Number(ctx.pluto.yearalter1) > 0) events.push({ year: String(Math.trunc(Number(ctx.pluto.yearalter1))), title: lang === 'es' ? 'Alteración mayor #1' : 'Major alteration #1', sub: '' });
    if (ctx.pluto?.yearalter2 && Number(ctx.pluto.yearalter2) > 0) events.push({ year: String(Math.trunc(Number(ctx.pluto.yearalter2))), title: lang === 'es' ? 'Alteración mayor #2' : 'Major alteration #2', sub: '' });
    if (ctx.lpc?.hist_dist) events.push({ year: 'LPC', title: ctx.lpc.hist_dist, sub: ctx.lpc.lm_orig || '' });
    for (const d of (ctx.acris || []).slice(0, 4)) {
      const y = String(d.date || '').slice(0, 4);
      if (y) events.push({ year: y, title: d.docLabel[lang] || d.docType, sub: d.amount ? fmtUsd(d.amount) : (d.buyers?.[0]?.name || '') });
    }
    if (ctx.dob22?.letterscore) {
      events.push({ year: '2022', title: t.dob2022Badge(cleanText(ctx.dob22.letterscore).toUpperCase(), parseScore(ctx.dob22.energy_star_score)), sub: 'DOB LL33' });
    }
    events.sort((a, b) => String(b.year).localeCompare(String(a.year)));

    pane.innerHTML = `
      ${!ctx.uncovered && ctx.info.grade !== 'F' ? `<section class="neg-section"><h3>ENERGY STAR</h3>${historyBars(ctx.liveHist || ctx.info.hist, lang)}</section>` : ''}
      ${ctx.dob22?.letterscore ? `<div class="neg-dob2022-pill"><span class="neg-mini-badge" style="background:${(GRADE_META[cleanText(ctx.dob22.letterscore).toUpperCase()] || GRADE_META.N).color};color:${(GRADE_META[cleanText(ctx.dob22.letterscore).toUpperCase()] || GRADE_META.N).text}">${esc(cleanText(ctx.dob22.letterscore).toUpperCase())}</span>${esc(t.dob2022Badge(cleanText(ctx.dob22.letterscore).toUpperCase(), parseScore(ctx.dob22.energy_star_score)))}</div>` : ''}
      <section class="neg-section" style="margin-top:14px">
        <h3>${esc(t.timelineTitle)}</h3>
        <div class="neg-timeline">
          ${events.length ? events.map((ev) => `
            <div class="neg-tl-item">
              <span class="neg-tl-yr">${esc(ev.year)}</span>
              <div><strong>${esc(ev.title)}</strong>${ev.sub ? `<small>${esc(ev.sub)}</small>` : ''}</div>
            </div>
          `).join('') : `<p class="neg-muted">—</p>`}
        </div>
      </section>
    `;
  }

  async function renderSourcesPane(ctx) {
    const t = I18N[getLang()] || I18N.es;
    const pane = panelEl.querySelector('#neg-pane-sources');
    if (!pane) return;
    const keys = ['ll84', 'll84Monthly', 'dobSafetyViol', 'll33_2022', 'pluto', 'dofValuation', 'acrisLegals', 'hpdReg', 'hpdContacts', 'dobNow', 'lpc', 'elevators', 'coolingTowers', 'boilers', 'dobViol', 'ecbViol', 'hpdViol', 'nyc311', 'footprints'];
    pane.innerHTML = `
      <p class="neg-muted">${esc(t.sourcesDesc)}</p>
      <div class="neg-src-list" id="neg-src-list">
        ${keys.map((k) => {
          const ds = DATASETS[k];
          return `<a class="neg-src-item" href="${ds.pageUrl}" target="_blank" rel="noopener">
            <div><strong>${esc(ds.name)}</strong><small>ID: ${esc(ds.id)}</small></div>
            <span class="neg-src-date" data-src="${k}">…</span>
          </a>`;
        }).join('')}
      </div>
    `;
    const list = await Promise.all(keys.map((k) => fetchDatasetUpdated(k).then((ts) => [k, ts])));
    if (ctx !== currentCtx) return;
    for (const [k, ts] of list) {
      const el = pane.querySelector(`[data-src="${k}"]`);
      if (el) el.textContent = ts ? fmtDate(ts) : '—';
    }
  }

  function ensureTabLoaded(tabId) {
    if (!currentCtx) return;
    if (tabLoaded.has(tabId)) return;
    tabLoaded.add(tabId);
    if (tabId === 'energy') renderEnergyPane(currentCtx);
    else if (tabId === 'building') renderBuildingPane(currentCtx);
    else if (tabId === 'owner') renderOwnerPane(currentCtx);
    else if (tabId === 'compliance') renderCompliancePane(currentCtx);
    else if (tabId === 'history') renderHistoryPane(currentCtx);
    else if (tabId === 'sources') renderSourcesPane(currentCtx);
  }

  async function openContext(info, { uncovered = false, footprint = null } = {}) {
    const seq = ++renderSeq;
    const keyId = String(info.pid || primaryId(info.bbl, 'bbl'));
    const ctx = {
      info,
      uncovered,
      footprint,
      keyId,
      ll84Latest: null,
      liveHist: null,
      ll97: null,
      pluto: null,
      dof: null,
      acris: [],
      hpd: null,
      dobNow: null,
      dob22: null,
      lpc: null,
      energyViols: [],
      wikidata: null,
      commons: [],
      aerialUrl: null,
    };
    currentCtx = ctx;
    tabLoaded = new Set(['overview']);
    activeTab = 'overview';

    pushRecent({
      pid: info.pid,
      bbl: primaryId(info.bbl, 'bbl'),
      name: uncovered ? (info.addr || `BBL ${primaryId(info.bbl, 'bbl')}`) : displayTitle(info.name, info.addr),
      addr: info.addr,
      grade: uncovered ? 'N' : info.grade,
      score: info.score,
    });

    applyGradeTheme(uncovered ? 'N' : info.grade);
    const vt = withViewTransition(() => {
      openPanel();
      renderHeaderShell(ctx);
      renderOverviewPane(ctx);
    });
    if (vt?.updateCallbackDone) {
      await vt.updateCallbackDone.catch(() => {});
    }
    if (seq !== renderSeq) return;

    if (!uncovered && info.grade === 'A' && !celebratedPids.has(keyId)) {
      celebratedPids.add(keyId);
      setTimeout(() => spawnGradeSparkles(panelEl.querySelector('.neg-hero-badge-wrap')), 260);
    }

    // Montar galería inicial (provisional con Street View / skeleton)
    const galEl = panelEl.querySelector('#neg-hero-gallery');
    galleryCtrl?.destroy();
    const initSlides = buildSlides({ lat: info.lat, lon: info.lon, lang: getLang() });
    galleryCtrl = mountGallery(galEl, initSlides, { onOpenLightbox, getLang });

    const bbl = primaryId(info.bbl, 'bbl');
    const bin = primaryId(info.bin, 'bin');

    const loadGalleryAssets = async (targetLat, targetLon, targetBin, fpHint = null) => {
      const fpPromise = fpHint ? Promise.resolve(fpHint) : (targetBin ? fetchFootprintByBin(targetBin) : Promise.resolve(null));
      const [fp, wd, cm] = await Promise.all([
        fpPromise,
        bin ? fetchWikidataByBin(bin, targetLat, targetLon) : fetchWikidataByBin('', targetLat, targetLon),
        targetLat != null && targetLon != null
          ? fetchCommonsNearby(targetLat, targetLon, { hintName: info.name, hintAddr: info.addr })
          : Promise.resolve([]),
      ]);
      if (seq !== renderSeq) return;
      ctx.footprint = fp;
      ctx.wikidata = wd;
      ctx.commons = cm;
      const aerial = await renderAerialDataUrl(targetLat, targetLon, {
        footprint: fp,
        grade: uncovered ? 'N' : info.grade,
      });
      if (seq !== renderSeq) return;
      ctx.aerialUrl = aerial;
      const fullSlides = buildSlides({
        wikidata: wd,
        commons: cm,
        aerialUrl: aerial,
        lat: targetLat,
        lon: targetLon,
        lang: getLang(),
      });
      galleryCtrl?.update(fullSlides);
    };

    // Fase 1: fotos en paralelo si ya tenemos coordenadas
    if (info.lat != null && info.lon != null) {
      loadGalleryAssets(info.lat, info.lon, bin, footprint);
    }

    // Fase 2: precarga de Resumen + Dueño + Cumplimiento para chips dinámicos
    const [ll84Res, plutoRes, dofRes, hpdRes, dobNowRes, acrisRes, lpcRes, eViolRes, dob22Res] = await Promise.allSettled([
      !uncovered && info.pid ? fetchLl84Detail(info.pid) : Promise.resolve([]),
      bbl ? fetchPluto(bbl) : Promise.resolve(null),
      bbl ? fetchDofValue(bbl) : Promise.resolve(null),
      bbl ? fetchHpd(bbl) : Promise.resolve(null),
      bbl ? fetchDobNowFiling(bbl) : Promise.resolve(null),
      bbl ? fetchAcris(bbl) : Promise.resolve([]),
      (bbl || bin) ? fetchLpc(bbl, bin) : Promise.resolve(null),
      bbl ? fetchEnergyViolations(bbl) : Promise.resolve([]),
      bbl ? fetchDob2022ByBbl(bbl) : Promise.resolve(null),
    ]);
    if (seq !== renderSeq) return;

    const ll84Rows = ll84Res.status === 'fulfilled' ? ll84Res.value : [];
    if (ll84Rows.length) {
      ctx.ll84Latest = ll84Rows[0];
      ctx.ll97 = estimateLL97(ctx.ll84Latest);
      const hist = {};
      for (const r of ll84Rows) {
        const y = parseInt(r.report_year, 10);
        if (Number.isFinite(y)) hist[y] = parseScore(r.energy_star_score);
      }
      ctx.liveHist = hist;
    }
    ctx.pluto = plutoRes.status === 'fulfilled' ? plutoRes.value : null;
    ctx.dof = dofRes.status === 'fulfilled' ? dofRes.value : null;
    ctx.hpd = hpdRes.status === 'fulfilled' ? hpdRes.value : null;
    ctx.dobNow = dobNowRes.status === 'fulfilled' ? dobNowRes.value : null;
    ctx.acris = acrisRes.status === 'fulfilled' ? acrisRes.value : [];
    ctx.lpc = lpcRes.status === 'fulfilled' ? lpcRes.value : null;
    ctx.energyViols = eViolRes.status === 'fulfilled' ? eViolRes.value : [];
    ctx.dob22 = dob22Res.status === 'fulfilled' ? dob22Res.value : null;

    if (uncovered && ctx.pluto) {
      let hydratedCoords = false;
      if (!info.addr && ctx.pluto.address) info.addr = cleanText(ctx.pluto.address);
      if (!info.zip && ctx.pluto.zipcode) info.zip = cleanText(ctx.pluto.zipcode);
      if (!info.borough && bbl) {
        const bmap = { '1': 'MANHATTAN', '2': 'BRONX', '3': 'BROOKLYN', '4': 'QUEENS', '5': 'STATEN ISLAND' };
        info.borough = bmap[bbl[0]] || '';
      }
      if ((info.lat == null || info.lon == null) && ctx.pluto.latitude && ctx.pluto.longitude) {
        const lt = Number(ctx.pluto.latitude);
        const ln = Number(ctx.pluto.longitude);
        if (Number.isFinite(lt) && Number.isFinite(ln)) {
          info.lat = lt;
          info.lon = ln;
          hydratedCoords = true;
        }
      }
      const h2 = panelEl.querySelector('.neg-hero-title');
      if (h2 && info.addr) h2.textContent = info.addr;
      const addrP = panelEl.querySelector('.neg-hero-addr');
      if (addrP) addrP.textContent = `${info.addr || '—'} · ${info.borough || 'NYC'}${info.zip ? ` ${info.zip}` : ''}`;

      // Actualizar enlaces rápidos (Cómo llegar / Street View)
      const dirLink = panelEl.querySelector('#neg-pane-overview .neg-quick-actions a');
      if (dirLink) dirLink.href = OFFICIAL_LINKS.googleMaps(info.lat, info.lon, info.addr);

      if (hydratedCoords) {
        onFocusCoords?.(info.lon, info.lat, 'N', bin);
        loadGalleryAssets(info.lat, info.lon, bin, null);
      }
    }

    renderChips(ctx);
    updateOverviewLive(ctx);

    // Si el usuario ya había abierto otra pestaña mientras cargaba, refrescarla
    if (activeTab === 'energy') renderEnergyPane(ctx);
    else if (activeTab === 'owner') renderOwnerPane(ctx);
    else if (activeTab === 'history') renderHistoryPane(ctx);
    else if (activeTab === 'compliance') renderCompliancePane(ctx);
    else if (activeTab === 'building') renderBuildingPane(ctx);
  }

  function stepTab(dir) {
    if (!panelEl.classList.contains('open')) return;
    const i = TABS.findIndex((t) => t.id === activeTab);
    const next = (i + dir + TABS.length) % TABS.length;
    setTab(TABS[next].id, { focus: true });
  }

  return {
    showProperty: (info) => openContext(info, { uncovered: false }),
    showUncovered: (opts) => openContext({
      pid: '',
      name: opts.addr || '',
      addr: opts.addr || '',
      bbl: opts.bbl || '',
      bin: opts.bin || '',
      lat: opts.lat ?? null,
      lon: opts.lon ?? null,
      score: null,
      grade: 'N',
      labelYear: new Date().getFullYear(),
      type: '',
      gfa: null,
      yearBuilt: opts.yearBuilt || null,
      borough: '',
      zip: '',
      flags: 0,
      heightFt: opts.heightFt || null,
    }, { uncovered: true }),
    close: closePanel,
    isOpen: () => panelEl.classList.contains('open'),
    stepTab,
    toggleFavoriteCurrent: toggleCurrentFavorite,
    toggleCompareCurrent: toggleCurrentCompare,
    refreshLanguage() {
      if (!currentCtx || !panelEl.classList.contains('open')) return;
      renderHeaderShell(currentCtx);
      const galEl = panelEl.querySelector('#neg-hero-gallery');
      galleryCtrl?.destroy();
      const slides = buildSlides({
        wikidata: currentCtx.wikidata,
        commons: currentCtx.commons,
        aerialUrl: currentCtx.aerialUrl,
        lat: currentCtx.info.lat,
        lon: currentCtx.info.lon,
        lang: getLang(),
      });
      galleryCtrl = mountGallery(galEl, slides, { onOpenLightbox, getLang });
      renderOverviewPane(currentCtx);
      updateOverviewLive(currentCtx);
      tabLoaded = new Set(['overview']);
      if (activeTab !== 'overview') ensureTabLoaded(activeTab);
    },
    syncActionButtons() {
      if (!currentCtx) return;
      const favBtn = panelEl.querySelector('#neg-fav-btn');
      const cmpBtn = panelEl.querySelector('#neg-cmp-btn');
      if (favBtn) {
        const f = isFavorite(currentCtx.keyId);
        favBtn.textContent = f ? '★' : '☆';
        favBtn.classList.toggle('active', f);
      }
      if (cmpBtn) {
        cmpBtn.classList.toggle('active', isComparing(currentCtx.info.pid || currentCtx.keyId));
      }
      renderChips(currentCtx);
    },
  };
}
