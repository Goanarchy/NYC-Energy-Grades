#!/usr/bin/env node
// Genera nyc-energy-grades/data/buildings.json y meta.json desde NYC Open Data.
// Sin dependencias externas (Node 24 con fetch global).

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  buildFromRows,
  cleanText,
  compactSnapshot,
  fetchDob2022Map,
  fetchEnergyViolations,
  fetchLl84All,
  fetchPlutoCoordsForBbls,
  fetchSourceMeta,
  normalizeBbl,
  primaryId,
} from '../js/data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const OUT_BUILDINGS = path.join(DATA_DIR, 'buildings.json');
const OUT_META = path.join(DATA_DIR, 'meta.json');
const MAX_WARN_BYTES = 10 * 1024 * 1024; // 10 MB objetivo (aviso, no aborta)

function log(msg) {
  console.log(`[build-data] ${msg}`);
}

async function readPreviousCount() {
  if (!existsSync(OUT_META)) return 0;
  try {
    const raw = JSON.parse(await readFile(OUT_META, 'utf8'));
    return Number(raw?.counts?.total || 0);
  } catch {
    return 0;
  }
}

async function atomicWrite(target, content) {
  const tmp = `${target}.tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, target);
}

async function main() {
  const t0 = Date.now();
  await mkdir(DATA_DIR, { recursive: true });
  const prevTotal = await readPreviousCount();

  log('Consultando metadatos de LL84 (5zyy-y8am)...');
  const srcMeta = await fetchSourceMeta('ll84');
  log(`Fuente actualizada: ${srcMeta.rowsUpdatedAt ? new Date(srcMeta.rowsUpdatedAt).toISOString() : 'desconocido'}`);

  log('Descargando LL84 completo (paginado)...');
  const rawRows = await fetchLl84All({
    onProgress: ({ loaded, page }) => log(`  LL84 página ${page}: ${loaded.toLocaleString()} filas`),
  });
  log(`LL84 descargado: ${rawRows.length.toLocaleString()} filas totales.`);

  if (rawRows.length < 20000) {
    throw new Error(`Demasiado pocas filas LL84 (${rawRows.length}). Abortando sin sobrescribir.`);
  }

  log('Descargando snapshot oficial DOB LL33 2022 (355w-xvp2)...');
  const dobMap = await fetchDob2022Map({
    onProgress: ({ loaded }) => log(`  DOB 2022: ${loaded.toLocaleString()} BBLs`),
  });
  log(`DOB 2022 cargado: ${dobMap.size.toLocaleString()} BBLs.`);

  log('Descargando infracciones energéticas DOB Safety (855j-jady)...');
  const violations = await fetchEnergyViolations({
    onProgress: ({ loaded, page }) => log(`  Infracciones pág. ${page}: ${loaded.toLocaleString()} filas`),
  });
  log(`Infracciones energéticas descargadas: ${violations.length.toLocaleString()} filas.`);

  // Detectar propiedades cuyo registro más reciente carece de coordenadas
  const latestByPid = new Map();
  let latestYr = 0;
  for (const r of rawRows) {
    const pid = cleanText(r.property_id);
    const yr = parseInt(r.report_year, 10);
    if (!pid || !Number.isFinite(yr)) continue;
    if (yr > latestYr) latestYr = yr;
    const prev = latestByPid.get(pid);
    if (!prev || yr >= prev.yr) latestByPid.set(pid, { yr, r });
  }

  const missingBbls = [];
  for (const { r } of latestByPid.values()) {
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    const valid =
      Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= 40.45 && lat <= 40.95 && lon >= -74.30 && lon <= -73.65;
    if (!valid) {
      const b = primaryId(r.nyc_borough_block_and_lot, 'bbl');
      if (b) missingBbls.push(b);
    }
  }
  const fCutoff = `${latestYr + 1}-05-02`;
  for (const v of violations) {
    if (cleanText(v.violation_type).toUpperCase() === 'FTF-EN-BENCH' && cleanText(v.violation_issue_date).slice(0, 10) >= fCutoff) {
      const lat = Number(v.latitude);
      const lon = Number(v.longitude);
      const valid = Number.isFinite(lat) && Number.isFinite(lon) && lat >= 40.45 && lat <= 40.95;
      if (!valid) {
        const b = normalizeBbl(v.bbl);
        if (b) missingBbls.push(b);
      }
    }
  }

  log(`BBLs sin coordenadas válidas: ${new Set(missingBbls).size.toLocaleString()}. Consultando PLUTO...`);
  const plutoCoords = await fetchPlutoCoordsForBbls(missingBbls, {
    batchSize: 250,
    concurrency: 4,
    onProgress: ({ done, total, found }) => {
      if (done === total || done % 10 === 0) {
        log(`  PLUTO lote ${done}/${total}: ${found.toLocaleString()} coordenadas recuperadas`);
      }
    },
  });

  const generated = new Date().toISOString();
  const { snapshot, meta } = buildFromRows(rawRows, { plutoCoords, dobMap, violations, generated });
  meta.sourceRowsUpdatedAt = srcMeta.rowsUpdatedAt ? new Date(srcMeta.rowsUpdatedAt).toISOString() : null;
  meta.sourceDatasetId = srcMeta.id;

  const total = meta.counts.total;
  if (prevTotal > 0 && total < prevTotal * 0.8) {
    throw new Error(
      `El total (${total}) cayó por debajo del 80% del snapshot anterior (${prevTotal}). Abortando.`
    );
  }

  // Siempre compactar (diccionario + flags)
  const { jsonStr, bytes, trimmed } = compactSnapshot(snapshot, 0);
  meta.trimmed = trimmed;
  if (bytes > MAX_WARN_BYTES) {
    log(`AVISO: Snapshot supera 10 MB (${(bytes / 1048576).toFixed(2)} MB).`);
  }

  // Si aún supera 8 MB, truncar también nombres duplicados muy largos? Solo informar y verificar
  let withCoords = 0;
  for (const r of snapshot.rows) {
    if (r[5] != null && r[6] != null) withCoords += 1;
  }
  meta.withCoords = withCoords;
  meta.sizeBytes = bytes;

  await atomicWrite(OUT_BUILDINGS, jsonStr);
  await atomicWrite(OUT_META, JSON.stringify(meta, null, 2));

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  log('Listo en ' + secs + 's.');
  log(`Tamaño buildings.json: ${(bytes / 1048576).toFixed(2)} MB (trimmed=${meta.trimmed})`);
  log(`Año más reciente: ${meta.latestReportYear} (Etiqueta ${meta.latestReportYear + 1})`);
  log(`Con coordenadas: ${withCoords.toLocaleString()} / ${total.toLocaleString()}`);
  log(`Conteos: ${JSON.stringify(meta.counts)}`);
  log(`Flags: ${JSON.stringify(meta.flagStats)}`);
}

main().catch((err) => {
  console.error('[build-data] ERROR:', err?.message || err);
  process.exit(1);
});
