// Controlador MapLibre GL JS: transición fluida 2D <-> 3D, caché espacial sin parpadeo,
// modos Puntos/Calor/Satélite, toggle 2D/3D, órbita suave y pulso.

import { ACTIVE_GRADES, DATASETS, ESRI_TILE_URL, FOOTPRINTS_MIN_ZOOM, GRADE_META, MAP_STYLES } from './config.js';
import { normalizeBbl, toGeoJson } from './data.js';

const FOOTPRINT_FADE_START = 14.35;
const FOOTPRINT_SOLID_ZOOM = 15.15;
const MAX_CACHED_FEATURES = 6500;
const MAX_CACHED_CELLS = 45;

const GRADE_COLOR_EXPR = [
  'match', ['get', 'g'],
  'A', GRADE_META.A.color,
  'B', GRADE_META.B.color,
  'C', GRADE_META.C.color,
  'D', GRADE_META.D.color,
  'F', GRADE_META.F.color,
  'N', GRADE_META.N.color,
  '#8C8C8C',
];

const FOOTPRINT_COLOR_EXPR_DARK = [
  'match', ['get', 'g'],
  'A', GRADE_META.A.color,
  'B', GRADE_META.B.color,
  'C', GRADE_META.C.color,
  'D', GRADE_META.D.color,
  'F', GRADE_META.F.color,
  'N', GRADE_META.N.color,
  '#323946',
];

const FOOTPRINT_COLOR_EXPR_LIGHT = [
  'match', ['get', 'g'],
  'A', GRADE_META.A.color,
  'B', GRADE_META.B.color,
  'C', GRADE_META.C.color,
  'D', GRADE_META.D.color,
  'F', GRADE_META.F.color,
  'N', GRADE_META.N.color,
  '#cbd5e1',
];

export function createMap({
  container,
  store,
  onSelectProperty,
  onSelectFootprint,
  onZoomModeChange,
  onFootprintsLoading,
  onView3DChange,
}) {
  let currentStore = store;
  let currentTheme = 'dark';
  let currentMode = 'points'; // 'points' | 'heat' | 'sat'
  let currentFilter = null;
  let selectedFeature = null;
  let selectedBin = '';
  let hoveredCircleId = null;
  let hoveredFpBin = '';
  let footprintTimer = null;
  let footprintAbort = null;
  let footprintsActive = false;
  let pulseRaf = null;
  let orbitActive = false;
  let orbitRaf = null;
  let base3dLayerIds = [];

  // Caché espacial persistente: combina edificios por BIN para evitar parpadeos al mover el mapa
  const fetchedCells = new Map();
  const featureByKey = new Map();

  const map = new maplibregl.Map({
    container,
    style: MAP_STYLES.dark,
    center: [-73.98, 40.75],
    zoom: 11.5,
    minZoom: 9.5,
    maxZoom: 19,
    maxPitch: 70,
    pitch: 0,
    dragRotate: true,
    touchPitch: true,
    touchZoomRotate: true,
    cooperativeGestures: false,
    attributionControl: false,
    hash: false,
  });

  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.addControl(new maplibregl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    trackUserLocation: false,
    showUserHeading: false,
  }), 'bottom-right');

  const hoverPopup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    offset: 14,
    className: 'neg-popup',
  });

  function findBase3dLayers() {
    const layers = map.getStyle()?.layers || [];
    base3dLayerIds = layers
      .filter((l) => l.type === 'fill-extrusion' && l.id !== 'nyc-footprints')
      .map((l) => l.id);
  }

  function setBase3dVisible(visible) {
    for (const id of base3dLayerIds) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
      }
    }
  }

  function enrichOne(f) {
    const { byBin, byBbl, rows } = currentStore;
    const p = f.properties || {};
    const bin = String(p.bin || '').replace(/\D/g, '');
    const bbl = normalizeBbl(p.base_bbl || p.mappluto_bbl);
    let idx = bin && byBin.has(bin) ? byBin.get(bin) : undefined;
    if (idx === undefined && bbl && byBbl.has(bbl)) idx = byBbl.get(bbl);

    const heightFt = parseFloat(p.height_roof);
    const hm = Number.isFinite(heightFt) && heightFt > 0
      ? Math.max(4, Math.min(550, Math.round(heightFt * 0.3048 * 10) / 10))
      : 12;
    const row = idx !== undefined ? rows[idx] : null;
    return {
      type: 'Feature',
      geometry: f.geometry,
      properties: {
        g: row ? row[8] : 'U',
        pid: row ? row[0] : '',
        s: row && row[7] != null ? row[7] : -1,
        label: row ? (row[1] || row[2] || '') : '',
        hm,
        hf: Number.isFinite(heightFt) ? Math.round(heightFt) : null,
        bin,
        bbl,
        yr: p.construction_year || '',
      },
    };
  }

  function flushFootprintsToMap() {
    const src = map.getSource('nyc-footprints');
    if (!src) return;
    src.setData({ type: 'FeatureCollection', features: [...featureByKey.values()] });
  }

  function addCustomLayers() {
    findBase3dLayers();

    if (!map.getSource('esri-sat')) {
      map.addSource('esri-sat', {
        type: 'raster',
        tiles: [ESRI_TILE_URL],
        tileSize: 256,
        attribution: 'Imagery © Esri',
      });
    }
    if (!map.getLayer('esri-sat-layer')) {
      const firstSymbol = map.getStyle()?.layers?.find((l) => l.type === 'symbol')?.id;
      map.addLayer({
        id: 'esri-sat-layer',
        type: 'raster',
        source: 'esri-sat',
        layout: { visibility: currentMode === 'sat' ? 'visible' : 'none' },
        paint: { 'raster-opacity': 0.94 },
      }, firstSymbol);
    }

    if (!map.getSource('nyc-footprints')) {
      map.addSource('nyc-footprints', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [...featureByKey.values()] },
      });
    }

    // Crossfade suave: extrusiones 3D aparecen mientras los círculos 2D se desvanecen
    if (!map.getLayer('nyc-footprints')) {
      map.addLayer({
        id: 'nyc-footprints',
        type: 'fill-extrusion',
        source: 'nyc-footprints',
        minzoom: FOOTPRINT_FADE_START,
        layout: { visibility: currentMode === 'heat' ? 'none' : 'visible' },
        paint: {
          'fill-extrusion-color': currentTheme === 'dark' ? FOOTPRINT_COLOR_EXPR_DARK : FOOTPRINT_COLOR_EXPR_LIGHT,
          'fill-extrusion-height': ['coalesce', ['get', 'hm'], 12],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': [
            'interpolate', ['linear'], ['zoom'],
            FOOTPRINT_FADE_START, 0,
            FOOTPRINT_SOLID_ZOOM, 0.88,
          ],
          'fill-extrusion-vertical-gradient': true,
        },
      });
    }

    // Borde sutil en hover para 3D
    if (!map.getLayer('hover-footprint-line')) {
      map.addLayer({
        id: 'hover-footprint-line',
        type: 'line',
        source: 'nyc-footprints',
        minzoom: FOOTPRINTS_MIN_ZOOM,
        filter: ['==', ['get', 'bin'], hoveredFpBin || '__none__'],
        paint: {
          'line-color': '#fde047',
          'line-width': 2.5,
          'line-opacity': 0.9,
        },
      });
    }

    // Borde brillante para el edificio seleccionado en 3D
    if (!map.getLayer('selected-footprint-line')) {
      map.addLayer({
        id: 'selected-footprint-line',
        type: 'line',
        source: 'nyc-footprints',
        minzoom: FOOTPRINT_FADE_START,
        filter: ['==', ['get', 'bin'], selectedBin || '__none__'],
        paint: {
          'line-color': '#ffffff',
          'line-width': 4,
          'line-opacity': 0.96,
        },
      });
    }

    if (!map.getSource('grades')) {
      map.addSource('grades', {
        type: 'geojson',
        data: toGeoJson(currentStore),
      });
    }

    if (!map.getLayer('grades-heat')) {
      map.addLayer({
        id: 'grades-heat',
        type: 'heatmap',
        source: 'grades',
        layout: { visibility: currentMode === 'heat' ? 'visible' : 'none' },
        paint: {
          'heatmap-weight': [
            'case',
            ['>=', ['get', 's'], 0],
            ['/', ['-', 100, ['get', 's']], 100],
            0.5,
          ],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.42, 13, 0.85, 16, 1.35],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 8, 13, 17, 16, 28],
          'heatmap-opacity': 0.78,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(31,170,89,0)',
            0.25, '#1FAA59',
            0.48, '#F4C430',
            0.72, '#F28C28',
            1, '#E03131',
          ],
        },
      });
    }

    // Círculos 2D se desvanecen completamente al entrar en 3D (zoom 14.5 -> 15.15)
    // CERO choque visual entre puntos y edificios 3D!
    if (!map.getLayer('grades-circles')) {
      map.addLayer({
        id: 'grades-circles',
        type: 'circle',
        source: 'grades',
        maxzoom: 15.25,
        layout: { visibility: currentMode === 'heat' ? 'none' : 'visible' },
        paint: {
          'circle-color': GRADE_COLOR_EXPR,
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            10, 2,
            12, 3.6,
            14, 5.8,
            14.7, 6.2,
            15.2, 2.5,
          ],
          'circle-opacity': [
            'interpolate', ['linear'], ['zoom'],
            10, 0.84,
            14.4, 0.92,
            15.15, 0,
          ],
          'circle-stroke-color': [
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            '#fde047',
            '#ffffff',
          ],
          'circle-stroke-width': [
            'interpolate', ['linear'], ['zoom'],
            10, 0.35,
            13, 0.8,
            15.15, 0,
          ],
          'circle-stroke-opacity': [
            'interpolate', ['linear'], ['zoom'],
            10, currentTheme === 'dark' ? 0.58 : 0.8,
            14.4, 0.65,
            15.15, 0,
          ],
        },
      });
    }

    if (!map.getSource('selected-point')) {
      map.addSource('selected-point', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: selectedFeature ? [selectedFeature] : [] },
      });
    }

    // Halo pulsante solo visible en vista 2D (en 3D se resalta la huella real del edificio)
    if (!map.getLayer('selected-halo')) {
      map.addLayer({
        id: 'selected-halo',
        type: 'circle',
        source: 'selected-point',
        maxzoom: 15.15,
        paint: {
          'circle-radius': 18,
          'circle-color': ['coalesce', ['get', 'c'], '#38bdf8'],
          'circle-opacity': 0.32,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
    }

    if (currentFilter) {
      map.setFilter('grades-circles', currentFilter);
      if (map.getLayer('grades-heat')) map.setFilter('grades-heat', currentFilter);
    }

    bindLayerEvents();
    checkFootprints();
    if (selectedFeature) startPulse();
  }

  function startPulse() {
    if (pulseRaf || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now();
    const tick = (now) => {
      if (!selectedFeature || !map.getLayer('selected-halo') || map.getZoom() >= 15.15) {
        pulseRaf = null;
        return;
      }
      const p = ((now - t0) % 1600) / 1600;
      const rad = 14 + Math.sin(p * Math.PI) * 10;
      const op = 0.42 - Math.sin(p * Math.PI) * 0.24;
      try {
        map.setPaintProperty('selected-halo', 'circle-radius', rad);
        map.setPaintProperty('selected-halo', 'circle-opacity', op);
      } catch { /* noop */ }
      pulseRaf = requestAnimationFrame(tick);
    };
    pulseRaf = requestAnimationFrame(tick);
  }

  function stopPulse() {
    if (pulseRaf) { cancelAnimationFrame(pulseRaf); pulseRaf = null; }
  }

  function stopOrbit() {
    orbitActive = false;
    if (orbitRaf) { cancelAnimationFrame(orbitRaf); orbitRaf = null; }
  }

  function startOrbit() {
    if (orbitActive) return;
    orbitActive = true;
    const step = () => {
      if (!orbitActive) return;
      map.setBearing((map.getBearing() + 0.16) % 360);
      orbitRaf = requestAnimationFrame(step);
    };
    orbitRaf = requestAnimationFrame(step);
  }

  let eventsBound = false;
  function bindLayerEvents() {
    if (eventsBound) return;
    eventsBound = true;

    map.on('dragstart', stopOrbit);
    map.on('wheel', stopOrbit);
    map.on('touchstart', stopOrbit);

    map.on('pitchend', () => {
      onView3DChange?.(map.getPitch() >= 20);
    });

    map.on('mousemove', 'grades-circles', (e) => {
      if (map.getZoom() >= 15.05) return;
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = 'pointer';
      if (hoveredCircleId !== null && hoveredCircleId !== f.id) {
        map.setFeatureState({ source: 'grades', id: hoveredCircleId }, { hover: false });
      }
      hoveredCircleId = f.id;
      map.setFeatureState({ source: 'grades', id: hoveredCircleId }, { hover: true });

      const g = f.properties.g;
      const s = Number(f.properties.s);
      const gm = GRADE_META[g] || GRADE_META.N;
      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="neg-pop-row">
            <span class="neg-pop-grade" style="background:${gm.color};color:${gm.text}">${g}</span>
            <div>
              <strong>${escapeHtml(f.properties.label)}</strong>
              <small>${s >= 1 ? `ENERGY STAR ${s}` : gm.range}</small>
            </div>
          </div>`
        )
        .addTo(map);
    });

    map.on('mouseleave', 'grades-circles', () => {
      map.getCanvas().style.cursor = '';
      if (hoveredCircleId !== null) {
        map.setFeatureState({ source: 'grades', id: hoveredCircleId }, { hover: false });
        hoveredCircleId = null;
      }
      hoverPopup.remove();
    });

    // Hover nativo en edificios 3D
    map.on('mousemove', 'nyc-footprints', (e) => {
      if (map.getZoom() < FOOTPRINT_FADE_START) return;
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = 'pointer';
      const bin = String(f.properties.bin || '');
      if (bin !== hoveredFpBin) {
        hoveredFpBin = bin;
        if (map.getLayer('hover-footprint-line')) {
          map.setFilter('hover-footprint-line', ['==', ['get', 'bin'], hoveredFpBin || '__none__']);
        }
      }
      const g = f.properties.g;
      const s = Number(f.properties.s);
      if (g && g !== 'U') {
        const gm = GRADE_META[g] || GRADE_META.N;
        hoverPopup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="neg-pop-row">
              <span class="neg-pop-grade" style="background:${gm.color};color:${gm.text}">${g}</span>
              <div>
                <strong>${escapeHtml(f.properties.label || `BIN ${bin}`)}</strong>
                <small>${s >= 1 ? `ENERGY STAR ${s}` : gm.range}</small>
              </div>
            </div>`
          )
          .addTo(map);
      } else {
        hoverPopup.remove();
      }
    });

    map.on('mouseleave', 'nyc-footprints', () => {
      map.getCanvas().style.cursor = '';
      hoveredFpBin = '';
      if (map.getLayer('hover-footprint-line')) {
        map.setFilter('hover-footprint-line', ['==', ['get', 'bin'], '__none__']);
      }
      hoverPopup.remove();
    });

    map.on('click', (e) => {
      if (currentMode === 'heat') return;
      // Ignorar clics si el origen fue un botón de la UI encima del mapa (evita click-through al cerrar en móvil)
      if (e.originalEvent?.target && e.originalEvent.target !== map.getCanvas()) return;
      const z = map.getZoom();

      // En vista 3D (zoom >= 15), priorizamos los edificios reales extruidos para cero choque con puntos 2D
      if (z >= 15 && map.getLayer('nyc-footprints')) {
        const fps = map.queryRenderedFeatures(e.point, { layers: ['nyc-footprints'] });
        if (fps.length > 0) {
          const p = fps[0].properties;
          if (p.pid) onSelectProperty?.(String(p.pid));
          else onSelectFootprint?.(p, e.lngLat);
          return;
        }
      }

      if (map.getLayer('grades-circles')) {
        const circles = map.queryRenderedFeatures(e.point, { layers: ['grades-circles'] });
        if (circles.length > 0) {
          const pid = circles[0].properties.pid;
          if (pid) { onSelectProperty?.(String(pid)); return; }
        }
      }

      if (map.getLayer('nyc-footprints')) {
        const fps = map.queryRenderedFeatures(e.point, { layers: ['nyc-footprints'] });
        if (fps.length > 0) {
          const p = fps[0].properties;
          if (p.pid) onSelectProperty?.(String(p.pid));
          else onSelectFootprint?.(p, e.lngLat);
        }
      }
    });
  }

  function buildFilterExpression({ grades, borough, type }) {
    const clauses = ['all'];
    if (grades && grades.size > 0 && grades.size < ACTIVE_GRADES.length) {
      clauses.push(['in', ['get', 'g'], ['literal', [...grades]]]);
    }
    if (borough) clauses.push(['==', ['get', 'b'], borough]);
    if (type) clauses.push(['==', ['get', 't'], type]);
    return clauses.length > 1 ? clauses : null;
  }

  async function loadFootprints() {
    const zoom = map.getZoom();
    if (zoom < FOOTPRINT_FADE_START || currentMode === 'heat') {
      if (footprintsActive) {
        footprintsActive = false;
        setBase3dVisible(true);
        onZoomModeChange?.(false);
      }
      return;
    }

    if (!footprintsActive) {
      footprintsActive = true;
      setBase3dVisible(false);
      onZoomModeChange?.(true);
    }

    const b = map.getBounds();
    const n = Math.min(40.95, Math.ceil(b.getNorth() * 400) / 400);
    const s = Math.max(40.45, Math.floor(b.getSouth() * 400) / 400);
    const e = Math.min(-73.65, Math.ceil(b.getEast() * 400) / 400);
    const w = Math.max(-74.30, Math.floor(b.getWest() * 400) / 400);
    const key = `${n.toFixed(4)},${w.toFixed(4)},${s.toFixed(4)},${e.toFixed(4)}`;

    if (fetchedCells.has(key)) return;

    if (footprintAbort) footprintAbort.abort();
    footprintAbort = new AbortController();
    onFootprintsLoading?.(true);

    try {
      const where = `within_box(the_geom,${n},${w},${s},${e})`;
      const select = 'the_geom,bin,base_bbl,height_roof,ground_elevation,construction_year';
      const url = `${DATASETS.footprints.url}?$select=${encodeURIComponent(select)}&$where=${encodeURIComponent(where)}&$limit=3500`;
      const res = await fetch(url, { signal: footprintAbort.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const geo = await res.json();

      if (fetchedCells.size >= MAX_CACHED_CELLS) {
        fetchedCells.delete(fetchedCells.keys().next().value);
      }
      fetchedCells.set(key, true);

      // Fusionar en caché persistente en vez de borrar los edificios ya visibles
      for (const f of geo.features || []) {
        const fid = String(f.properties?.bin || f.properties?.base_bbl || '');
        if (!fid) continue;
        featureByKey.set(fid, enrichOne(f));
      }
      while (featureByKey.size > MAX_CACHED_FEATURES) {
        featureByKey.delete(featureByKey.keys().next().value);
      }
      flushFootprintsToMap();
    } catch (err) {
      if (err.name !== 'AbortError') console.warn('[footprints]', err);
    } finally {
      onFootprintsLoading?.(false);
    }
  }

  function checkFootprints() {
    clearTimeout(footprintTimer);
    footprintTimer = setTimeout(loadFootprints, 260);
  }

  function applyModeVisibility() {
    if (map.getLayer('esri-sat-layer')) {
      map.setLayoutProperty('esri-sat-layer', 'visibility', currentMode === 'sat' ? 'visible' : 'none');
    }
    if (map.getLayer('grades-heat')) {
      map.setLayoutProperty('grades-heat', 'visibility', currentMode === 'heat' ? 'visible' : 'none');
    }
    if (map.getLayer('grades-circles')) {
      map.setLayoutProperty('grades-circles', 'visibility', currentMode === 'heat' ? 'none' : 'visible');
    }
    if (map.getLayer('nyc-footprints')) {
      map.setLayoutProperty('nyc-footprints', 'visibility', currentMode === 'heat' ? 'none' : 'visible');
    }
    checkFootprints();
    map.triggerRepaint();
  }

  map.on('load', addCustomLayers);
  map.on('style.load', () => {
    if (map.isStyleLoaded()) addCustomLayers();
  });
  map.on('moveend', checkFootprints);
  map.on('zoomend', () => {
    const z = map.getZoom();
    if (z >= FOOTPRINT_FADE_START && currentMode !== 'heat' && !footprintsActive) {
      onZoomModeChange?.(true);
    } else if (z < FOOTPRINT_FADE_START && footprintsActive) {
      footprintsActive = false;
      setBase3dVisible(true);
      onZoomModeChange?.(false);
    }
    if (z < 15.15 && selectedFeature && !pulseRaf) startPulse();
  });

  return {
    map,
    applyFilter(filterState) {
      currentFilter = buildFilterExpression(filterState);
      if (map.getLayer('grades-circles')) map.setFilter('grades-circles', currentFilter);
      if (map.getLayer('grades-heat')) map.setFilter('grades-heat', currentFilter);
    },
    setStore(newStore) {
      currentStore = newStore;
      const src = map.getSource('grades');
      if (src) src.setData(toGeoJson(currentStore));
      if (featureByKey.size) {
        for (const [k, f] of featureByKey.entries()) {
          featureByKey.set(k, enrichOne(f));
        }
        flushFootprintsToMap();
      }
      if (map.getZoom() >= FOOTPRINT_FADE_START) checkFootprints();
    },
    setMode(mode) {
      if (!['points', 'heat', 'sat'].includes(mode)) return;
      currentMode = mode;
      applyModeVisibility();
    },
    setView3D(enable) {
      stopOrbit();
      if (enable) {
        map.easeTo({
          pitch: 52,
          zoom: Math.max(map.getZoom(), 15.55),
          duration: 750,
          essential: true,
        });
      } else {
        map.easeTo({ pitch: 0, bearing: 0, duration: 650, essential: true });
      }
      onView3DChange?.(enable);
    },
    isView3D: () => map.getPitch() >= 20,
    setOrbit(active) {
      if (active) startOrbit();
      else stopOrbit();
    },
    flyTo(lon, lat, { zoom = 16.3, pitch = 48 } = {}) {
      stopOrbit();
      map.flyTo({
        center: [lon, lat],
        zoom: Math.max(map.getZoom(), zoom),
        pitch,
        duration: 850,
        essential: true,
      });
    },
    flyToBorough(center, zoom) {
      stopOrbit();
      map.flyTo({ center, zoom, pitch: 0, duration: 750, essential: true });
    },
    setSelected(lon, lat, grade = 'A', bin = '') {
      selectedBin = String(bin || '').replace(/\D/g, '');
      if (map.getLayer('selected-footprint-line')) {
        map.setFilter('selected-footprint-line', ['==', ['get', 'bin'], selectedBin || '__none__']);
      }
      if (lon == null || lat == null) {
        selectedFeature = null;
        stopPulse();
      } else {
        const gm = GRADE_META[grade] || { color: '#38bdf8' };
        selectedFeature = {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: { c: gm.color },
        };
        startPulse();
      }
      const src = map.getSource('selected-point');
      if (src) {
        src.setData({ type: 'FeatureCollection', features: selectedFeature ? [selectedFeature] : [] });
      }
    },
    clearSelected() {
      selectedFeature = null;
      selectedBin = '';
      stopPulse();
      if (map.getLayer('selected-footprint-line')) {
        map.setFilter('selected-footprint-line', ['==', ['get', 'bin'], '__none__']);
      }
      const src = map.getSource('selected-point');
      if (src) src.setData({ type: 'FeatureCollection', features: [] });
    },
    setTheme(theme) {
      if (theme === currentTheme) return;
      currentTheme = theme;
      map.setStyle(MAP_STYLES[theme] || MAP_STYLES.dark);
    },
    getTheme: () => currentTheme,
  };
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
