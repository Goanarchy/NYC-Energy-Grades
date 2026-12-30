// UI v2: omnibox (recientes + favoritos + GeoSearch), chips A-F/N, drawer 4 pestañas
// (Ranking · Estadísticas · Favoritos · Comparar), modo mapa, lightbox y atajos de teclado.

import {
  ACTIVE_GRADES,
  BOROUGHS,
  GEOSEARCH_URL,
  GRADE_META,
  GRADE_ORDER,
  I18N,
  OFFICIAL_LINKS,
} from './config.js';
import {
  computeStats,
  displayTitle,
  exportRowsToCsv,
  filterRows,
  normalizeBbl,
  primaryId,
  rowToObject,
  searchLocal,
} from './data.js';
import {
  clearCompare,
  getAllLeadMeta,
  getCompare,
  getFavorites,
  getRecents,
  toggleCompare,
  toggleFavorite,
} from './favorites.js';
import { computeLeadScore, formatViolationTags, getLl87DueInfo } from './leads.js';
import { estimateLL97 } from './ll97.js';
import { renderAerialDataUrl } from './photos.js';
import { fetchDofValue, fetchFootprintByBin, fetchLl84Detail } from './sources.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtCount(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtUsd(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? `$${Math.round(n).toLocaleString('en-US')}` : '—';
}

function formatAge(isoOrMs, lang) {
  const t = I18N[lang] || I18N.es;
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || 0);
  if (!ts) return '—';
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 2) return t.justNow;
  if (mins < 60) return t.minsAgo(mins);
  const hrs = Math.floor(mins / 60);
  if (hrs < 36) return t.hoursAgo(hrs);
  return t.daysAgo(Math.floor(hrs / 24));
}

function formatSrcDate(isoOrMs, lang = 'es') {
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || 0);
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function createUI({
  store,
  getLang,
  setLang,
  onFilterChange,
  onSelectProperty,
  onSelectGeoResult,
  onFlyBorough,
  onRefresh,
  onSetMapMode,
  onToggle3D,
  onToggleTheme,
  getProfileCtrl,
}) {
  let currentStore = store;
  const filterState = { grades: new Set(), borough: '', type: '' };
  let rankingMode = 'leads'; // 'best' | 'worst' | 'leads'
  let oppFilter = 'all'; // 'all' | 'hot' | 'label' | 'll97' | 'll87due'
  let rankingLimit = 100;
  let searchResults = [];
  let activeSearchIdx = -1;
  let geoAbort = null;
  let geoTimer = null;
  let lbSlides = [];
  let lbIdx = 0;

  const $ = (sel) => document.querySelector(sel);
  const searchInput = $('#neg-search-input');
  const searchClear = $('#neg-search-clear');
  const searchDropdown = $('#neg-search-dropdown');
  const gradeChipsEl = $('#neg-grade-chips');
  const boroughEl = $('#neg-borough-chips');
  const typeSelect = $('#neg-type-select');
  const sourceBadgeEl = $('#neg-source-badge');
  const sideDrawer = $('#neg-side-drawer');
  const sideTitle = $('#neg-side-title');
  const sideBody = $('#neg-side-body');
  const helpModal = $('#neg-help-modal');
  const lightboxEl = $('#neg-lightbox');
  const toastEl = $('#neg-toast');
  let lastActive3d = false;
  let toastTimer = null;

  function showToast(msg, opts = {}) {
    if (!toastEl) return;
    const duration = typeof opts === 'number' ? opts : (opts.duration || 2800);
    const actionLabel = typeof opts === 'object' ? opts.actionLabel : null;
    const onAction = typeof opts === 'object' ? opts.onAction : null;

    if (actionLabel && onAction) {
      toastEl.innerHTML = `<span>${esc(msg)}</span><button class="neg-toast-btn">${esc(actionLabel)}</button>`;
      toastEl.querySelector('.neg-toast-btn')?.addEventListener('click', () => {
        toastEl.classList.remove('show');
        onAction();
      });
    } else {
      toastEl.textContent = msg;
    }
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
  }

  function applyTexts() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    document.documentElement.lang = lang;
    document.title = lang === 'es'
      ? 'NYC Energy Grades — Mapa interactivo (LL33 / LL95 / LL97)'
      : 'NYC Energy Grades — Interactive Map (LL33 / LL95 / LL97)';

    $('#neg-brand-title').textContent = t.brand;
    $('#neg-brand-sub').textContent = t.tagline;
    searchInput.placeholder = t.searchPlaceholder;
    searchInput.setAttribute('aria-label', lang === 'es' ? 'Buscar edificio' : 'Search building');
    searchClear.setAttribute('aria-label', lang === 'es' ? 'Limpiar' : 'Clear');
    $('#neg-btn-ranking').querySelector('span').textContent = t.ranking;
    $('#neg-btn-stats').querySelector('span').textContent = t.stats;
    $('#neg-btn-refresh').title = t.refresh;
    $('#neg-btn-refresh').setAttribute('aria-label', t.refresh);
    const themeLbl = lang === 'es' ? 'Cambiar tema del mapa' : 'Switch map theme';
    $('#neg-btn-theme').title = themeLbl;
    $('#neg-btn-theme').setAttribute('aria-label', themeLbl);
    $('#neg-btn-help').title = t.help;
    $('#neg-btn-help').setAttribute('aria-label', t.help);
    $('#neg-btn-lang').textContent = lang === 'es' ? 'EN' : 'ES';
    $('#neg-btn-lang').title = lang === 'es' ? 'Switch to English' : 'Cambiar a español';
    $('#neg-btn-lang').setAttribute('aria-label', lang === 'es' ? 'Switch to English' : 'Cambiar a español');
    $('#neg-type-select').setAttribute('aria-label', lang === 'es' ? 'Filtrar por tipo de edificio' : 'Filter by property type');
    $('#neg-grade-chips').setAttribute('aria-label', lang === 'es' ? 'Filtrar por calificación' : 'Filter by grade');
    $('#neg-borough-chips').setAttribute('aria-label', lang === 'es' ? 'Filtrar por borough' : 'Filter by borough');
    $('#neg-side-close').setAttribute('aria-label', t.close);
    $('#neg-zoom-hint').textContent = lastActive3d ? t.buildings3dActive : t.zoomHint;
    const btn3d = $('#neg-btn-3d');
    if (btn3d) {
      btn3d.title = lang === 'es' ? 'Alternar vista 2D / 3D' : 'Toggle 2D / 3D view';
      btn3d.setAttribute('aria-label', btn3d.title);
    }

    document.querySelectorAll('[data-mmode]').forEach((b) => {
      const m = b.dataset.mmode;
      b.textContent = m === 'points' ? t.mapModePoints : m === 'heat' ? t.mapModeHeat : t.mapModeSat;
    });

    renderSourceBadge();
    renderGradeChips();
    renderBoroughChips();
    renderTypeOptions();
    renderHelpModal();
    renderDrawerTabs();
    refreshDrawerIfOpen();
  }

  function renderSourceBadge() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const meta = currentStore.meta || {};
    const srcDate = formatSrcDate(meta.sourceRowsUpdatedAt, lang);
    const age = formatAge(meta.generated, lang);
    sourceBadgeEl.textContent = meta.isLive
      ? t.sourceBadgeLive(srcDate, age)
      : t.sourceBadge(srcDate, age);
  }

  function renderGradeChips() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const counts = currentStore.counts || {};
    const allActive = filterState.grades.size === 0;

    const allBtn = `
      <button class="neg-grade-chip all ${allActive ? 'active' : ''}" data-grade="ALL" title="${esc(t.all)}">
        <span class="neg-gc-letter">★</span>
        <span class="neg-gc-info">
          <strong>${esc(t.all)}</strong>
          <small>${fmtCount(counts.total)}</small>
        </span>
      </button>
    `;

    const gradeBtns = ACTIVE_GRADES.map((g) => {
      const gm = GRADE_META[g];
      const active = filterState.grades.has(g);
      const tip = lang === 'es' ? gm.es : gm.en;
      return `
        <button class="neg-grade-chip ${active ? 'active' : ''}" data-grade="${g}" style="--gc:${gm.color};--gct:${gm.text}" title="${esc(tip)}">
          <span class="neg-gc-letter">${g}</span>
          <span class="neg-gc-info">
            <strong>${esc(lang === 'es' ? gm.range : (gm.rangeEn || gm.range))}</strong>
            <small>${fmtCount(counts[g])}</small>
          </span>
        </button>
      `;
    }).join('');

    gradeChipsEl.innerHTML = allBtn + gradeBtns;
  }

  function renderBoroughChips() {
    const t = I18N[getLang()] || I18N.es;
    const allBtn = `<button class="neg-boro-chip ${!filterState.borough ? 'active' : ''}" data-boro="">${esc(t.allBoroughs)}</button>`;
    const btns = BOROUGHS.map((b) => `
      <button class="neg-boro-chip ${filterState.borough === b.key ? 'active' : ''}" data-boro="${b.key}">${esc(b.label)}</button>
    `).join('');
    boroughEl.innerHTML = allBtn + btns;
  }

  function renderTypeOptions() {
    const t = I18N[getLang()] || I18N.es;
    const prev = filterState.type;
    const opts = [`<option value="">${esc(t.allTypes)}</option>`];
    for (const tp of currentStore.topTypes || []) {
      opts.push(`<option value="${esc(tp.name)}" ${prev === tp.name ? 'selected' : ''}>${esc(tp.name)} (${fmtCount(tp.count)})</option>`);
    }
    typeSelect.innerHTML = opts.join('');
  }

  function emitFilter() {
    onFilterChange?.({ grades: filterState.grades, borough: filterState.borough, type: filterState.type });
    refreshDrawerIfOpen();
  }

  gradeChipsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-grade]');
    if (!btn) return;
    const g = btn.dataset.grade;
    if (g === 'ALL') filterState.grades.clear();
    else if (filterState.grades.has(g)) filterState.grades.delete(g);
    else filterState.grades.add(g);
    if (filterState.grades.size === ACTIVE_GRADES.length) filterState.grades.clear();
    renderGradeChips();
    const target = gradeChipsEl.querySelector(`[data-grade="${g}"]`);
    target?.classList.add('bounce');
    setTimeout(() => target?.classList.remove('bounce'), 320);
    emitFilter();
  });

  boroughEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-boro]');
    if (!btn) return;
    const key = btn.dataset.boro;
    filterState.borough = key;
    renderBoroughChips();
    emitFilter();
    if (key) {
      const bObj = BOROUGHS.find((b) => b.key === key);
      if (bObj) onFlyBorough?.(bObj.center, bObj.zoom);
    } else {
      onFlyBorough?.([-73.98, 40.75], 11.5);
    }
  });

  typeSelect.addEventListener('change', () => {
    filterState.type = typeSelect.value;
    emitFilter();
  });

  // --- Selector de modo del mapa + 2D/3D ---
  document.querySelectorAll('[data-mmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-mmode]').forEach((x) => x.classList.toggle('active', x === btn));
      onSetMapMode?.(btn.dataset.mmode);
    });
  });

  const btn3dEl = $('#neg-btn-3d');
  btn3dEl?.addEventListener('click', () => {
    const is3d = onToggle3D?.();
    btn3dEl.classList.toggle('active', !!is3d);
    btn3dEl.setAttribute('aria-pressed', String(!!is3d));
  });

  // --- Omnibox (local + GeoSearch + recientes/favoritos) ---
  function renderEmptyFocusDropdown() {
    const t = I18N[getLang()] || I18N.es;
    const favs = getFavorites().slice(0, 4);
    const favIds = new Set(favs.map((f) => f.id));
    const recs = getRecents().filter((r) => !favIds.has(r.id)).slice(0, 5);
    searchResults = [];
    activeSearchIdx = -1;
    const parts = [];
    if (favs.length) {
      parts.push(`<div class="neg-dd-head">★ ${esc(t.searchFavs)}</div>`);
      for (const f of favs) {
        const idx = searchResults.push({ kind: 'saved', data: f }) - 1;
        const gm = GRADE_META[f.grade] || GRADE_META.N;
        parts.push(`<button class="neg-dd-item" data-sidx="${idx}"><span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(f.grade)}</span><div class="neg-dd-main"><strong>${esc(f.name)}</strong><small>${esc(f.addr || f.bbl)}</small></div></button>`);
      }
    }
    if (recs.length) {
      parts.push(`<div class="neg-dd-head">↺ ${esc(t.searchRecent)}</div>`);
      for (const r of recs) {
        const idx = searchResults.push({ kind: 'saved', data: r }) - 1;
        const gm = GRADE_META[r.grade] || GRADE_META.N;
        parts.push(`<button class="neg-dd-item" data-sidx="${idx}"><span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(r.grade)}</span><div class="neg-dd-main"><strong>${esc(r.name)}</strong><small>${esc(r.addr || r.bbl)}</small></div></button>`);
      }
    }
    if (!parts.length) {
      searchDropdown.classList.remove('open');
      return;
    }
    searchDropdown.innerHTML = parts.join('');
    searchDropdown.classList.add('open');
  }

  function renderDropdown(localItems, geoItems, query) {
    const t = I18N[getLang()] || I18N.es;
    searchResults = [];
    activeSearchIdx = -1;
    if (!query) {
      renderEmptyFocusDropdown();
      return;
    }

    const parts = [];
    if (localItems.length) {
      parts.push(`<div class="neg-dd-head">${esc(t.searchLocal)}</div>`);
      for (const item of localItems) {
        const idx = searchResults.push({ kind: 'local', data: item }) - 1;
        const gm = GRADE_META[item.grade] || GRADE_META.N;
        parts.push(`
          <button class="neg-dd-item" data-sidx="${idx}" role="option">
            <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(item.grade)}</span>
            <div class="neg-dd-main">
              <strong>${esc(displayTitle(item.name, item.addr))}</strong>
              <small>${esc(item.addr || '—')} · ${esc(item.borough || 'NYC')}${item.score != null ? ` · Score ${item.score}` : ''}</small>
            </div>
          </button>
        `);
      }
    }
    if (geoItems.length) {
      parts.push(`<div class="neg-dd-head">${esc(t.searchGeo)}</div>`);
      for (const feat of geoItems) {
        const idx = searchResults.push({ kind: 'geo', data: feat }) - 1;
        const p = feat.properties || {};
        parts.push(`
          <button class="neg-dd-item" data-sidx="${idx}" role="option">
            <span class="neg-mini-badge geo">📍</span>
            <div class="neg-dd-main">
              <strong>${esc(p.name || p.label)}</strong>
              <small>${esc(p.borough || p.county || 'NYC')}${p.postalcode ? ` ${esc(p.postalcode)}` : ''}</small>
            </div>
          </button>
        `);
      }
    }
    if (!parts.length) parts.push(`<div class="neg-dd-empty">${esc(t.searchEmpty)}</div>`);

    searchDropdown.innerHTML = parts.join('');
    searchDropdown.classList.add('open');
  }

  function pickSearchResult(idx) {
    const entry = searchResults[idx];
    if (!entry) return;
    searchDropdown.classList.remove('open');
    if (entry.kind === 'local') {
      searchInput.value = displayTitle(entry.data.name, entry.data.addr);
      searchClear.hidden = false;
      onSelectProperty?.(entry.data.pid);
    } else if (entry.kind === 'saved') {
      searchInput.value = entry.data.name || entry.data.addr || '';
      searchClear.hidden = false;
      if (entry.data.pid) onSelectProperty?.(entry.data.pid);
      else if (entry.data.bbl) onSelectGeoResult?.({ bbl: entry.data.bbl, addr: entry.data.addr });
    } else {
      const f = entry.data;
      const p = f.properties || {};
      const coords = f.geometry?.coordinates || [];
      searchInput.value = p.name || p.label || '';
      searchClear.hidden = false;
      onSelectGeoResult?.({
        bbl: normalizeBbl(p.addendum?.pad?.bbl),
        bin: String(p.addendum?.pad?.bin || '').replace(/\D/g, ''),
        addr: p.name || p.label || '',
        lat: coords[1] ?? null,
        lon: coords[0] ?? null,
      });
    }
  }

  searchInput.addEventListener('focus', () => {
    if (!searchInput.value.trim()) renderEmptyFocusDropdown();
  });

  searchInput.addEventListener('input', () => {
    const q = searchInput.value.trim();
    searchClear.hidden = !q;
    if (!q) {
      clearTimeout(geoTimer);
      if (geoAbort) geoAbort.abort();
      renderEmptyFocusDropdown();
      return;
    }
    const localItems = searchLocal(currentStore, q, 8);
    renderDropdown(localItems, [], q);
    clearTimeout(geoTimer);
    if (q.length < 3) return;
    geoTimer = setTimeout(async () => {
      if (geoAbort) geoAbort.abort();
      geoAbort = new AbortController();
      try {
        const res = await fetch(`${GEOSEARCH_URL}?text=${encodeURIComponent(q)}&size=5`, { signal: geoAbort.signal });
        if (!res.ok) return;
        const json = await res.json();
        if (searchInput.value.trim() !== q) return;
        renderDropdown(localItems, json.features || [], q);
      } catch (err) {
        if (err.name !== 'AbortError') { /* noop */ }
      }
    }, 250);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (!searchDropdown.classList.contains('open')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeSearchIdx = Math.min(searchResults.length - 1, activeSearchIdx + 1);
      highlightDropdownItem();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeSearchIdx = Math.max(0, activeSearchIdx - 1);
      highlightDropdownItem();
    } else if (e.key === 'Enter') {
      if (activeSearchIdx >= 0) { e.preventDefault(); pickSearchResult(activeSearchIdx); }
      else if (searchResults.length > 0) { e.preventDefault(); pickSearchResult(0); }
    } else if (e.key === 'Escape') {
      searchDropdown.classList.remove('open');
      searchInput.blur();
    }
  });

  function highlightDropdownItem() {
    searchDropdown.querySelectorAll('.neg-dd-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.sidx) === activeSearchIdx);
    });
  }

  searchDropdown.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sidx]');
    if (!btn) return;
    pickSearchResult(Number(btn.dataset.sidx));
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.hidden = true;
    renderEmptyFocusDropdown();
    searchInput.focus();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.neg-search-wrap')) searchDropdown.classList.remove('open');
  });

  // --- Drawer lateral con 4 pestañas ---
  function renderDrawerTabs() {
    const t = I18N[getLang()] || I18N.es;
    const tabsEl = $('#neg-drawer-tabs');
    if (!tabsEl) return;
    const mode = sideDrawer.dataset.mode || 'ranking';
    tabsEl.innerHTML = [
      ['ranking', `🏆 ${t.ranking}`],
      ['stats', `📊 ${t.stats}`],
      ['favs', `★ ${t.favorites}`],
      ['compare', `⇄ ${t.compare}`],
    ].map(([id, lbl]) => `<button class="neg-dtab ${mode === id ? 'active' : ''}" data-dmode="${id}">${esc(lbl)}</button>`).join('');
    tabsEl.querySelectorAll('[data-dmode]').forEach((b) => {
      b.addEventListener('click', () => openDrawer(b.dataset.dmode));
    });
  }

  function openDrawer(mode) {
    const t = I18N[getLang()] || I18N.es;
    sideDrawer.dataset.mode = mode;
    sideDrawer.classList.add('open');
    sideDrawer.setAttribute('aria-hidden', 'false');
    sideDrawer.classList.toggle('wide', mode === 'compare');
    sideTitle.textContent = mode === 'ranking' ? t.ranking : mode === 'stats' ? t.stats : mode === 'favs' ? t.favorites : t.compare;
    renderDrawerTabs();
    if (mode === 'ranking') { rankingLimit = 100; renderRankingBody(); }
    else if (mode === 'stats') renderStatsBody();
    else if (mode === 'favs') renderFavsBody();
    else if (mode === 'compare') renderCompareBody();
  }

  function refreshDrawerIfOpen() {
    if (!sideDrawer.classList.contains('open')) return;
    const mode = sideDrawer.dataset.mode;
    if (mode === 'ranking') renderRankingBody();
    else if (mode === 'stats') renderStatsBody();
    else if (mode === 'favs') renderFavsBody();
    else if (mode === 'compare') renderCompareBody();
  }

  function matchesOppFilter(row) {
    if (oppFilter === 'all') return true;
    const obj = rowToObject(row);
    const flags = obj.flags || 0;
    if (oppFilter === 'label') return (flags & 2) !== 0;
    if (oppFilter === 'll97') return (flags & 4) !== 0;
    if (oppFilter === 'll87due') return !!getLl87DueInfo(obj.bbl, obj.gfa)?.urgent;
    if (oppFilter === 'hot') return computeLeadScore(obj).tier === 'HOT';
    return true;
  }

  function enrichCsvRow(r) {
    const obj = rowToObject(r);
    const lead = computeLeadScore(obj);
    const crm = getAllLeadMeta()[String(obj.pid || obj.bbl)] || {};
    return {
      leadScore: lead.score,
      leadTier: lead.tier,
      ll87Due: lead.ll87?.dueYear || '',
      violations: formatViolationTags(obj.flags || 0),
      crmStatus: crm.status || 'new',
      crmNote: crm.note || '',
    };
  }

  function renderRankingBody() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const base = filterRows(currentStore, filterState).filter(matchesOppFilter);
    const filtered = rankingMode === 'leads' ? base : base.filter((r) => r[7] != null);

    const scoredList = rankingMode === 'leads'
      ? filtered.map((r) => ({ r, lead: computeLeadScore(rowToObject(r)) }))
          .sort((a, b) => b.lead.score - a.lead.score || (b.r[11] || 0) - (a.r[11] || 0))
      : filtered.sort((a, b) => (rankingMode === 'best' ? b[7] - a[7] : a[7] - b[7]) || (b[11] || 0) - (a[11] || 0))
          .map((r) => ({ r, lead: null }));

    const slice = scoredList.slice(0, rankingLimit);
    const itemsHtml = slice.length
      ? slice.map(({ r, lead }, i) => {
          const obj = rowToObject(r);
          const gm = GRADE_META[obj.grade] || GRADE_META.N;
          const rightBadge = rankingMode === 'leads'
            ? `<span class="neg-rank-lead ${lead.tier.toLowerCase()}">${lead.tier === 'HOT' ? '🔥' : ''}${lead.score}</span>`
            : `<span class="neg-rank-score">${obj.score}</span>`;
          const sub = rankingMode === 'leads' && lead.reasons.length
            ? lead.reasons[0][lang] || lead.reasons[0].en
            : `${obj.borough || 'NYC'} · ${obj.type || '—'}`;
          return `
            <button class="neg-rank-item" data-pid="${esc(obj.pid)}">
              <span class="neg-rank-pos">${i + 1}</span>
              <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(obj.grade)}</span>
              <div class="neg-rank-main">
                <strong>${esc(displayTitle(obj.name, obj.addr))}</strong>
                <small>${esc(sub)}</small>
              </div>
              ${rightBadge}
            </button>
          `;
        }).join('')
      : `<p class="neg-muted">${esc(t.noScoredInFilter)}</p>`;

    const oppChips = [
      ['all', lang === 'es' ? 'Todos' : 'All'],
      ['hot', '🔥 Hot'],
      ['label', lang === 'es' ? '🚫 Etiqueta' : '🚫 Label'],
      ['ll97', '⚡ LL97'],
      ['ll87due', "⏳ LL87 '26/'27"],
    ];

    sideBody.innerHTML = `
      <div class="neg-seg tri">
        <button class="${rankingMode === 'leads' ? 'active' : ''}" data-rmode="leads">🔥 Leads</button>
        <button class="${rankingMode === 'best' ? 'active' : ''}" data-rmode="best">🏆 ${esc(t.best)}</button>
        <button class="${rankingMode === 'worst' ? 'active' : ''}" data-rmode="worst">⚠ ${esc(t.worst)}</button>
      </div>
      <div class="neg-opp-chips">
        ${oppChips.map(([k, lbl]) => `<button class="neg-yr-chip ${oppFilter === k ? 'active' : ''}" data-opp="${k}">${esc(lbl)}</button>`).join('')}
      </div>
      <div class="neg-row-between" style="margin-top:8px">
        <p class="neg-micro-note" style="margin:0">${fmtCount(scoredList.length)} ${rankingMode === 'leads' ? (lang === 'es' ? 'oportunidades' : 'leads') : esc(t.scoredCount.toLowerCase())}</p>
        <button class="neg-yr-chip" id="neg-export-csv-rank">⬇ ${esc(t.exportCsv)}</button>
      </div>
      <div class="neg-rank-list" style="margin-top:8px">${itemsHtml}</div>
      ${scoredList.length > rankingLimit ? `<button class="neg-btn neg-full" id="neg-rank-more">${esc(t.loadMore)} (${fmtCount(scoredList.length - rankingLimit)})</button>` : ''}
    `;
    sideBody.querySelectorAll('[data-rmode]').forEach((b) => {
      b.addEventListener('click', () => { rankingMode = b.dataset.rmode; rankingLimit = 100; renderRankingBody(); });
    });
    sideBody.querySelectorAll('[data-opp]').forEach((b) => {
      b.addEventListener('click', () => { oppFilter = b.dataset.opp; rankingLimit = 100; renderRankingBody(); });
    });
    sideBody.querySelectorAll('[data-pid]').forEach((b) => {
      b.addEventListener('click', () => onSelectProperty?.(b.dataset.pid));
    });
    sideBody.querySelector('#neg-rank-more')?.addEventListener('click', () => { rankingLimit += 100; renderRankingBody(); });
    sideBody.querySelector('#neg-export-csv-rank')?.addEventListener('click', () => {
      exportRowsToCsv(base, `nyc-leads-${filterState.borough || 'nyc'}-${oppFilter}.csv`, enrichCsvRow);
      showToast?.(t.csvExported(fmtCount(base.length)));
    });
  }

  function renderStatsBody() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const filtered = filterRows(currentStore, filterState);
    const stats = computeStats(filtered);
    const r = 64;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const arcs = ACTIVE_GRADES.map((g) => {
      const c = stats.counts[g] || 0;
      const dash = (stats.total ? c / stats.total : 0) * circ;
      const seg = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${GRADE_META[g].color}" stroke-width="22" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 90 90)"/>`;
      offset += dash;
      return seg;
    }).join('');
    const legendRows = ACTIVE_GRADES.map((g) => {
      const c = stats.counts[g] || 0;
      const pct = stats.total ? ((c / stats.total) * 100).toFixed(1) : '0.0';
      const gm = GRADE_META[g];
      return `
        <div class="neg-stat-row">
          <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${g}</span>
          <span class="neg-stat-label">${esc(lang === 'es' ? gm.range : (gm.rangeEn || gm.range))}</span>
          <span class="neg-stat-bar-wrap"><span class="neg-stat-bar" style="width:${pct}%;background:${gm.color}"></span></span>
          <strong>${fmtCount(c)}</strong>
          <small>${pct}%</small>
        </div>
      `;
    }).join('');
    sideBody.innerHTML = `
      <div class="neg-stats-kpis">
        <div class="neg-kpi"><span>${esc(t.buildingsCount)}</span><strong>${fmtCount(stats.total)}</strong></div>
        <div class="neg-kpi"><span>${esc(t.avgScore)}</span><strong>${stats.avgScore != null ? stats.avgScore : '—'}</strong></div>
      </div>
      <div class="neg-donut-wrap">
        <svg viewBox="0 0 180 180" width="180" height="180">
          <circle cx="90" cy="90" r="${r}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="22"/>
          ${arcs}
          <text x="90" y="86" text-anchor="middle" fill="currentColor" font-size="22" font-weight="800">${stats.avgScore != null ? stats.avgScore : '—'}</text>
          <text x="90" y="106" text-anchor="middle" fill="#94a3b8" font-size="10.5" font-weight="600">${esc(t.avgScore)}</text>
        </svg>
      </div>
      <h4 class="neg-subhead">${esc(t.gradeDist)}</h4>
      <div class="neg-stat-list">${legendRows}</div>
      <p class="neg-micro-note">${esc(t.activeFilterNote)}</p>
      <button class="neg-btn neg-full" id="neg-export-csv-stats" style="margin-top:10px">⬇ ${esc(t.exportCsv)} (${fmtCount(stats.total)})</button>
    `;
    sideBody.querySelector('#neg-export-csv-stats')?.addEventListener('click', () => {
      exportRowsToCsv(filtered, `nyc-leads-${filterState.borough || 'nyc'}.csv`, enrichCsvRow);
      showToast?.(t.csvExported(fmtCount(filtered.length)));
    });
  }

  function renderFavsBody() {
    const t = I18N[getLang()] || I18N.es;
    const favs = getFavorites();
    if (!favs.length) {
      sideBody.innerHTML = `<p class="neg-muted">${esc(t.noFavs)}</p>`;
      return;
    }
    sideBody.innerHTML = `<div class="neg-rank-list">
      ${favs.map((f) => {
        const gm = GRADE_META[f.grade] || GRADE_META.N;
        return `
          <div class="neg-rank-item">
            <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(f.grade)}</span>
            <button class="neg-rank-main neg-plain-btn" data-fpid="${esc(f.pid)}" data-fbbl="${esc(f.bbl)}">
              <strong>${esc(f.name)}</strong>
              <small>${esc(f.addr || f.bbl)}</small>
            </button>
            <button class="neg-icon-ghost" data-fdel="${esc(f.id)}" title="${getLang() === 'es' ? 'Quitar' : 'Remove'}">✕</button>
          </div>
        `;
      }).join('')}
    </div>`;
    sideBody.querySelectorAll('[data-fpid]').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.fpid) onSelectProperty?.(b.dataset.fpid);
        else if (b.dataset.fbbl) onSelectGeoResult?.({ bbl: b.dataset.fbbl });
      });
    });
    sideBody.querySelectorAll('[data-fdel]').forEach((b) => {
      b.addEventListener('click', () => toggleFavorite({ pid: b.dataset.fdel }));
    });
  }

  async function renderCompareBody() {
    const t = I18N[getLang()] || I18N.es;
    const ids = getCompare();
    if (!ids.length) {
      sideBody.innerHTML = `<p class="neg-muted">${esc(t.noCompare)}</p>`;
      return;
    }
    const items = ids.map((pid) => {
      const idx = currentStore.byPid.get(String(pid));
      return idx !== undefined ? rowToObject(currentStore.rows[idx]) : null;
    }).filter(Boolean);

    sideBody.innerHTML = `
      <div class="neg-cmp-grid" style="grid-template-columns:repeat(${items.length},minmax(170px,1fr))">
        ${items.map((it) => {
          const gm = GRADE_META[it.grade] || GRADE_META.N;
          return `
            <div class="neg-cmp-col" data-cpid="${esc(it.pid)}">
              <button class="neg-cmp-rm" data-crm="${esc(it.pid)}">✕</button>
              <div class="neg-cmp-img" data-cimg="${esc(it.pid)}"><div class="neg-skeleton"></div></div>
              <div class="neg-cmp-title">
                <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${esc(it.grade)}</span>
                <strong>${esc(displayTitle(it.name, it.addr))}</strong>
              </div>
              <div class="neg-cmp-kv"><span>Score</span><strong>${it.score ?? '—'}</strong></div>
              <div class="neg-cmp-kv"><span>Site EUI</span><strong data-ceui="${esc(it.pid)}">…</strong></div>
              <div class="neg-cmp-kv"><span>GHG (tCO₂e)</span><strong data-cghg="${esc(it.pid)}">…</strong></div>
              <div class="neg-cmp-kv"><span>LL97 '24</span><strong data-cl24="${esc(it.pid)}">…</strong></div>
              <div class="neg-cmp-kv"><span>LL97 '30</span><strong data-cl30="${esc(it.pid)}">…</strong></div>
              <div class="neg-cmp-kv"><span>DOF</span><strong data-cdof="${esc(it.pid)}">…</strong></div>
              <div class="neg-cmp-kv"><span>${esc(t.yearBuilt)}</span><strong>${it.yearBuilt || '—'}</strong></div>
            </div>
          `;
        }).join('')}
      </div>
      <button class="neg-btn neg-full" id="neg-cmp-clear" style="margin-top:10px">${esc(t.clearCompare)}</button>
    `;

    sideBody.querySelectorAll('[data-crm]').forEach((b) => {
      b.addEventListener('click', () => toggleCompare(b.dataset.crm));
    });
    sideBody.querySelector('#neg-cmp-clear')?.addEventListener('click', () => clearCompare());

    // Enriquecer cada columna en paralelo
    for (const it of items) {
      const bbl = primaryId(it.bbl, 'bbl');
      const bin = primaryId(it.bin, 'bin');
      Promise.all([
        fetchLl84Detail(it.pid),
        fetchDofValue(bbl),
        bin ? fetchFootprintByBin(bin) : Promise.resolve(null),
      ]).then(async ([ll84Rows, dof, fp]) => {
        const latest = ll84Rows?.[0];
        const ll97 = estimateLL97(latest);
        const set = (attr, val) => {
          const el = sideBody.querySelector(`[${attr}="${CSS.escape(it.pid)}"]`);
          if (el) el.textContent = val;
        };
        set('data-ceui', latest?.site_eui_kbtu_ft ? `${Number(latest.site_eui_kbtu_ft).toFixed(1)}` : '—');
        set('data-cghg', latest?.total_location_based_ghg ? `${Math.round(Number(latest.total_location_based_ghg)).toLocaleString('en-US')}` : '—');
        set('data-cl24', ll97 ? (ll97.penalty2024 > 0 ? fmtUsd(ll97.penalty2024) : t.ll97Compliant) : '—');
        set('data-cl30', ll97 ? (ll97.penalty2030 > 0 ? fmtUsd(ll97.penalty2030) : t.ll97Compliant) : '—');
        set('data-cdof', dof?.curmkttot ? fmtUsd(dof.curmkttot) : '—');

        const url = await renderAerialDataUrl(it.lat, it.lon, { footprint: fp, grade: it.grade, width: 320, height: 180, zoom: 17 });
        const imgBox = sideBody.querySelector(`[data-cimg="${CSS.escape(it.pid)}"]`);
        if (imgBox && url) imgBox.innerHTML = `<img src="${url}" alt="${esc(it.addr)}">`;
      });
    }
  }

  function closeSide() {
    if (document.activeElement && sideDrawer.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    sideDrawer.classList.remove('open');
    sideDrawer.classList.remove('wide');
    sideDrawer.setAttribute('aria-hidden', 'true');
  }

  // --- Lightbox de fotos ---
  function renderLightbox() {
    if (!lightboxEl || !lbSlides.length) return;
    const s = lbSlides[lbIdx];
    const body = s.kind === 'streetview'
      ? `<iframe class="neg-lb-iframe" src="${s.src}" allowfullscreen></iframe>`
      : `<img class="neg-lb-img" src="${s.src}" alt="${esc(s.caption)}">`;
    lightboxEl.innerHTML = `
      <button class="neg-lb-close" id="neg-lb-close" aria-label="${esc((I18N[getLang()] || I18N.es).close)}">✕</button>
      ${lbSlides.length > 1 ? `<button class="neg-lb-nav prev" id="neg-lb-prev">‹</button><button class="neg-lb-nav next" id="neg-lb-next">›</button>` : ''}
      <div class="neg-lb-stage">${body}</div>
      <div class="neg-lb-cap">
        <strong>${esc(s.caption)}</strong>
        <small>${lbIdx + 1}/${lbSlides.length} · ${esc(s.credit || '')}</small>
      </div>
    `;
    lightboxEl.querySelector('#neg-lb-close')?.addEventListener('click', closeLightbox);
    lightboxEl.querySelector('#neg-lb-prev')?.addEventListener('click', () => stepLightbox(-1));
    lightboxEl.querySelector('#neg-lb-next')?.addEventListener('click', () => stepLightbox(1));
  }

  function openLightbox(slides, startIdx = 0) {
    lbSlides = slides || [];
    lbIdx = startIdx;
    if (!lbSlides.length) return;
    lightboxEl.classList.add('open');
    renderLightbox();
  }

  function stepLightbox(dir) {
    if (lbSlides.length < 2) return;
    lbIdx = (lbIdx + dir + lbSlides.length) % lbSlides.length;
    renderLightbox();
  }

  function closeLightbox() {
    lightboxEl?.classList.remove('open');
    if (lightboxEl) lightboxEl.innerHTML = '';
  }

  lightboxEl?.addEventListener('click', (e) => {
    if (e.target === lightboxEl) closeLightbox();
  });

  // --- Modal de ayuda ---
  function renderHelpModal() {
    const lang = getLang();
    const t = I18N[lang] || I18N.es;
    const rows = GRADE_ORDER.map((g) => {
      const gm = GRADE_META[g];
      return `
        <div class="neg-help-grade">
          <span class="neg-mini-badge" style="background:${gm.color};color:${gm.text}">${g}</span>
          <div><strong>${esc(lang === 'es' ? gm.range : (gm.rangeEn || gm.range))}</strong><p>${esc(lang === 'es' ? gm.es : gm.en)}</p></div>
        </div>
      `;
    }).join('');
    helpModal.querySelector('.neg-modal-card').innerHTML = `
      <div class="neg-modal-head">
        <h2>${esc(t.helpTitle)}</h2>
        <button class="neg-detail-close" id="neg-help-close" aria-label="${esc(t.close)}">✕</button>
      </div>
      <div class="neg-modal-body">
        ${t.helpBody}
        <div class="neg-help-grades">${rows}</div>
        <h3>${esc(t.helpLimitsTitle)}</h3>
        ${t.helpLimits}
        <h3>${esc(t.shortcutsTitle)}</h3>
        ${t.shortcutsBody}
        <div class="neg-links-grid" style="margin-top:14px">
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.ll33}" target="_blank" rel="noopener">DOB LL33 ↗</a>
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.ll97}" target="_blank" rel="noopener">DOB LL97 ↗</a>
          <a class="neg-link-pill" href="${OFFICIAL_LINKS.dobNow}" target="_blank" rel="noopener">DOB NOW ↗</a>
        </div>
      </div>
    `;
    helpModal.querySelector('#neg-help-close')?.addEventListener('click', () => helpModal.classList.remove('open'));
  }

  // --- Atajos de teclado globales ---
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (e.key === 'Escape') {
      if (lightboxEl?.classList.contains('open')) { closeLightbox(); return; }
      if (helpModal.classList.contains('open')) { helpModal.classList.remove('open'); return; }
      const p = getProfileCtrl?.();
      if (p?.isOpen()) { p.close(); return; }
      if (sideDrawer.classList.contains('open')) { closeSide(); return; }
      return;
    }

    if (lightboxEl?.classList.contains('open')) {
      if (e.key === 'ArrowRight') stepLightbox(1);
      else if (e.key === 'ArrowLeft') stepLightbox(-1);
      return;
    }

    if (typing) return;

    if (e.key === '/') {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === '?') {
      helpModal.classList.add('open');
    } else if (e.key === 'ArrowRight') {
      getProfileCtrl?.()?.stepTab(1);
    } else if (e.key === 'ArrowLeft') {
      getProfileCtrl?.()?.stepTab(-1);
    } else if (e.key === 'f' || e.key === 'F') {
      getProfileCtrl?.()?.toggleFavoriteCurrent();
    } else if (e.key === 'c' || e.key === 'C') {
      getProfileCtrl?.()?.toggleCompareCurrent();
    }
  });

  // --- Botones superiores ---
  $('#neg-btn-ranking').addEventListener('click', () => {
    if (sideDrawer.classList.contains('open') && sideDrawer.dataset.mode === 'ranking') closeSide();
    else openDrawer('ranking');
  });
  $('#neg-btn-stats').addEventListener('click', () => {
    if (sideDrawer.classList.contains('open') && sideDrawer.dataset.mode === 'stats') closeSide();
    else openDrawer('stats');
  });
  $('#neg-side-close').addEventListener('click', closeSide);
  $('#neg-btn-refresh').addEventListener('click', () => onRefresh?.());
  $('#neg-btn-help').addEventListener('click', () => helpModal.classList.add('open'));
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) helpModal.classList.remove('open'); });
  $('#neg-btn-lang').addEventListener('click', () => {
    setLang(getLang() === 'es' ? 'en' : 'es');
    applyTexts();
  });
  $('#neg-btn-theme').addEventListener('click', () => {
    const next = onToggleTheme?.();
    $('#neg-btn-theme').textContent = next === 'light' ? '🌙' : '☀';
  });

  applyTexts();

  return {
    showToast,
    openLightbox,
    refreshDrawerIfOpen,
    setStore(newStore) {
      currentStore = newStore;
      renderSourceBadge();
      renderGradeChips();
      renderTypeOptions();
      refreshDrawerIfOpen();
    },
    setZoomHint(active3d) {
      lastActive3d = !!active3d;
      const t = I18N[getLang()] || I18N.es;
      const el = $('#neg-zoom-hint');
      el.textContent = lastActive3d ? t.buildings3dActive : t.zoomHint;
      el.classList.toggle('active', lastActive3d);
    },
    setView3DState(is3d) {
      const b = $('#neg-btn-3d');
      if (b) {
        b.classList.toggle('active', !!is3d);
        b.setAttribute('aria-pressed', String(!!is3d));
      }
    },
    setProgress(pct, text) {
      const bar = $('#neg-progress');
      const fill = $('#neg-progress-fill');
      const lbl = $('#neg-progress-text');
      if (pct == null) { bar.classList.remove('show'); return; }
      bar.classList.add('show');
      fill.style.width = `${Math.max(4, Math.min(100, pct))}%`;
      if (text) lbl.textContent = text;
    },
    closeSide,
    refreshTexts: applyTexts,
  };
}
