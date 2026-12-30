// Lógica pura de datos (compartida entre el navegador y tools/build-data.mjs).
// No toca el DOM ni APIs exclusivas del navegador al importarse.

import {
  ACTIVE_GRADES,
  DATASETS,
  ENERGY_VIOLATION_TYPES,
  FLAGS,
  LL84_SELECT,
  REFRESH_MAX_AGE_MS,
} from './config.js';

export const FIELDS = [
  'pid', 'name', 'addr', 'bbl', 'bin',
  'lat', 'lon', 'score', 'grade', 'labelYear',
  'type', 'gfa', 'yearBuilt', 'borough', 'zip',
  'eui', 'hist', 'dobGrade', 'flags',
];

export const IDX = Object.fromEntries(FIELDS.map((f, i) => [f, i]));

export function cleanText(v) {
  if (v == null) return '';
  return String(v)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSearch(s) {
  return cleanText(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function normalizeBbl(raw) {
  if (raw == null) return '';
  const s = String(raw).trim();
  if (!s) return '';
  const numPart = s.split('.')[0].replace(/\D/g, '');
  if (numPart.length === 10 && /^[1-5]/.test(numPart)) return numPart;
  return '';
}

export function splitIds(raw, type = 'bbl') {
  if (!raw) return [];
  const parts = String(raw).split(/[;,|/\s]+/);
  const out = [];
  const seen = new Set();
  for (const p of parts) {
    const clean = type === 'bbl' ? normalizeBbl(p) : p.replace(/\D/g, '');
    if (!clean) continue;
    if (type === 'bin' && clean.length !== 7) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function primaryId(raw, type = 'bbl') {
  return splitIds(raw, type)[0] || '';
}

export function parseBblParts(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return null;
  return {
    bbl: norm,
    boro: norm[0],
    block: String(parseInt(norm.slice(1, 6), 10)),
    lot: String(parseInt(norm.slice(6, 10), 10)),
    blockPadded: norm.slice(1, 6),
    lotPadded: norm.slice(6, 10),
  };
}

export function parseScore(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s || /not available|n\/a/i.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 1 || n > 100) return null;
  return Math.round(n);
}

export function scoreToGrade(score) {
  if (score == null || !Number.isFinite(score)) return 'N';
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  if (score >= 1) return 'D';
  return 'N';
}

export function normalizeBorough(raw, bbl) {
  const s = cleanText(raw).toUpperCase();
  if (s === 'MANHATTAN' || s === 'MN' || s === 'NEW YORK') return 'MANHATTAN';
  if (s === 'BROOKLYN' || s === 'BK' || s === 'KINGS') return 'BROOKLYN';
  if (s === 'QUEENS' || s === 'QN') return 'QUEENS';
  if (s === 'BRONX' || s === 'BX' || s === 'THE BRONX') return 'BRONX';
  if (s === 'STATEN ISLAND' || s === 'SI' || s === 'RICHMOND') return 'STATEN ISLAND';
  const b = primaryId(bbl, 'bbl');
  if (b) {
    const map = { '1': 'MANHATTAN', '2': 'BRONX', '3': 'BROOKLYN', '4': 'QUEENS', '5': 'STATEN ISLAND' };
    return map[b[0]] || '';
  }
  return '';
}

function roundCoord(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n === 0) return null;
  return Math.round(n * 1e6) / 1e6;
}

function roundNum(val, decimals = 1) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

export function displayTitle(name, addr) {
  const n = cleanText(name);
  const a = cleanText(addr);
  if (!n || /^[\d\s\-./#]+$/.test(n) || /^(parent|child|unknown|n\/a)$/i.test(n)) {
    return a || n || 'Edificio sin nombre';
  }
  return n;
}

/**
 * Construye el snapshot compacto a partir de filas crudas de LL84 (`5zyy-y8am`),
 * un mapa opcional `plutoCoords` (bbl -> [lat, lon]) y `dobMap` (bbl -> 'A'|'B'|'C'|'D'|'F'|'N').
 */
export function buildFromRows(rawRows, {
  plutoCoords = null,
  dobMap = null,
  violations = null,
  generated = new Date().toISOString(),
} = {}) {
  const byPid = new Map();
  let latestReportYear = 0;

  for (const r of rawRows) {
    const pid = cleanText(r.property_id);
    if (!pid) continue;
    const yr = parseInt(r.report_year, 10);
    if (!Number.isFinite(yr)) continue;
    if (yr > latestReportYear) latestReportYear = yr;

    const score = parseScore(r.energy_star_score);
    let entry = byPid.get(pid);
    if (!entry) {
      entry = { latestYear: yr, latest: r, hist: {} };
      byPid.set(pid, entry);
    } else if (yr >= entry.latestYear) {
      entry.latestYear = yr;
      entry.latest = r;
    }
    entry.hist[yr] = score;
  }

  // Índice de BBLs presentes en el último año LL84 y año máximo por BBL
  // (permite eliminar duplicados obsoletos cuando un edificio cambió de property_id en un ciclo posterior)
  const latestLl84Bbls = new Set();
  const maxYearByBbl = new Map();
  for (const entry of byPid.values()) {
    const bbls = splitIds(entry.latest.nyc_borough_block_and_lot, 'bbl');
    for (const b of bbls) {
      if (entry.latestYear === latestReportYear) latestLl84Bbls.add(b);
      const prevY = maxYearByBbl.get(b) || 0;
      if (entry.latestYear > prevY) maxYearByBbl.set(b, entry.latestYear);
    }
  }

  let dedupedStaleCount = 0;
  for (const [pid, entry] of [...byPid.entries()]) {
    if (entry.latestYear >= latestReportYear) continue;
    const bbls = splitIds(entry.latest.nyc_borough_block_and_lot, 'bbl');
    if (bbls.length > 0 && bbls.every((b) => (maxYearByBbl.get(b) || 0) > entry.latestYear)) {
      byPid.delete(pid);
      dedupedStaleCount += 1;
    }
  }

  const activeFlagsByBbl = new Map();
  const benchFByBbl = new Map();
  const fCutoff = `${latestReportYear + 1}-05-02`;

  if (Array.isArray(violations)) {
    for (const v of violations) {
      const bbl = normalizeBbl(v.bbl);
      if (!bbl) continue;
      const vt = cleanText(v.violation_type).toUpperCase();
      const status = cleanText(v.violation_status).toUpperCase();
      const issueDate = cleanText(v.violation_issue_date).slice(0, 10);

      if (status === 'ACTIVE') {
        let f = activeFlagsByBbl.get(bbl) || 0;
        if (vt.startsWith('FTP-EN-EGRDE')) f |= FLAGS.LABEL_VIOL;
        if (vt.includes('LL97')) f |= FLAGS.LL97_VIOL;
        if (vt === 'FTF-EN-EARCX') f |= FLAGS.LL87_VIOL;
        if (f) activeFlagsByBbl.set(bbl, f);
      }

      if (vt === 'FTF-EN-BENCH' && issueDate >= fCutoff && !latestLl84Bbls.has(bbl)) {
        const prev = benchFByBbl.get(bbl);
        if (!prev || issueDate > prev.issueDate) {
          benchFByBbl.set(bbl, { ...v, bbl, issueDate });
        }
      }
    }
  }

  const rows = [];
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0, N: 0, total: 0 };
  const flagStats = { fDerived: 0, labelViol: 0, ll97Viol: 0, ll87Viol: 0 };

  for (const [pid, entry] of byPid) {
    const r = entry.latest;
    const bbls = splitIds(r.nyc_borough_block_and_lot, 'bbl');
    const bins = splitIds(r.nyc_building_identification, 'bin');
    const bblStr = bbls.join(';');
    const binStr = bins.join(';');
    const firstBbl = bbls[0] || '';

    let lat = roundCoord(r.latitude);
    let lon = roundCoord(r.longitude);
    if (lat != null && (lat < 40.45 || lat > 40.95)) lat = null;
    if (lon != null && (lon < -74.30 || lon > -73.65)) lon = null;

    if ((lat == null || lon == null) && plutoCoords && firstBbl) {
      const c = plutoCoords.get(firstBbl);
      if (c) {
        lat = roundCoord(c[0]);
        lon = roundCoord(c[1]);
      }
    }

    const score = parseScore(r.energy_star_score);
    const grade = scoreToGrade(score);
    const labelYear = entry.latestYear + 1;
    const name = cleanText(r.property_name);
    const addr = cleanText(r.address_1).split(';')[0].trim();
    const type = cleanText(r.primary_property_type);
    const gfa = roundNum(r.property_gfa_calculated, 0);
    const yb = parseInt(r.year_built, 10);
    const yearBuilt = Number.isFinite(yb) && yb >= 1650 && yb <= 2030 ? yb : null;
    const borough = normalizeBorough(r.borough, firstBbl);
    const zip = cleanText(r.postal_code).slice(0, 5);
    const eui = roundNum(r.site_eui_kbtu_ft, 1);

    let dobGrade = null;
    let flags = 0;
    for (const b of bbls) {
      if (!dobGrade && dobMap) {
        const g = dobMap.get(b);
        if (g) dobGrade = g;
      }
      if (activeFlagsByBbl.has(b)) flags |= activeFlagsByBbl.get(b);
    }

    if (flags & FLAGS.LABEL_VIOL) flagStats.labelViol += 1;
    if (flags & FLAGS.LL97_VIOL) flagStats.ll97Viol += 1;
    if (flags & FLAGS.LL87_VIOL) flagStats.ll87Viol += 1;

    const histObj = Object.keys(entry.hist).length ? entry.hist : null;

    counts[grade] = (counts[grade] || 0) + 1;
    counts.total += 1;

    rows.push([
      pid, name, addr, bblStr, binStr,
      lat, lon, score, grade, labelYear,
      type, gfa, yearBuilt, borough, zip,
      eui, histObj, dobGrade, flags,
    ]);
  }

  // Añadir filas F derivadas de infracciones FTF-EN-BENCH sin envío LL84 en el último ciclo
  for (const [bbl, v] of benchFByBbl) {
    const bin = splitIds(v.bin, 'bin')[0] || '';
    let lat = roundCoord(v.latitude);
    let lon = roundCoord(v.longitude);
    if (lat != null && (lat < 40.45 || lat > 40.95)) lat = null;
    if (lon != null && (lon < -74.30 || lon > -73.65)) lon = null;
    if ((lat == null || lon == null) && plutoCoords) {
      const c = plutoCoords.get(bbl);
      if (c) {
        lat = roundCoord(c[0]);
        lon = roundCoord(c[1]);
      }
    }

    const addr = cleanText(`${v.house_number || ''} ${v.street || ''}`);
    const borough = normalizeBorough(v.borough, bbl);
    const zip = cleanText(v.zip).slice(0, 5);
    const dobGrade = dobMap ? (dobMap.get(bbl) || null) : null;
    const flags = FLAGS.BENCH_F | (activeFlagsByBbl.get(bbl) || 0);
    if (flags & FLAGS.LABEL_VIOL) flagStats.labelViol += 1;
    if (flags & FLAGS.LL97_VIOL) flagStats.ll97Viol += 1;
    if (flags & FLAGS.LL87_VIOL) flagStats.ll87Viol += 1;
    flagStats.fDerived += 1;

    counts.F += 1;
    counts.total += 1;

    rows.push([
      `F-${bbl}`, '', addr, bbl, bin,
      lat, lon, null, 'F', latestReportYear + 1,
      '', null, null, borough, zip,
      null, null, dobGrade, flags,
    ]);
  }

  return {
    snapshot: { v: 2, generated, fields: FIELDS, rows },
    meta: { generated, latestReportYear, counts, flagStats, dedupedStaleCount },
  };
}

export async function fetchWithRetry(url, { retries = 3, timeoutMs = 45000, headers = {} } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        headers,
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status} en ${url}`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} en ${url}`);
      }
      return await res.json();
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastErr = err;
      if (i < retries) {
        const wait = 900 * 2 ** i + Math.floor(Math.random() * 400);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
  throw lastErr;
}

export async function fetchSourceMeta(datasetKey = 'll84') {
  const ds = DATASETS[datasetKey];
  const json = await fetchWithRetry(ds.metaUrl, { retries: 2, timeoutMs: 20000 });
  return {
    id: ds.id,
    name: json.name || ds.name,
    rowsUpdatedAt: json.rowsUpdatedAt ? json.rowsUpdatedAt * 1000 : null,
  };
}

export async function fetchLl84All({ onProgress = null, pageSize = 50000 } = {}) {
  const all = [];
  let offset = 0;
  let page = 0;
  while (true) {
    const url = `${DATASETS.ll84.url}?$select=${encodeURIComponent(LL84_SELECT)}&$order=${encodeURIComponent('property_id,report_year')}&$limit=${pageSize}&$offset=${offset}`;
    const chunk = await fetchWithRetry(url, { retries: 3, timeoutMs: 60000 });
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    for (let i = 0; i < chunk.length; i++) all.push(chunk[i]);
    page += 1;
    if (onProgress) onProgress({ stage: 'll84', loaded: all.length, page });
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

export async function fetchDob2022Map({ onProgress = null } = {}) {
  const map = new Map();
  let offset = 0;
  const pageSize = 50000;
  while (true) {
    const url = `${DATASETS.ll33_2022.url}?$select=bbl,letterscore,energy_star_score&$limit=${pageSize}&$offset=${offset}`;
    const chunk = await fetchWithRetry(url, { retries: 3, timeoutMs: 45000 });
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    for (const r of chunk) {
      const bbl = normalizeBbl(r.bbl);
      const letter = cleanText(r.letterscore).toUpperCase();
      if (bbl && /^[ABCDFN]$/.test(letter)) {
        map.set(bbl, letter);
      }
    }
    if (onProgress) onProgress({ stage: 'dob2022', loaded: map.size });
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return map;
}

export async function fetchEnergyViolations({ onProgress = null, pageSize = 50000 } = {}) {
  const select = 'bbl,bin,violation_type,violation_status,violation_issue_date,latitude,longitude,house_number,street,borough,zip';
  const inList = ENERGY_VIOLATION_TYPES.map((t) => `'${t}'`).join(',');
  const where = `violation_type in (${inList})`;
  const all = [];
  let offset = 0;
  let page = 0;
  while (true) {
    const url = `${DATASETS.dobSafetyViol.url}?$select=${encodeURIComponent(select)}&$where=${encodeURIComponent(where)}&$order=violation_issue_date%20DESC&$limit=${pageSize}&$offset=${offset}`;
    const chunk = await fetchWithRetry(url, { retries: 3, timeoutMs: 60000 });
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    for (let i = 0; i < chunk.length; i++) all.push(chunk[i]);
    page += 1;
    if (onProgress) onProgress({ stage: 'violations', loaded: all.length, page });
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

export async function fetchPlutoCoordsForBbls(bbls, { batchSize = 250, concurrency = 3, onProgress = null } = {}) {
  const unique = [...new Set(bbls.filter(Boolean))];
  const map = new Map();
  if (!unique.length) return map;

  const batches = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    batches.push(unique.slice(i, i + batchSize));
  }

  let done = 0;
  let idx = 0;
  async function worker() {
    while (idx < batches.length) {
      const my = batches[idx++];
      const inList = my.map((b) => `'${b}'`).join(',');
      const url = `${DATASETS.pluto.url}?$select=bbl,latitude,longitude&$where=${encodeURIComponent(`bbl in (${inList})`)}&$limit=${my.length}`;
      try {
        const rows = await fetchWithRetry(url, { retries: 2, timeoutMs: 30000 });
        for (const r of rows) {
          const bbl = normalizeBbl(r.bbl);
          const lat = roundCoord(r.latitude);
          const lon = roundCoord(r.longitude);
          if (bbl && lat != null && lon != null) {
            map.set(bbl, [lat, lon]);
          }
        }
      } catch {
        // Si falla un lote, continuamos con los demás
      }
      done += 1;
      if (onProgress) onProgress({ stage: 'pluto', done, total: batches.length, found: map.size });
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
  return map;
}

// --- Funciones solo de navegador: IndexedDB y estado en memoria ---

const IDB_NAME = 'nyc-energy-grades-cache';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'latest';

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readIdb() {
  try {
    const db = await openIdb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeIdb(value) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Sin persistencia si IndexedDB está bloqueado
  }
}

export function rowToObject(row) {
  return {
    pid: row[0],
    name: row[1],
    addr: row[2],
    bbl: row[3],
    bin: row[4],
    lat: row[5],
    lon: row[6],
    score: row[7],
    grade: row[8],
    labelYear: row[9],
    type: row[10],
    gfa: row[11],
    yearBuilt: row[12],
    borough: row[13],
    zip: row[14],
    eui: row[15] ?? null,
    hist: row[16] ?? null,
    dobGrade: row[17] ?? null,
    flags: row[18] ?? 0,
  };
}

export function buildStore(snapshot, meta, isLive = false) {
  const dictTypes = Array.isArray(snapshot.types) ? snapshot.types : null;
  const dictBoros = Array.isArray(snapshot.boroughs) ? snapshot.boroughs : null;
  const defaultYr = snapshot.defaultLabelYear || null;

  const rows = snapshot.rows.map((raw) => {
    const r = raw.length >= 19 ? raw.slice() : [...raw, ...new Array(19 - raw.length).fill(null)];
    if (defaultYr && r[9] == null) r[9] = defaultYr;
    if (dictTypes && typeof r[10] === 'number') r[10] = dictTypes[r[10]] || '';
    if (dictBoros && typeof r[13] === 'number') r[13] = dictBoros[r[13]] || '';
    if (r[3] == null) r[3] = '';
    if (r[4] == null) r[4] = '';
    if (r[14] == null) r[14] = '';
    if (r[18] == null) r[18] = 0;
    return r;
  });
  const byPid = new Map();
  const byBbl = new Map();
  const byBin = new Map();
  const searchIndex = new Array(rows.length);
  const typeCounts = new Map();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const pid = r[0];
    byPid.set(pid, i);

    if (r[3]) {
      for (const b of r[3].split(';')) {
        if (b && !byBbl.has(b)) byBbl.set(b, i);
      }
    }
    if (r[4]) {
      for (const bn of r[4].split(';')) {
        if (bn && !byBin.has(bn)) byBin.set(bn, i);
      }
    }

    const t = r[10];
    if (t) typeCounts.set(t, (typeCounts.get(t) || 0) + 1);

    searchIndex[i] = normalizeSearch(
      `${r[1]} ${r[2]} ${r[3].replace(/;/g, ' ')} ${r[4].replace(/;/g, ' ')} ${r[14]} ${r[13]}`
    );
  }

  const topTypes = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, count]) => ({ name, count }));

  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0, N: 0, total: rows.length };
  for (const r of rows) {
    const g = r[8];
    if (counts[g] !== undefined) counts[g] += 1;
  }

  return {
    rows,
    byPid,
    byBbl,
    byBin,
    searchIndex,
    topTypes,
    counts,
    meta: {
      ...meta,
      counts,
      generated: meta?.generated || snapshot.generated,
      isLive,
    },
    snapshot,
  };
}

export async function loadInitialStore() {
  const [snapRes, metaRes, cached] = await Promise.allSettled([
    fetch('./data/buildings.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
    fetch('./data/meta.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
    readIdb(),
  ]);

  let snapshot = snapRes.status === 'fulfilled' ? snapRes.value : null;
  let meta = metaRes.status === 'fulfilled' ? metaRes.value : null;
  let isLive = false;

  if (cached.status === 'fulfilled' && cached.value?.snapshot && cached.value?.meta) {
    const cachedTs = Date.parse(cached.value.meta.generated || 0);
    const snapTs = meta ? Date.parse(meta.generated || 0) : 0;
    if (cachedTs > snapTs) {
      snapshot = cached.value.snapshot;
      meta = cached.value.meta;
      isLive = true;
    }
  }

  if (!snapshot) {
    throw new Error('No se pudo cargar data/buildings.json');
  }

  return buildStore(snapshot, meta || { generated: snapshot.generated }, isLive);
}

export function isSnapshotStale(meta, liveRowsUpdatedAtMs = null) {
  const genTs = Date.parse(meta?.generated || 0);
  if (!genTs || Date.now() - genTs > REFRESH_MAX_AGE_MS) return true;
  if (liveRowsUpdatedAtMs && meta?.sourceRowsUpdatedAt) {
    const srcTs = typeof meta.sourceRowsUpdatedAt === 'number'
      ? meta.sourceRowsUpdatedAt
      : Date.parse(meta.sourceRowsUpdatedAt);
    if (Number.isFinite(srcTs) && liveRowsUpdatedAtMs > srcTs) return true;
  }
  return false;
}

export function compactSnapshot(snapshot, maxBytes = 8 * 1024 * 1024) {
  let jsonStr = JSON.stringify(snapshot);
  let bytes = typeof Buffer !== 'undefined' ? Buffer.byteLength(jsonStr, 'utf8') : jsonStr.length;
  let trimmed = false;
  if (bytes <= maxBytes) return { jsonStr, bytes, trimmed };

  const typeMap = new Map();
  const types = [];
  const boroMap = new Map();
  const boroughs = [];
  const yrCounts = new Map();
  for (const r of snapshot.rows) {
    if (r[9] != null) yrCounts.set(r[9], (yrCounts.get(r[9]) || 0) + 1);
  }
  let defaultLabelYear = null;
  let bestC = 0;
  for (const [y, c] of yrCounts) {
    if (c > bestC) { bestC = c; defaultLabelYear = y; }
  }

  const compactRows = snapshot.rows.map((r) => {
    let tIdx = r[10];
    if (typeof r[10] === 'string' && r[10]) {
      if (!typeMap.has(r[10])) { typeMap.set(r[10], types.length); types.push(r[10]); }
      tIdx = typeMap.get(r[10]);
    } else {
      tIdx = null;
    }
    let bIdx = r[13];
    if (typeof r[13] === 'string' && r[13]) {
      if (!boroMap.has(r[13])) { boroMap.set(r[13], boroughs.length); boroughs.push(r[13]); }
      bIdx = boroMap.get(r[13]);
    } else {
      bIdx = null;
    }
    return [
      r[0], r[1], r[2], r[3], r[4],
      r[5], r[6], r[7], r[8],
      r[9] === defaultLabelYear ? null : r[9],
      tIdx, r[11], r[12], bIdx, r[14],
      null, null, r[17] ?? null, r[18] ?? 0,
    ];
  });

  const compacted = {
    v: 2,
    generated: snapshot.generated,
    defaultLabelYear,
    types,
    boroughs,
    fields: snapshot.fields,
    rows: compactRows,
  };
  jsonStr = JSON.stringify(compacted);
  bytes = typeof Buffer !== 'undefined' ? Buffer.byteLength(jsonStr, 'utf8') : jsonStr.length;
  trimmed = true;
  return { jsonStr, bytes, trimmed };
}

export async function refreshLiveStore({ onProgress = null, existingDobMap = null } = {}) {
  const [srcMeta, rawRows, dobMap, violations] = await Promise.all([
    fetchSourceMeta('ll84'),
    fetchLl84All({ onProgress }),
    existingDobMap ? Promise.resolve(existingDobMap) : fetchDob2022Map({ onProgress }),
    fetchEnergyViolations({ onProgress }).catch(() => []),
  ]);

  // Encontrar BBLs sin coordenadas para rellenar con PLUTO
  const missingBbls = [];
  const seenPid = new Map();
  let latestYr = 0;
  for (const r of rawRows) {
    const pid = cleanText(r.property_id);
    const yr = parseInt(r.report_year, 10);
    if (!pid || !Number.isFinite(yr)) continue;
    if (yr > latestYr) latestYr = yr;
    const prev = seenPid.get(pid);
    if (!prev || yr >= prev.yr) seenPid.set(pid, { yr, r });
  }
  for (const { r } of seenPid.values()) {
    const lat = roundCoord(r.latitude);
    const lon = roundCoord(r.longitude);
    if (lat == null || lon == null) {
      const b = primaryId(r.nyc_borough_block_and_lot, 'bbl');
      if (b) missingBbls.push(b);
    }
  }
  const fCutoff = `${latestYr + 1}-05-02`;
  for (const v of violations) {
    if (cleanText(v.violation_type).toUpperCase() === 'FTF-EN-BENCH' && cleanText(v.violation_issue_date).slice(0, 10) >= fCutoff) {
      if (roundCoord(v.latitude) == null || roundCoord(v.longitude) == null) {
        const b = normalizeBbl(v.bbl);
        if (b) missingBbls.push(b);
      }
    }
  }

  const plutoCoords = missingBbls.length
    ? await fetchPlutoCoordsForBbls(missingBbls, { batchSize: 250, concurrency: 3, onProgress })
    : new Map();

  const { snapshot, meta } = buildFromRows(rawRows, {
    plutoCoords,
    dobMap,
    violations,
    generated: new Date().toISOString(),
  });
  meta.sourceRowsUpdatedAt = srcMeta.rowsUpdatedAt ? new Date(srcMeta.rowsUpdatedAt).toISOString() : null;

  await writeIdb({ snapshot, meta });
  return buildStore(snapshot, meta, true);
}

export function searchLocal(store, query, limit = 8) {
  const q = normalizeSearch(query);
  if (!q) return [];
  const tokens = q.split(' ').filter(Boolean);
  const { rows, searchIndex } = store;
  const results = [];

  for (let i = 0; i < rows.length; i++) {
    const hay = searchIndex[i];
    let ok = true;
    for (let t = 0; t < tokens.length; t++) {
      if (!hay.includes(tokens[t])) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const r = rows[i];
    // Ranking simple: exact prefix en nombre/dirección/BBL/BIN sube primero
    const nameN = normalizeSearch(r[1]);
    const addrN = normalizeSearch(r[2]);
    let rank = 10;
    if (r[3].includes(q) || r[4].includes(q)) rank = 0;
    else if (addrN.startsWith(q)) rank = 1;
    else if (nameN.startsWith(q)) rank = 2;
    else if (addrN.includes(q)) rank = 4;
    else if (nameN.includes(q)) rank = 5;
    if (r[7] != null) rank -= 0.2;
    results.push({ idx: i, rank });
  }

  results.sort((a, b) => a.rank - b.rank);
  return results.slice(0, limit).map((item) => rowToObject(rows[item.idx]));
}

export function filterRows(store, { grades = null, borough = '', type = '' } = {}) {
  const hasGrades = grades && grades.size > 0 && grades.size < ACTIVE_GRADES.length;
  const out = [];
  const rows = store.rows;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (hasGrades && !grades.has(r[8])) continue;
    if (borough && r[13] !== borough) continue;
    if (type && r[10] !== type) continue;
    out.push(r);
  }
  return out;
}

export function computeStats(filteredRows) {
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0, N: 0 };
  let scoreSum = 0;
  let scoreCount = 0;
  for (let i = 0; i < filteredRows.length; i++) {
    const r = filteredRows[i];
    const g = r[8];
    if (counts[g] !== undefined) counts[g] += 1;
    if (r[7] != null) {
      scoreSum += r[7];
      scoreCount += 1;
    }
  }
  return {
    total: filteredRows.length,
    counts,
    scoreCount,
    avgScore: scoreCount ? Math.round((scoreSum / scoreCount) * 10) / 10 : null,
  };
}

export function exportRowsToCsv(filteredRows, filename = 'nyc-energy-grades.csv', enrichFn = null) {
  if (typeof document === 'undefined') return;
  const headers = [
    'property_id', 'name', 'address', 'bbl', 'bin',
    'latitude', 'longitude', 'energy_star_score', 'grade', 'label_year',
    'property_type', 'gfa_sqft', 'year_built', 'borough', 'zip',
    'dob_2022_grade', 'lead_score', 'lead_tier', 'll87_due_year', 'active_violations',
    'crm_status', 'crm_note',
  ];
  const escCsv = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const r of filteredRows) {
    const ex = enrichFn ? enrichFn(r) : {};
    lines.push([
      r[0], r[1], r[2], r[3], r[4],
      r[5], r[6], r[7], r[8], r[9],
      r[10], r[11], r[12], r[13], r[14],
      r[17], ex.leadScore ?? '', ex.leadTier ?? '', ex.ll87Due ?? '', ex.violations ?? '',
      ex.crmStatus ?? '', ex.crmNote ?? '',
    ].map(escCsv).join(','));
  }
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function toGeoJson(store) {
  const features = [];
  const rows = store.rows;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r[5] == null || r[6] == null) continue;
    features.push({
      type: 'Feature',
      id: i,
      geometry: { type: 'Point', coordinates: [r[6], r[5]] },
      properties: {
        i,
        pid: r[0],
        g: r[8],
        s: r[7] ?? -1,
        b: r[13],
        t: r[10],
        label: displayTitle(r[1], r[2]),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}
