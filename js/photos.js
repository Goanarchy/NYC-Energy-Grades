// Galería hero 100% real (cero placeholders genéricos):
// Wikidata P18 -> Wikimedia Commons (filtrado estricto) -> Vista aérea Esri nítida (DPR-aware) con contorno real -> Street View interactivo.

import { ESRI_TILE_URL, GRADE_META, I18N, OFFICIAL_LINKS } from './config.js';

function lngLatToWorldPx(lon, lat, z) {
  const scale = 256 * (2 ** z);
  const x = ((lon + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return [x, y];
}

function loadTile(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function renderAerialDataUrl(lat, lon, { footprint = null, grade = 'N', width = 900, height = 560, zoom = 18 } = {}) {
  if (lat == null || lon == null) return null;
  const dpr = Math.min(2, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1);
  const cw = Math.round(width * dpr);
  const ch = Math.round(height * dpr);
  const [cx, cy] = lngLatToWorldPx(lon, lat, zoom);
  const centerTileX = Math.floor(cx / 256);
  const centerTileY = Math.floor(cy / 256);

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  const tasks = [];
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      const tx = centerTileX + dx;
      const ty = centerTileY + dy;
      const drawX = Math.round(width / 2 + (tx * 256 - cx));
      const drawY = Math.round(height / 2 + (ty * 256 - cy));
      if (drawX > width || drawY > height || drawX + 256 < 0 || drawY + 256 < 0) continue;
      const url = ESRI_TILE_URL.replace('{z}', zoom).replace('{y}', ty).replace('{x}', tx);
      tasks.push(
        loadTile(url).then((img) => {
          if (!img) return;
          ctx.drawImage(img, drawX, drawY, 256, 256);
        })
      );
    }
  }
  await Promise.all(tasks);

  const color = (GRADE_META[grade] || GRADE_META.N).color;
  const geom = footprint?.geometry;
  if (geom) {
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : geom.type === 'Polygon' ? [geom.coordinates] : [];
    ctx.save();
    ctx.fillStyle = `${color}38`;
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    for (const poly of polys) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lng, lt], idx) => {
          const [wx, wy] = lngLatToWorldPx(lng, lt, zoom);
          const px = width / 2 + (wx - cx);
          const py = height / 2 + (wy - cy);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, 13, 0, Math.PI * 2);
    ctx.fillStyle = `${color}66`;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  try {
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    return null;
  }
}

export function buildSlides({ wikidata = null, commons = [], aerialUrl = null, lat = null, lon = null, lang = 'es' }) {
  const t = I18N[lang] || I18N.es;
  const slides = [];
  const seen = new Set();

  if (wikidata?.image) {
    slides.push({
      kind: 'image',
      src: wikidata.image,
      caption: wikidata.label || 'Wikidata',
      credit: lang === 'es' ? 'Wikidata · Foto real' : 'Wikidata · Real photo',
      link: wikidata.imagePage || null,
    });
    seen.add(wikidata.image.split('?')[0]);
  }

  for (const c of commons || []) {
    const key = (c.url || '').split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    slides.push({
      kind: 'image',
      src: c.url,
      caption: c.title || t.photoNearbyNote,
      credit: `${c.artist ? `${c.artist} · ` : ''}${c.license || 'CC'}`,
      link: c.pageUrl,
    });
  }

  if (aerialUrl) {
    slides.push({
      kind: 'image',
      src: aerialUrl,
      caption: t.aerialCaption,
      credit: lang === 'es' ? 'Esri Satélite · Huella real' : 'Esri Satellite · Real footprint',
      link: null,
    });
  }

  if (lat != null && lon != null) {
    slides.push({
      kind: 'streetview',
      src: OFFICIAL_LINKS.streetViewEmbed(lat, lon),
      caption: t.streetViewCaption,
      credit: 'Google Street View',
      link: OFFICIAL_LINKS.streetView(lat, lon),
    });
  }

  return slides;
}

export function mountGallery(container, slides, { onOpenLightbox, getLang } = {}) {
  if (!container) return { update() {}, destroy() {} };
  let idx = 0;
  let dragStartX = null;

  function lang() {
    return (typeof getLang === 'function' ? getLang() : 'es') || 'es';
  }

  function render() {
    if (!slides.length) {
      container.innerHTML = `<div class="neg-gallery-empty neg-skeleton"></div>`;
      return;
    }
    const isEs = lang() === 'es';
    const s = slides[idx];
    const mediaHtml = s.kind === 'streetview'
      ? `<iframe class="neg-gal-iframe" src="${s.src}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen title="Google Street View"></iframe>`
      : `<img class="neg-gal-img" src="${s.src}" alt="${escAttr(s.caption)}" decoding="async">`;

    const dotsHtml = slides.length > 1
      ? `<div class="neg-gal-dots">${slides.map((_, i) => `<button class="neg-gal-dot ${i === idx ? 'active' : ''}" data-gdot="${i}" aria-label="${isEs ? `Foto ${i + 1}` : `Photo ${i + 1}`}"></button>`).join('')}</div>`
      : '';

    const navHtml = slides.length > 1
      ? `<button class="neg-gal-nav prev" data-gnav="-1" aria-label="${isEs ? 'Anterior' : 'Previous'}">‹</button>
         <button class="neg-gal-nav next" data-gnav="1" aria-label="${isEs ? 'Siguiente' : 'Next'}">›</button>`
      : '';

    container.innerHTML = `
      <div class="neg-gal-stage">${mediaHtml}</div>
      ${navHtml}
      <div class="neg-gal-meta">
        <span class="neg-gal-counter">${idx + 1}/${slides.length}</span>
        ${s.credit ? `<span class="neg-gal-credit">${s.link ? `<a href="${s.link}" target="_blank" rel="noopener">${escAttr(s.credit)}</a>` : escAttr(s.credit)}</span>` : ''}
      </div>
      ${dotsHtml}
    `;

    container.querySelectorAll('[data-gnav]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        idx = (idx + Number(b.dataset.gnav) + slides.length) % slides.length;
        render();
      });
    });
    container.querySelectorAll('[data-gdot]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        idx = Number(b.dataset.gdot);
        render();
      });
    });

    const img = container.querySelector('.neg-gal-img');
    if (img) {
      img.addEventListener('click', () => onOpenLightbox?.(slides, idx));
      img.addEventListener('error', () => {
        // Nunca dejar icono roto: quitar la imagen fallida y avanzar a la siguiente real
        if (slides.length > 1) {
          slides.splice(idx, 1);
          if (idx >= slides.length) idx = 0;
          render();
        }
      }, { once: true });
    }
  }

  const onDown = (e) => { dragStartX = e.clientX; };
  const onUp = (e) => {
    if (dragStartX == null || slides.length < 2) return;
    const dx = e.clientX - dragStartX;
    dragStartX = null;
    if (Math.abs(dx) > 42) {
      idx = (idx + (dx < 0 ? 1 : -1) + slides.length) % slides.length;
      render();
    }
  };
  container.addEventListener('pointerdown', onDown);
  container.addEventListener('pointerup', onUp);

  render();

  return {
    update(newSlides) {
      const oldLen = slides.length;
      const oldKind = slides[idx]?.kind;
      slides = newSlides;
      if (idx >= slides.length) idx = 0;
      if (oldLen <= 2 && slides.length > oldLen && oldKind !== 'streetview') {
        idx = 0;
      }
      render();
    },
    getCurrent: () => ({ slides, idx }),
    destroy() {
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointerup', onUp);
    },
  };
}

function escAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
