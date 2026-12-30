// Capa unificada de fuentes públicas en vivo (NYC Open Data, Wikidata, Commons, Wikipedia).
// Todos los fetchers cachean en memoria, respetan concurrencia <= 4 y devuelven null/[] sin lanzar.

import {
  ACRIS_DOC_LABELS,
  COMMONS_API_URL,
  DATASETS,
  ENERGY_VIOLATION_TYPES,
  WIKIDATA_SPARQL_URL,
  WIKI_SUMMARY_URL,
} from './config.js';
import { cleanText, normalizeBbl, parseBblParts } from './data.js';

const responseCache = new Map();
const metaCache = new Map();
let activeReqs = 0;
const waitQueue = [];
const MAX_CONCURRENCY = 4;

export async function limitedFetchJson(url, { timeoutMs = 15000, headers = {} } = {}) {
  if (responseCache.has(url)) return responseCache.get(url);

  if (activeReqs >= MAX_CONCURRENCY) {
    await new Promise((resolve) => waitQueue.push(resolve));
  }
  activeReqs += 1;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { headers, signal: ctrl ? ctrl.signal : undefined });
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (responseCache.size > 300) {
      const first = responseCache.keys().next().value;
      responseCache.delete(first);
    }
    responseCache.set(url, json);
    return json;
  } finally {
    if (timer) clearTimeout(timer);
    activeReqs -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

function stripHtml(s) {
  return cleanText(String(s || '').replace(/<[^>]*>/g, ''));
}

export async function fetchLl84Detail(pid) {
  if (!pid || String(pid).startsWith('F-')) return [];
  try {
    const url = `${DATASETS.ll84.url}?property_id=${encodeURIComponent(pid)}&$order=report_year%20DESC&$limit=10`;
    const rows = await limitedFetchJson(url);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function fetchMonthly(pid, year) {
  if (!pid || String(pid).startsWith('F-') || !year) return [];
  try {
    const url = `${DATASETS.ll84Monthly.url}?property_id=${encodeURIComponent(pid)}&calendar_year=${encodeURIComponent(year)}&$limit=24`;
    const rows = await limitedFetchJson(url);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function fetchPluto(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return null;
  try {
    const select = 'bbl,ownername,ownertype,address,bldgclass,zonedist1,numfloors,unitsres,unitstotal,yearbuilt,yearalter1,yearalter2,lotarea,bldgarea,zipcode,latitude,longitude';
    const url = `${DATASETS.pluto.url}?$select=${select}&$where=${encodeURIComponent(`bbl='${norm}'`)}&$limit=1`;
    const rows = await limitedFetchJson(url);
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchDofValue(bbl) {
  const parts = parseBblParts(bbl);
  if (!parts) return null;
  try {
    const select = 'year,curmkttot,curacttot,owner,bldg_class,curtaxclass,gross_sqft,yrbuilt,units,land_area';
    const url = `${DATASETS.dofValuation.url}?boro=${parts.boro}&block=${parts.block}&lot=${parts.lot}&$select=${select}&$order=year%20DESC&$limit=1`;
    const rows = await limitedFetchJson(url);
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchAcris(bbl) {
  const parts = parseBblParts(bbl);
  if (!parts) return [];
  try {
    const legUrl = `${DATASETS.acrisLegals.url}?borough=${parts.boro}&block=${parts.block}&lot=${parts.lot}&$limit=40&$order=good_through_date%20DESC`;
    const legals = await limitedFetchJson(legUrl);
    if (!Array.isArray(legals) || !legals.length) return [];

    // Priorizar documentos del edificio completo (sin unidad de condominio)
    const sorted = [...legals].sort((a, b) => (a.unit ? 1 : 0) - (b.unit ? 1 : 0));
    const ids = [];
    const seen = new Set();
    for (const l of sorted) {
      const id = cleanText(l.document_id);
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
      if (ids.length >= 25) break;
    }
    if (!ids.length) return [];

    const inList = ids.map((id) => `'${id}'`).join(',');
    const masterUrl = `${DATASETS.acrisMaster.url}?$where=${encodeURIComponent(`document_id in (${inList})`)}&$order=document_date%20DESC&$limit=30`;
    const partiesUrl = `${DATASETS.acrisParties.url}?$where=${encodeURIComponent(`document_id in (${inList})`)}&$limit=120`;

    const [masters, parties] = await Promise.all([
      limitedFetchJson(masterUrl).catch(() => []),
      limitedFetchJson(partiesUrl).catch(() => []),
    ]);
    if (!Array.isArray(masters) || !masters.length) return [];

    const prioTypes = new Set(['DEED', 'DEEDO', 'MTGE', 'AGMT', 'SAT', 'MCON']);
    const ranked = [...masters].sort((a, b) => {
      const pa = prioTypes.has(a.doc_type) ? 0 : 1;
      const pb = prioTypes.has(b.doc_type) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return String(b.document_date || b.recorded_datetime || '').localeCompare(String(a.document_date || a.recorded_datetime || ''));
    }).slice(0, 6);

    const partiesByDoc = new Map();
    for (const p of Array.isArray(parties) ? parties : []) {
      const id = cleanText(p.document_id);
      if (!partiesByDoc.has(id)) partiesByDoc.set(id, { sellers: [], buyers: [] });
      const bucket = partiesByDoc.get(id);
      const item = {
        name: cleanText(p.name),
        address: cleanText(`${p.address_1 || ''} ${p.city || ''}${p.city && p.state ? ', ' : ''}${p.state || ''} ${p.zip || ''}`),
      };
      if (!item.name) continue;
      if (String(p.party_type) === '1') bucket.sellers.push(item);
      else if (String(p.party_type) === '2') bucket.buyers.push(item);
    }

    return ranked.map((m) => {
      const docId = cleanText(m.document_id);
      const dt = cleanText(m.doc_type).toUpperCase();
      const pb = partiesByDoc.get(docId) || { sellers: [], buyers: [] };
      return {
        docId,
        docType: dt,
        docLabel: ACRIS_DOC_LABELS[dt] || { es: dt || 'Otro', en: dt || 'Other' },
        date: m.document_date || m.recorded_datetime || '',
        amount: Number(m.document_amt) > 0 ? Number(m.document_amt) : null,
        sellers: pb.sellers,
        buyers: pb.buyers,
      };
    });
  } catch {
    return [];
  }
}

export async function fetchHpd(bbl) {
  const parts = parseBblParts(bbl);
  if (!parts) return null;
  try {
    const regUrl = `${DATASETS.hpdReg.url}?boroid=${parts.boro}&block=${parts.block}&lot=${parts.lot}&$order=lastregistrationdate%20DESC&$limit=1`;
    const regs = await limitedFetchJson(regUrl);
    const reg = regs?.[0];
    if (!reg?.registrationid) return null;

    const ctUrl = `${DATASETS.hpdContacts.url}?registrationid=${encodeURIComponent(reg.registrationid)}&$limit=20`;
    const contacts = await limitedFetchJson(ctUrl);
    return { reg, contacts: Array.isArray(contacts) ? contacts : [] };
  } catch {
    return null;
  }
}

export async function fetchDobNowFiling(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return null;
  try {
    const select = 'bbl,bin,owner_s_business_name,owner_first_name,owner_last_name,owner_type,filing_date,job_type,filing_status';
    const url = `${DATASETS.dobNow.url}?$select=${select}&$where=${encodeURIComponent(`bbl='${norm}'`)}&$order=filing_date%20DESC&$limit=1`;
    const rows = await limitedFetchJson(url);
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchDob2022ByBbl(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return null;
  try {
    const url = `${DATASETS.ll33_2022.url}?$select=bbl,letterscore,energy_star_score&$where=${encodeURIComponent(`bbl='${norm}'`)}&$limit=1`;
    const rows = await limitedFetchJson(url);
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchEnergyViolations(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return [];
  try {
    const inList = ENERGY_VIOLATION_TYPES.map((t) => `'${t}'`).join(',');
    const where = `bbl='${norm}' AND violation_type in (${inList})`;
    const select = 'violation_number,violation_type,violation_status,violation_issue_date,violation_remarks,device_type';
    const url = `${DATASETS.dobSafetyViol.url}?$select=${select}&$where=${encodeURIComponent(where)}&$order=violation_issue_date%20DESC&$limit=30`;
    const rows = await limitedFetchJson(url);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function fetchDobViolationsSummary(bbl) {
  const parts = parseBblParts(bbl);
  if (!parts) return null;
  try {
    const dobWhere = `boro='${parts.boro}' AND block='${parts.blockPadded}' AND lot='${parts.lotPadded}'`;
    const dobTotalUrl = `${DATASETS.dobViol.url}?$select=count(*)&$where=${encodeURIComponent(dobWhere)}`;
    const dobOpenUrl = `${DATASETS.dobViol.url}?$select=count(*)&$where=${encodeURIComponent(`${dobWhere} AND upper(violation_category) like '%ACTIVE%'`)}`;
    const ecbWhere = `boro='${parts.boro}' AND block='${parts.blockPadded}' AND lot='${parts.lotPadded}'`;
    const ecbTotalUrl = `${DATASETS.ecbViol.url}?$select=count(*)&$where=${encodeURIComponent(ecbWhere)}`;
    const ecbOpenUrl = `${DATASETS.ecbViol.url}?$select=count(*)&$where=${encodeURIComponent(`${ecbWhere} AND upper(ecb_violation_status)='ACTIVE'`)}`;

    const [dt, do_, et, eo] = await Promise.all([
      limitedFetchJson(dobTotalUrl).catch(() => []),
      limitedFetchJson(dobOpenUrl).catch(() => []),
      limitedFetchJson(ecbTotalUrl).catch(() => []),
      limitedFetchJson(ecbOpenUrl).catch(() => []),
    ]);

    return {
      dobTotal: Number(dt?.[0]?.count || 0),
      dobOpen: Number(do_?.[0]?.count || 0),
      ecbTotal: Number(et?.[0]?.count || 0),
      ecbOpen: Number(eo?.[0]?.count || 0),
    };
  } catch {
    return null;
  }
}

export async function fetchHpdViolationsSummary(bbl) {
  const parts = parseBblParts(bbl);
  if (!parts) return null;
  try {
    const where = `boroid='${parts.boro}' AND block='${parts.block}' AND lot='${parts.lot}' AND upper(violationstatus)='OPEN'`;
    const url = `${DATASETS.hpdViol.url}?$select=class,count(*)&$where=${encodeURIComponent(where)}&$group=class`;
    const rows = await limitedFetchJson(url);
    const out = { A: 0, B: 0, C: 0, I: 0, total: 0 };
    for (const r of Array.isArray(rows) ? rows : []) {
      const cls = cleanText(r.class).toUpperCase();
      const c = Number(r.count || 0);
      if (out[cls] !== undefined) out[cls] += c;
      out.total += c;
    }
    return out;
  } catch {
    return null;
  }
}

export async function fetch311Summary(bbl) {
  const norm = normalizeBbl(bbl);
  if (!norm) return null;
  try {
    const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19);
    const where = `bbl='${norm}' AND created_date >= '${since}'`;
    const url = `${DATASETS.nyc311.url}?$select=complaint_type,count(*)&$where=${encodeURIComponent(where)}&$group=complaint_type&$order=count(*)%20DESC&$limit=5`;
    const totalUrl = `${DATASETS.nyc311.url}?$select=count(*)&$where=${encodeURIComponent(where)}`;
    const [top, tot] = await Promise.all([
      limitedFetchJson(url).catch(() => []),
      limitedFetchJson(totalUrl).catch(() => []),
    ]);
    return {
      total: Number(tot?.[0]?.count || 0),
      top: (Array.isArray(top) ? top : []).map((r) => ({
        type: cleanText(r.complaint_type),
        count: Number(r.count || 0),
      })),
    };
  } catch {
    return null;
  }
}

export async function fetchLpc(bbl, bin) {
  const normBbl = normalizeBbl(bbl);
  const cleanBin = String(bin || '').replace(/\D/g, '');
  if (!normBbl && !cleanBin) return null;
  try {
    const select = 'bin,bbl,des_addres,date_combo,arch_build,own_devel,style_prim,mat_prim,use_orig,build_nme,hist_dist,lm_orig';
    let url = normBbl
      ? `${DATASETS.lpc.url}?$select=${select}&bbl=${normBbl}&$limit=1`
      : `${DATASETS.lpc.url}?$select=${select}&bin=${cleanBin}&$limit=1`;
    let rows = await limitedFetchJson(url);
    if ((!rows || !rows.length) && cleanBin && normBbl) {
      url = `${DATASETS.lpc.url}?$select=${select}&bin=${cleanBin}&$limit=1`;
      rows = await limitedFetchJson(url);
    }
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchWikidataByBin(bin, lat = null, lon = null) {
  const cleanBin = String(bin || '').replace(/\D/g, '');
  const trySparql = async (sparql) => {
    const url = `${WIKIDATA_SPARQL_URL}?format=json&query=${encodeURIComponent(sparql)}`;
    const json = await limitedFetchJson(url, { timeoutMs: 6500 });
    return json?.results?.bindings?.[0] || null;
  };
  try {
    let b = null;
    if (cleanBin && cleanBin.length === 7) {
      b = await trySparql(`SELECT ?item ?itemLabel ?image ?height ?floors ?archLabel ?article WHERE {
        ?item wdt:P6082 "${cleanBin}".
        OPTIONAL { ?item wdt:P18 ?image. }
        OPTIONAL { ?item wdt:P2048 ?height. }
        OPTIONAL { ?item wdt:P1101 ?floors. }
        OPTIONAL { ?item wdt:P84 ?arch. }
        OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en,es". }
      } LIMIT 1`);
    }
    // Respaldo geográfico: edificios reales Wikidata con imagen a ≤ 45 m
    if (!b && lat != null && lon != null) {
      b = await trySparql(`SELECT ?item ?itemLabel ?image ?height ?floors ?archLabel ?article WHERE {
        SERVICE wikibase:around {
          ?item wdt:P625 ?loc.
          bd:serviceParam wikibase:center "Point(${lon} ${lat})"^^geo:wktLiteral.
          bd:serviceParam wikibase:radius "0.045".
        }
        ?item wdt:P31/wdt:P279* wd:Q41176.
        ?item wdt:P18 ?image.
        OPTIONAL { ?item wdt:P2048 ?height. }
        OPTIONAL { ?item wdt:P1101 ?floors. }
        OPTIONAL { ?item wdt:P84 ?arch. }
        OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en,es". }
      } LIMIT 1`);
    }
    if (!b) return null;

    let imageUrl = null;
    if (b.image?.value) {
      const filePart = b.image.value.split('/').pop();
      imageUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${filePart}?width=1000`;
    }
    let wikiTitle = null;
    if (b.article?.value) {
      wikiTitle = decodeURIComponent(b.article.value.split('/wiki/')[1] || '');
    }
    return {
      qid: (b.item?.value || '').split('/').pop(),
      label: b.itemLabel?.value || '',
      image: imageUrl,
      imagePage: b.image?.value || null,
      height: b.height?.value ? Number(b.height.value) : null,
      floors: b.floors?.value ? Number(b.floors.value) : null,
      architect: b.archLabel?.value || '',
      wikiTitle,
    };
  } catch {
    return null;
  }
}

export async function fetchWikiSummary(title) {
  if (!title) return null;
  try {
    const url = `${WIKI_SUMMARY_URL}${encodeURIComponent(title)}`;
    const json = await limitedFetchJson(url, { timeoutMs: 6000 });
    if (!json?.extract) return null;
    return {
      title: json.title,
      extract: json.extract,
      url: json.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
      thumb: json.thumbnail?.source || null,
    };
  } catch {
    return null;
  }
}

export async function fetchCommonsNearby(lat, lon, { hintName = '', hintAddr = '' } = {}) {
  if (lat == null || lon == null) return [];
  const url = `${COMMONS_API_URL}?action=query&generator=geosearch&ggsnamespace=6&ggscoord=${lat}|${lon}&ggsradius=50&ggslimit=12&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=960&format=json&origin=*`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const json = await limitedFetchJson(url, { timeoutMs: 8000 });
      if (json?.error?.code === 'cirrussearch-too-busy-error' && attempt === 0) {
        responseCache.delete(url);
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      const pages = Object.values(json?.query?.pages || {});
      const badExt = /\.(svg|pdf|tiff?|gif|ogg|webm|djvu)$/i;
      const badTitle = /\b(map|plan|logo|diagram|coat of arms|flag|seal|signature|icon|stamp|chart|plaque|sign|menu|receipt|ticket|food|bus|car|truck|taxi|train|subway|station|statue|memorial|portrait|selfie|people|crowd|party|dog|cat|bird|painting|poster|book|newspaper|document|certificate|drawing|sketch|illustration|interior|lobby|hallway|desk|window view|view from|unicyclist|cyclist|bicycle|bike|parade|marathon|protest|concert|festival|graffiti|mural|vendor|scaffolding)\b/i;
      const nameTok = cleanText(hintName).toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
      const numTok = cleanText(hintAddr).match(/^\d+/)?.[0] || '';

      const items = [];
      for (const pg of pages) {
        const title = pg.title || '';
        if (badExt.test(title) || badTitle.test(title)) continue;
        const ii = pg.imageinfo?.[0];
        if (!ii?.thumburl && !ii?.url) continue;
        const tLow = title.toLowerCase();
        let score = 0;
        for (const w of nameTok) if (tLow.includes(w)) score += 3;
        if (numTok && tLow.includes(numTok)) score += 2;
        items.push({
          url: ii.thumburl || ii.url,
          fullUrl: ii.url || ii.thumburl,
          pageUrl: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`,
          title: title.replace(/^File:/i, '').replace(/\.[^.]+$/, ''),
          artist: stripHtml(ii.extmetadata?.Artist?.value || ''),
          license: stripHtml(ii.extmetadata?.LicenseShortName?.value || 'CC'),
          score,
        });
      }
      items.sort((a, b) => b.score - a.score);
      return items.slice(0, 8);
    } catch {
      if (attempt === 1) return [];
    }
  }
  return [];
}

export async function fetchElevators(bin) {
  const cleanBin = String(bin || '').replace(/\D/g, '');
  if (!cleanBin) return null;
  try {
    const select = 'device_number,device_type,device_status,periodic_latest_inspection,cat1_latest_report_filed';
    const url = `${DATASETS.elevators.url}?$select=${select}&bin=${cleanBin}&$limit=100`;
    const rows = await limitedFetchJson(url);
    if (!Array.isArray(rows) || !rows.length) return null;
    const active = rows.filter((r) => /active/i.test(r.device_status || '')).length;
    return { total: rows.length, active, sample: rows.slice(0, 5) };
  } catch {
    return null;
  }
}

export async function fetchCoolingTowers(bin) {
  const cleanBin = String(bin || '').replace(/\D/g, '');
  if (!cleanBin) return null;
  try {
    const url = `${DATASETS.coolingTowers.url}?bin=${cleanBin}&$limit=40`;
    const rows = await limitedFetchJson(url);
    if (!Array.isArray(rows) || !rows.length) return null;
    return { total: rows.length, rows: rows.slice(0, 5) };
  } catch {
    return null;
  }
}

export async function fetchBoilers(bin) {
  const cleanBin = String(bin || '').replace(/\D/g, '');
  if (!cleanBin) return null;
  try {
    const select = 'boiler_id,boiler_make,boiler_model,pressure_type,inspection_date,defects_exist,report_status';
    const url = `${DATASETS.boilers.url}?$select=${select}&bin_number=${cleanBin}&$order=inspection_date%20DESC&$limit=20`;
    const rows = await limitedFetchJson(url);
    if (!Array.isArray(rows) || !rows.length) return null;
    return { total: rows.length, rows: rows.slice(0, 5) };
  } catch {
    return null;
  }
}

export async function fetchFootprintByBin(bin) {
  const cleanBin = String(bin || '').replace(/\D/g, '');
  if (!cleanBin) return null;
  try {
    const url = `${DATASETS.footprints.url}?bin=${cleanBin}&$limit=1`;
    const geo = await limitedFetchJson(url, { timeoutMs: 8000 });
    return geo?.features?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchOwnerPortfolio(ownerName, excludeBbl = '') {
  const name = cleanText(ownerName).toUpperCase();
  if (!name || name.length < 4) return [];
  if (/^(UNAVAILABLE OWNER|NAME NOT ON FILE|CITY OF NEW YORK|NYC DEPT|NYCHA|USA|UNITED STATES|STATE OF NEW YORK|PORT AUTHORITY|UNKNOWN|N\/A|OWNER)$/.test(name)) {
    return [];
  }
  try {
    const escSql = name.replace(/'/g, "''");
    const where = `upper(ownername)='${escSql}'`;
    const select = 'bbl,address,borough,bldgarea,numfloors,yearbuilt,bldgclass';
    const url = `${DATASETS.pluto.url}?$select=${select}&$where=${encodeURIComponent(where)}&$order=bldgarea%20DESC&$limit=30`;
    const rows = await limitedFetchJson(url, { timeoutMs: 12000 });
    const exc = normalizeBbl(excludeBbl);
    return (Array.isArray(rows) ? rows : [])
      .map((r) => ({ ...r, bbl: normalizeBbl(r.bbl) }))
      .filter((r) => r.bbl && r.bbl !== exc);
  } catch {
    return [];
  }
}

export async function fetchDatasetUpdated(keyOrId) {
  const ds = DATASETS[keyOrId];
  const id = ds ? ds.id : keyOrId;
  if (metaCache.has(id)) return metaCache.get(id);
  try {
    const json = await limitedFetchJson(`https://data.cityofnewyork.us/api/views/${id}.json`, { timeoutMs: 10000 });
    const ts = json.rowsUpdatedAt ? json.rowsUpdatedAt * 1000 : null;
    metaCache.set(id, ts);
    return ts;
  } catch {
    return null;
  }
}
