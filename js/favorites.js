// Favoritos, recientes y comparador (persistidos en localStorage).

const KEY_FAVS = 'neg-favs';
const KEY_RECENT = 'neg-recent';
const KEY_COMPARE = 'neg-compare';
const MAX_RECENT = 8;
const MAX_COMPARE = 3;

const listeners = new Set();

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* noop */ }
  listeners.forEach((fn) => fn());
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getFavorites() {
  return readJson(KEY_FAVS, []);
}

export function isFavorite(id) {
  return getFavorites().some((f) => f.id === String(id));
}

export function toggleFavorite(item) {
  const id = String(item.pid || item.bbl || '');
  if (!id) return false;
  const list = getFavorites();
  const idx = list.findIndex((f) => f.id === id);
  if (idx >= 0) {
    const removed = list.splice(idx, 1)[0];
    writeJson(KEY_FAVS, list);
    return { added: false, removed };
  }
  const entry = {
    id,
    pid: item.pid || '',
    bbl: item.bbl || '',
    name: item.name || item.addr || id,
    addr: item.addr || '',
    grade: item.grade || 'N',
    score: item.score ?? null,
    addedAt: Date.now(),
  };
  list.unshift(entry);
  writeJson(KEY_FAVS, list.slice(0, 60));
  return { added: true, entry };
}

export function restoreFavorite(entry) {
  if (!entry?.id) return;
  const list = getFavorites().filter((f) => f.id !== entry.id);
  list.unshift(entry);
  writeJson(KEY_FAVS, list.slice(0, 60));
}

export function getRecents() {
  return readJson(KEY_RECENT, []);
}

export function pushRecent(item) {
  const id = String(item.pid || item.bbl || '');
  if (!id) return;
  const list = getRecents().filter((r) => r.id !== id);
  list.unshift({
    id,
    pid: item.pid || '',
    bbl: item.bbl || '',
    name: item.name || item.addr || id,
    addr: item.addr || '',
    grade: item.grade || 'N',
    score: item.score ?? null,
  });
  writeJson(KEY_RECENT, list.slice(0, MAX_RECENT));
}

export function getCompare() {
  return readJson(KEY_COMPARE, []);
}

export function isComparing(id) {
  return getCompare().includes(String(id));
}

export function toggleCompare(id) {
  const key = String(id || '');
  if (!key) return { ok: false, reason: 'invalid' };
  const list = getCompare();
  const idx = list.indexOf(key);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJson(KEY_COMPARE, list);
    return { ok: true, added: false, list };
  }
  if (list.length >= MAX_COMPARE) {
    return { ok: false, reason: 'full', list };
  }
  list.push(key);
  writeJson(KEY_COMPARE, list);
  return { ok: true, added: true, list };
}

export function clearCompare() {
  writeJson(KEY_COMPARE, []);
}

// --- Pipeline comercial local (CRM ligero) ---
const KEY_CRM = 'neg-crm';

function readMap(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getLeadMeta(id) {
  const map = readMap(KEY_CRM);
  return map[String(id)] || { status: 'new', note: '' };
}

export function setLeadMeta(id, patch) {
  const key = String(id || '');
  if (!key) return;
  const map = readMap(KEY_CRM);
  const next = { ...(map[key] || { status: 'new', note: '' }), ...patch, updatedAt: Date.now() };
  if (next.status === 'new' && !next.note) delete map[key];
  else map[key] = next;
  try { localStorage.setItem(KEY_CRM, JSON.stringify(map)); } catch { /* noop */ }
  listeners.forEach((fn) => fn());
}

export function getAllLeadMeta() {
  return readMap(KEY_CRM);
}
