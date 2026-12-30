// Recreación fiel en SVG de la calcomanía oficial LL33 / LL95 y exportación a PNG.

import { GRADE_META, I18N } from './config.js';
import { displayTitle, primaryId } from './data.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(str, max = 38) {
  const s = String(str ?? '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function renderLabelSvg(info, lang = 'es') {
  const t = I18N[lang] || I18N.es;
  const grade = (info.grade || 'N').toUpperCase();
  const meta = GRADE_META[grade] || GRADE_META.N;
  const score = info.score;
  const year = info.labelYear || (new Date().getFullYear());
  const dataYear = year - 1;
  const title = truncate(displayTitle(info.name, info.addr), 25);
  const addr = truncate(info.addr || '—', 29);
  const bbl = primaryId(info.bbl, 'bbl') || '—';
  const bin = primaryId(info.bin, 'bin') || '';
  const borough = info.borough || 'NYC';

  // Posición del indicador en la barra 1–100
  const markerX = score != null
    ? Math.round(28 + ((Math.max(1, Math.min(100, score)) - 1) / 99) * 324)
    : null;

  const badgeText = lang === 'es' ? 'RECREACIÓN · OFICIAL' : 'RECREATION · OFFICIAL';
  const scoreLabel = score != null ? `${score}` : 'N/A';
  const subTitle = lang === 'es'
    ? `Datos CY${dataYear} · LL33 / LL95`
    : `CY${dataYear} data · LL33 / LL95`;
  const rangeText = lang === 'es' ? meta.range : (meta.rangeEn || meta.range);

  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 380 288" width="380" height="288" role="img" aria-label="${esc(t.gradeWord)} ${esc(grade)}">
  <defs>
    <linearGradient id="lblBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#f3f5f8"/>
    </linearGradient>
    <clipPath id="lblClip">
      <rect x="0" y="0" width="380" height="288" rx="14"/>
    </clipPath>
    <clipPath id="lblRightClip">
      <rect x="164" y="74" width="192" height="124" rx="12"/>
    </clipPath>
  </defs>
  <g clip-path="url(#lblClip)">
    <rect x="0" y="0" width="380" height="288" fill="url(#lblBg)"/>

    <!-- Encabezado oficial -->
    <rect x="0" y="0" width="380" height="58" fill="#101828"/>
    <text x="20" y="25" fill="#98a2b3" font-family="Inter, Arial, sans-serif" font-size="8.6" font-weight="700" letter-spacing="0.9">NYC · ENERGY EFFICIENCY RATING</text>
    <text x="20" y="46" fill="#ffffff" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="800">${esc(year)} Energy Label</text>
    <rect x="242" y="16" width="118" height="22" rx="11" fill="#1f2937" stroke="#374151" stroke-width="1"/>
    <text x="301" y="30.5" text-anchor="middle" fill="#e5e7eb" font-family="Inter, Arial, sans-serif" font-size="7.4" font-weight="700" letter-spacing="0.45">${esc(badgeText)}</text>

    <!-- Bloque central: Letra + Score -->
    <rect x="20" y="72" width="128" height="128" rx="14" fill="${meta.color}"/>
    <text x="84" y="162" text-anchor="middle" fill="${meta.text}" font-family="Inter, Arial, sans-serif" font-size="92" font-weight="900">${esc(grade)}</text>
    <text x="84" y="185" text-anchor="middle" fill="${meta.text}" opacity="0.88" font-family="Inter, Arial, sans-serif" font-size="10.5" font-weight="700" letter-spacing="0.8">${esc(t.gradeWord.toUpperCase())} · ${esc(rangeText)}</text>

    <rect x="162" y="72" width="198" height="128" rx="14" fill="#ffffff" stroke="#e4e7ec" stroke-width="1.5"/>
    <g clip-path="url(#lblRightClip)">
      <text x="178" y="96" fill="#475467" font-family="Inter, Arial, sans-serif" font-size="10" font-weight="700" letter-spacing="0.6">ENERGY STAR® SCORE</text>
      <text x="178" y="143" fill="#101828" font-family="Inter, Arial, sans-serif" font-size="50" font-weight="900">${esc(scoreLabel)}</text>
      <text x="${score != null ? (score === 100 ? 276 : score >= 10 ? 248 : 220) : 272}" y="138" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="600">${score != null ? '/ 100' : ''}</text>
      <text x="178" y="165" fill="#344054" font-family="Inter, Arial, sans-serif" font-size="10.5" font-weight="600">${esc(title)}</text>
      <text x="178" y="182" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="9.5">${esc(addr)}</text>
    </g>

    <!-- Escala visual D - C - B - A -->
    <g transform="translate(28, 212)">
      <rect x="0" y="6" width="175" height="9" rx="4.5" fill="#F28C28"/>
      <rect x="176" y="6" width="49" height="9" fill="#F4C430"/>
      <rect x="226" y="6" width="49" height="9" fill="#7BC043"/>
      <rect x="276" y="6" width="48" height="9" rx="4.5" fill="#1FAA59"/>
      <text x="87" y="27" text-anchor="middle" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="8.5" font-weight="700">D (1–54)</text>
      <text x="200" y="27" text-anchor="middle" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="8.5" font-weight="700">C (55–69)</text>
      <text x="250" y="27" text-anchor="middle" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="8.5" font-weight="700">B (70–84)</text>
      <text x="300" y="27" text-anchor="middle" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="8.5" font-weight="700">A (85+)</text>
    </g>
    ${markerX != null ? `
    <g transform="translate(${markerX}, 212)">
      <polygon points="0,4 -6,-5 6,-5" fill="#101828"/>
      <line x1="0" y1="4" x2="0" y2="17" stroke="#101828" stroke-width="2.5" stroke-linecap="round"/>
    </g>` : ''}

    <!-- Pie de etiqueta -->
    <line x1="20" y1="250" x2="360" y2="250" stroke="#d0d5dd" stroke-width="1"/>
    <text x="20" y="268" fill="#344054" font-family="Inter, Arial, sans-serif" font-size="9.5" font-weight="700">BBL ${esc(bbl)}${bin ? ` · BIN ${esc(bin)}` : ''} · ${esc(borough)}</text>
    <text x="360" y="268" text-anchor="end" fill="#667085" font-family="Inter, Arial, sans-serif" font-size="9" font-weight="600">${esc(subTitle)}</text>

    <rect x="0" y="0" width="380" height="288" rx="14" fill="none" stroke="#d0d5dd" stroke-width="2"/>
  </g>
</svg>`.trim();
}

export async function downloadLabelPng(info, lang = 'es') {
  const svgStr = renderLabelSvg(info, lang);
  const scale = 3;
  const width = 380 * scale;
  const height = 288 * scale;

  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) throw new Error('No se pudo generar el PNG');

    const safeBbl = primaryId(info.bbl, 'bbl') || info.pid || 'nyc';
    const fileName = `nyc-energy-label-${safeBbl}-${info.grade || 'N'}-${info.labelYear || 2026}.png`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(pngBlob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } finally {
    URL.revokeObjectURL(url);
  }
}
