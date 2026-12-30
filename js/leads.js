// Motor comercial para consultores B2B: Lead Score (0–100), vencimiento LL87 por dígito de bloque
// y generador de mensaje de prospección personalizado (EN / ES).

import { FLAGS } from './config.js';
import { displayTitle, parseBblParts, primaryId } from './data.js';

export function getLl87DueInfo(bbl, gfa = null) {
  const parts = parseBblParts(primaryId(bbl, 'bbl'));
  if (!parts) return null;
  if (gfa != null && gfa > 0 && gfa < 50000) return null;

  const digit = Number(parts.block.slice(-1));
  if (!Number.isFinite(digit)) return null;

  // Ciclo 4 DOB LL87 (2023–2032): bloques terminados en 6 extendidos al 31 mar 2027
  let dueYear = 2020 + digit;
  if (dueYear < 2026) dueYear += 10;
  const extended = digit === 6;
  const urgent = digit === 6 || digit === 7;
  return {
    digit,
    dueYear,
    extended,
    urgent,
    labelEn: extended ? '2026 (ext. Mar 31, 2027)' : String(dueYear),
    labelEs: extended ? '2026 (prórr. 31 mar 2027)' : String(dueYear),
  };
}

export function computeLeadScore(info, { ll97Penalty2024 = 0, ll97Penalty2030 = 0 } = {}) {
  const flags = info.flags || 0;
  const gfa = Number(info.gfa || 0);
  const yb = Number(info.yearBuilt || 0);
  let score = 0;
  const reasons = [];

  if (info.grade === 'F' || (flags & FLAGS.BENCH_F)) {
    score += 35;
    reasons.push({ en: 'Grade F (missed LL84)', es: 'Letra F (sin envío LL84)' });
  } else if (info.grade === 'D') {
    score += 24;
    reasons.push({ en: 'Grade D efficiency', es: 'Baja eficiencia (D)' });
  } else if (info.grade === 'C') {
    score += 12;
  } else if (info.grade === 'N') {
    score += 5;
  }

  if (flags & FLAGS.LL97_VIOL) {
    score += 24;
    reasons.push({ en: 'Active LL97 violation', es: 'Infracción LL97 activa' });
  }
  if (flags & FLAGS.LABEL_VIOL) {
    score += 18;
    reasons.push({ en: 'Label not posted ($1,250)', es: 'Etiqueta no exhibida ($1,250)' });
  }
  if (flags & FLAGS.LL87_VIOL) {
    score += 16;
    reasons.push({ en: 'Active LL87 audit viol.', es: 'Infracción LL87 activa' });
  }

  if (ll97Penalty2024 > 0) {
    score += ll97Penalty2024 >= 25000 ? 18 : 10;
    reasons.push({
      en: `Est. LL97 fine $${Math.round(ll97Penalty2024).toLocaleString('en-US')}/yr`,
      es: `Multa LL97 est. $${Math.round(ll97Penalty2024).toLocaleString('en-US')}/año`,
    });
  } else if (ll97Penalty2030 >= 25000) {
    score += 10;
    reasons.push({
      en: `2030 LL97 cliff $${Math.round(ll97Penalty2030).toLocaleString('en-US')}/yr`,
      es: `Riesgo LL97 2030 $${Math.round(ll97Penalty2030).toLocaleString('en-US')}/año`,
    });
  }

  const ll87 = getLl87DueInfo(info.bbl, info.gfa);
  if (ll87?.urgent) {
    score += ll87.extended ? 12 : 8;
    reasons.push({
      en: `LL87 due ${ll87.labelEn}`,
      es: `LL87 vence ${ll87.labelEs}`,
    });
  }

  if (gfa >= 100000) score += 10;
  else if (gfa >= 50000) score += 6;
  else if (gfa >= 25000) score += 3;

  if (yb > 0 && yb < 1940) score += 6;
  else if (yb > 0 && yb < 1980) score += 4;

  const finalScore = Math.max(0, Math.min(100, score));
  const tier = finalScore >= 55 ? 'HOT' : finalScore >= 30 ? 'WARM' : 'WATCH';
  return { score: finalScore, tier, reasons, ll87 };
}

export function formatViolationTags(flags) {
  const out = [];
  if (flags & FLAGS.BENCH_F) out.push('FTF-EN-BENCH');
  if (flags & FLAGS.LABEL_VIOL) out.push('LL33-LABEL');
  if (flags & FLAGS.LL97_VIOL) out.push('LL97');
  if (flags & FLAGS.LL87_VIOL) out.push('LL87');
  return out.join('; ');
}

export function buildOutreachPitch({ info, lead, ll97 = null, ownerName = '', lang = 'en' }) {
  const bbl = primaryId(info.bbl, 'bbl');
  const title = displayTitle(info.name, info.addr);
  const greeting = ownerName ? (lang === 'es' ? `Hola equipo de ${ownerName},` : `Hi ${ownerName} team,`) : (lang === 'es' ? 'Hola,' : 'Hi,');
  const link = `${location.origin}${location.pathname}#p=${encodeURIComponent(info.pid || '')}`;

  const points = [];
  if (info.grade === 'F') {
    points.push(lang === 'es'
      ? `tiene una calificación F derivada de infracción LL84 (benchmarking pendiente)`
      : `currently carries a Grade F derived from an LL84 benchmarking violation`);
  } else if (info.score != null) {
    points.push(lang === 'es'
      ? `cuenta con calificación ${info.grade} (ENERGY STAR ${info.score}/100)`
      : `currently holds a Grade ${info.grade} (ENERGY STAR ${info.score}/100)`);
  }
  if (info.flags & FLAGS.LABEL_VIOL) {
    points.push(lang === 'es' ? `alerta activa de etiqueta LL33 no exhibida ($1,250)` : `an active LL33 label-posting violation ($1,250 fine)`);
  }
  if (ll97?.penalty2024 > 0) {
    points.push(lang === 'es'
      ? `exposición estimada LL97 de ~$${Math.round(ll97.penalty2024).toLocaleString('en-US')}/año (2024–29)`
      : `estimated LL97 exposure of ~$${Math.round(ll97.penalty2024).toLocaleString('en-US')}/yr (2024–29)`);
  } else if (ll97?.penalty2030 > 0) {
    points.push(lang === 'es'
      ? `riesgo estimado LL97 de ~$${Math.round(ll97.penalty2030).toLocaleString('en-US')}/año a partir de 2030`
      : `projected LL97 exposure of ~$${Math.round(ll97.penalty2030).toLocaleString('en-US')}/yr starting in 2030`);
  }
  if (lead?.ll87?.urgent) {
    points.push(lang === 'es'
      ? `auditoría LL87 con vencimiento ${lead.ll87.labelEs}`
      : `an LL87 Energy Audit due ${lead.ll87.labelEn}`);
  }

  const detail = points.length
    ? points.join(lang === 'es' ? ', además de ' : ', plus ')
    : (lang === 'es' ? 'es candidato para optimización energética y cumplimiento LL97' : 'may qualify for energy efficiency savings and LL97 optimization');

  if (lang === 'es') {
    return `${greeting}\n\nAl revisar registros públicos de NYC Open Data para ${title} (${info.addr}, BBL ${bbl}), noté que el edificio ${detail}.\n\nPodemos preparar sin costo un resumen ejecutivo de cumplimiento, incentivos ConEd Clean Heat / NYSERDA y cómo reducir riesgos antes del próximo ciclo. Ficha con datos oficiales: ${link}\n\n¿Tendrían 10 minutos esta semana para revisarlo?`;
  }
  return `${greeting}\n\nWhile reviewing public NYC Open Data records for ${title} (${info.addr}, BBL ${bbl}), I noticed the property ${detail}.\n\nI can share a quick complimentary compliance brief covering penalty mitigation, ConEd Clean Heat / NYSERDA incentives, and fast-payback savings. Live official profile: ${link}\n\nWould you have 10 minutes this week for a brief walkthrough?`;
}
