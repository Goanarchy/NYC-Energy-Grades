// Punto de entrada de NYC Energy Grades (v2).

import { I18N } from './config.js';
import {
  fetchSourceMeta,
  isSnapshotStale,
  loadInitialStore,
  normalizeBbl,
  primaryId,
  refreshLiveStore,
  rowToObject,
} from './data.js';
import { createMap } from './map.js';
import { createProfilePanel } from './profile.js';
import { createUI } from './ui.js';
import { subscribe as subscribeFavs } from './favorites.js';

let lang = 'en';
let store = null;
let mapCtrl = null;
let profileCtrl = null;
let uiCtrl = null;
let refreshing = false;

const haptic = (ms = 10) => {
  try { navigator.vibrate?.(ms); } catch { /* noop */ }
};

const getLang = () => lang;
const setLang = (next) => {
  lang = next === 'es' ? 'es' : 'en';
  try { localStorage.setItem('neg-lang', lang); } catch { /* noop */ }
  haptic(8);
  // Actualizar instantáneamente el perfil abierto y el idioma del documento
  profileCtrl?.refreshLanguage();
};

try {
  const saved = localStorage.getItem('neg-lang');
  if (saved === 'en' || saved === 'es') lang = saved;
  else if (/^es/i.test(navigator.language || '')) lang = 'es';
} catch { /* noop */ }

function openPropertyByPid(pid, { fly = true } = {}) {
  const idx = store.byPid.get(String(pid));
  if (idx === undefined) return false;
  const info = rowToObject(store.rows[idx]);
  if (info.lat != null && info.lon != null) {
    if (fly) mapCtrl.flyTo(info.lon, info.lat, { zoom: 16.4, pitch: 48 });
    mapCtrl.setSelected(info.lon, info.lat, info.grade, primaryId(info.bin, 'bin'));
  }
  profileCtrl.showProperty(info);
  uiCtrl?.closeSide();
  history.replaceState(null, '', `#p=${encodeURIComponent(info.pid)}`);
  return true;
}

function openByBblOrGeo({ bbl, bin, addr = '', lat = null, lon = null, heightFt = null, yearBuilt = '' }) {
  const normBbl = normalizeBbl(bbl);
  let idx;
  if (bin && store.byBin.has(bin)) idx = store.byBin.get(bin);
  if (idx === undefined && normBbl && store.byBbl.has(normBbl)) idx = store.byBbl.get(normBbl);

  if (idx !== undefined) {
    const info = rowToObject(store.rows[idx]);
    openPropertyByPid(info.pid, { fly: true });
    return;
  }

  if (lat != null && lon != null) {
    mapCtrl.flyTo(lon, lat, { zoom: 16.8, pitch: 50 });
    mapCtrl.setSelected(lon, lat, 'N', bin);
  }
  profileCtrl.showUncovered({ bbl: normBbl, bin, addr, lat, lon, heightFt, yearBuilt });
  uiCtrl?.closeSide();
  if (normBbl) history.replaceState(null, '', `#bbl=${normBbl}`);
}

function handleDeepLink() {
  const h = location.hash.replace(/^#/, '');
  if (!h) return;
  const params = new URLSearchParams(h);
  const pid = params.get('p');
  const bbl = params.get('bbl');
  if (pid) openPropertyByPid(pid, { fly: true });
  else if (bbl) openByBblOrGeo({ bbl });
}

async function runLiveRefresh({ silent = false } = {}) {
  if (refreshing) return;
  refreshing = true;
  const t = I18N[lang] || I18N.es;
  const btn = document.getElementById('neg-btn-refresh');
  btn?.classList.add('spinning');
  if (!silent) uiCtrl?.setProgress(8, t.refreshing);

  try {
    const newStore = await refreshLiveStore({
      onProgress: ({ stage, loaded, done, total }) => {
        if (silent) return;
        if (stage === 'll84') {
          uiCtrl?.setProgress(Math.min(55, 8 + (loaded / 160000) * 47), `${t.refreshing} (${loaded.toLocaleString('en-US')})`);
        } else if (stage === 'violations') {
          uiCtrl?.setProgress(Math.min(76, 56 + (loaded / 120000) * 20), `DOB Safety (${loaded.toLocaleString('en-US')})`);
        } else if (stage === 'dob2022') {
          uiCtrl?.setProgress(80, `DOB 2022 (${loaded.toLocaleString('en-US')})`);
        } else if (stage === 'pluto') {
          uiCtrl?.setProgress(82 + (done / Math.max(1, total)) * 16, `PLUTO ${done}/${total}`);
        }
      },
    });
    store = newStore;
    mapCtrl.setStore(store);
    uiCtrl.setStore(store);
    if (!silent) {
      uiCtrl.setProgress(100, t.refreshDone);
      uiCtrl.showToast(t.refreshDone);
      setTimeout(() => uiCtrl.setProgress(null), 900);
    }
  } catch (err) {
    console.warn('[refresh]', err);
    if (!silent) {
      uiCtrl.setProgress(null);
      uiCtrl.showToast(t.refreshErr, 3600);
    }
  } finally {
    refreshing = false;
    btn?.classList.remove('spinning');
  }
}

async function checkAutoFreshness() {
  try {
    const liveMeta = await fetchSourceMeta('ll84');
    if (isSnapshotStale(store.meta, liveMeta.rowsUpdatedAt)) {
      runLiveRefresh({ silent: false });
    }
  } catch { /* mantener copia local */ }
}

async function boot() {
  const loader = document.getElementById('neg-loader');
  const loaderText = document.getElementById('neg-loader-text');
  const loaderSub = document.getElementById('neg-loader-sub');
  const t = I18N[lang] || I18N.es;
  if (loaderText) loaderText.textContent = t.loadingTitle;
  if (loaderSub) loaderSub.textContent = t.loadingSub;

  try {
    store = await loadInitialStore();
  } catch (err) {
    if (loaderText) loaderText.textContent = 'Error cargando data/buildings.json';
    if (loaderSub) loaderSub.textContent = `${err.message}. Ejecuta: node tools/build-data.mjs`;
    return;
  }

  profileCtrl = createProfilePanel({
    panelEl: document.getElementById('neg-detail-panel'),
    onClose: () => {
      mapCtrl?.clearSelected();
      if (location.hash) history.replaceState(null, '', location.pathname);
    },
    getLang,
    showToast: (m, opts) => uiCtrl?.showToast(m, opts),
    getStore: () => store,
    onOpenLightbox: (slides, idx) => uiCtrl?.openLightbox(slides, idx),
    onToggleOrbit: (active) => mapCtrl?.setOrbit(active),
    onCompareChange: () => uiCtrl?.refreshDrawerIfOpen(),
    onFocusCoords: (lon, lat, grade, bin) => {
      mapCtrl?.flyTo(lon, lat, { zoom: 16.6, pitch: 48 });
      mapCtrl?.setSelected(lon, lat, grade, bin);
    },
    onOpenBuilding: ({ pid, bbl }) => {
      if (pid) openPropertyByPid(pid, { fly: true });
      else if (bbl) openByBblOrGeo({ bbl });
    },
  });

  mapCtrl = createMap({
    container: 'neg-map',
    store,
    onSelectProperty: (pid) => openPropertyByPid(pid, { fly: false }),
    onSelectFootprint: (props, lngLat) => {
      openByBblOrGeo({
        bbl: props.bbl,
        bin: props.bin,
        lat: lngLat?.lat ?? null,
        lon: lngLat?.lng ?? null,
        heightFt: props.hf,
        yearBuilt: props.yr,
      });
    },
    onZoomModeChange: (active) => uiCtrl?.setZoomHint(active),
    onFootprintsLoading: (loading) => {
      document.getElementById('neg-zoom-hint')?.classList.toggle('loading', loading);
    },
    onView3DChange: (is3d) => uiCtrl?.setView3DState(is3d),
  });

  uiCtrl = createUI({
    store,
    getLang,
    setLang,
    onFilterChange: (fs) => mapCtrl.applyFilter(fs),
    onSelectProperty: (pid) => { haptic(10); openPropertyByPid(pid, { fly: true }); },
    onSelectGeoResult: (geo) => { haptic(10); openByBblOrGeo(geo); },
    onFlyBorough: (center, zoom) => { haptic(8); mapCtrl.flyToBorough(center, zoom); },
    onRefresh: () => { haptic(12); runLiveRefresh({ silent: false }); },
    onSetMapMode: (mode) => { haptic(8); mapCtrl.setMode(mode); },
    onToggle3D: () => {
      haptic(10);
      const next = !mapCtrl.isView3D();
      mapCtrl.setView3D(next);
      return next;
    },
    onToggleTheme: () => {
      haptic(8);
      const next = mapCtrl.getTheme() === 'dark' ? 'light' : 'dark';
      mapCtrl.setTheme(next);
      document.body.classList.toggle('theme-light', next === 'light');
      document.getElementById('neg-theme-color')?.setAttribute('content', next === 'light' ? '#e2e8f0' : '#0b1220');
      return next;
    },
    getProfileCtrl: () => profileCtrl,
  });

  subscribeFavs(() => {
    profileCtrl?.syncActionButtons();
    uiCtrl?.refreshDrawerIfOpen();
  });

  loader?.classList.add('done');
  setTimeout(() => loader?.remove(), 450);

  mapCtrl.map.once('load', () => handleDeepLink());
  window.addEventListener('hashchange', handleDeepLink);

  setTimeout(checkAutoFreshness, 2400);
}

boot();
