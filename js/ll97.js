// Estimación orientativa de emisiones y multas Local Law 97
// Regla permanente 1 RCNY §103-14 (límites ESPM) y Admin Code §28-320.3.

const PENALTY_PER_TON = 268;

// Factores de emisión 2024–2029 (1 RCNY §103-14)
export const FACTORS_2024 = {
  elecKwh: 0.000288962,  // tCO2e / kWh
  gasKbtu: 0.00005311,   // tCO2e / kBtu
  oil1Kbtu: 0.00007350,  // tCO2e / kBtu (#1 est.)
  oil2Kbtu: 0.00007421,  // tCO2e / kBtu (#2)
  oil4Kbtu: 0.00007529,  // tCO2e / kBtu (#4)
  oil56Kbtu: 0.00007529, // tCO2e / kBtu (#5/#6 est.)
  dieselKbtu: 0.00007421,// tCO2e / kBtu (diésel #2)
  steamKbtu: 0.00004493, // tCO2e / kBtu (vapor de distrito 2024–2029)
};

// Factores de emisión proyectados 2030–2034 (1 RCNY §103-14)
export const FACTORS_2030 = {
  ...FACTORS_2024,
  elecKwh: 0.000145,     // Red eléctrica más limpia
  steamKbtu: 0.00004320, // Vapor Con Edison 2030–2034
};

// Límites por tipo ESPM (1 RCNY §103-14, tCO2e / ft² / año): [2024–2029, 2030–2034]
// Verificados para Office, Multifamily, Retail, Hotel, Hospital, K-12, Worship, Warehouse.
export const ESPM_LIMITS = {
  OFFICE: [0.00758, 0.002690852],
  MULTIFAMILY: [0.00675, 0.003346640],
  HOTEL: [0.00987, 0.003850668],
  RETAIL: [0.00758, 0.002104490],
  SUPERMARKET: [0.01181, 0.00403],
  SCHOOL: [0.00675, 0.002230588],
  COLLEGE: [0.00758, 0.00344],
  HOSPITAL: [0.02381, 0.007335204],
  MED_OFFICE: [0.01074, 0.00453],
  SENIOR: [0.01138, 0.00598],
  WAREHOUSE: [0.00574, 0.000883187],
  PARKING: [0.00426, 0.00110],
  MANUFACTURING: [0.00758, 0.00167],
  WORSHIP: [0.01074, 0.00087],
  RESTAURANT: [0.01074, 0.00420],
  LAB: [0.02381, 0.01193],
  ASSEMBLY: [0.01074, 0.00420],
  DORMITORY: [0.00675, 0.003346640],
};

// Mapeo de columnas de superficie por uso de LL84 a clave ESPM_LIMITS
const GFA_FIELDS = [
  ['office_gross_floor_area_ft', 'OFFICE'],
  ['multifamily_housing_gross', 'MULTIFAMILY'],
  ['hotel_gross_floor_area_ft', 'HOTEL'],
  ['retail_store_gross_floor', 'RETAIL'],
  ['k_12_school_gross_floor_area', 'SCHOOL'],
  ['hospital_general_medical', 'HOSPITAL'],
  ['medical_office_gross_floor', 'MED_OFFICE'],
  ['non_refrigerated_warehouse', 'WAREHOUSE'],
  ['worship_facility_gross_floor', 'WORSHIP'],
  ['supermarket_grocery_gross', 'SUPERMARKET'],
  ['residence_hall_dormitory', 'DORMITORY'],
  ['senior_living_community_gross', 'SENIOR'],
  ['college_university_gross', 'COLLEGE'],
  ['laboratory_gross_floor_area', 'LAB'],
  ['parking_gross_floor_area', 'PARKING'],
  ['restaurant_gross_floor_area', 'RESTAURANT'],
];

function posNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function mapTypeToGroup(primaryType) {
  const s = String(primaryType || '').toLowerCase();
  if (!s) return null;
  if (/medical office|ambulatory|urgent care|outpatient/.test(s)) return 'MED_OFFICE';
  if (/hospital/.test(s)) return 'HOSPITAL';
  if (/senior living|senior care|residential care/.test(s)) return 'SENIOR';
  if (/residence hall|dormitory/.test(s)) return 'DORMITORY';
  if (/multifamily/.test(s)) return 'MULTIFAMILY';
  if (/hotel/.test(s)) return 'HOTEL';
  if (/k-12|school/.test(s)) return 'SCHOOL';
  if (/college|university|adult education|preschool/.test(s)) return 'COLLEGE';
  if (/supermarket|grocery/.test(s)) return 'SUPERMARKET';
  if (/retail|strip mall|enclosed mall|wholesale/.test(s)) return 'RETAIL';
  if (/parking/.test(s)) return 'PARKING';
  if (/warehouse|self-storage|distribution/.test(s)) return 'WAREHOUSE';
  if (/manufacturing|industrial/.test(s)) return 'MANUFACTURING';
  if (/worship/.test(s)) return 'WORSHIP';
  if (/restaurant|food service/.test(s)) return 'RESTAURANT';
  if (/laboratory|data center/.test(s)) return 'LAB';
  if (/performing arts|museum|social|meeting hall|fitness|movie theater/.test(s)) return 'ASSEMBLY';
  if (/office|bank|financial|courthouse/.test(s)) return 'OFFICE';
  return null;
}

export function estimateLL97(ll84Row, { elecCutPct = 0, fuelCutPct = 0, steamCutPct = 0 } = {}) {
  if (!ll84Row) return null;

  const eMult = Math.max(0, 1 - elecCutPct / 100);
  const fMult = Math.max(0, 1 - fuelCutPct / 100);
  const sMult = Math.max(0, 1 - steamCutPct / 100);

  const elecKwh = (posNum(ll84Row.electricity_use_grid_purchase_1)
    || (posNum(ll84Row.electricity_use_grid_purchase) / 3.412)) * eMult;
  const gasKbtu = posNum(ll84Row.natural_gas_use_kbtu) * fMult;
  const oil1Kbtu = posNum(ll84Row.fuel_oil_1_use_kbtu) * fMult;
  const oil2Kbtu = posNum(ll84Row.fuel_oil_2_use_kbtu) * fMult;
  const oil4Kbtu = posNum(ll84Row.fuel_oil_4_use_kbtu) * fMult;
  const oil56Kbtu = posNum(ll84Row.fuel_oil_5_6_use_kbtu) * fMult;
  const dieselKbtu = posNum(ll84Row.diesel_2_use_kbtu) * fMult;
  const steamKbtu = posNum(ll84Row.district_steam_use_kbtu) * sMult;

  const hasRawEnergy =
    posNum(ll84Row.electricity_use_grid_purchase_1) > 0 ||
    posNum(ll84Row.electricity_use_grid_purchase) > 0 ||
    posNum(ll84Row.natural_gas_use_kbtu) > 0 ||
    posNum(ll84Row.fuel_oil_1_use_kbtu) > 0 ||
    posNum(ll84Row.fuel_oil_2_use_kbtu) > 0 ||
    posNum(ll84Row.fuel_oil_4_use_kbtu) > 0 ||
    posNum(ll84Row.fuel_oil_5_6_use_kbtu) > 0 ||
    posNum(ll84Row.diesel_2_use_kbtu) > 0 ||
    posNum(ll84Row.district_steam_use_kbtu) > 0;
  if (!hasRawEnergy) return null;

  const fuelEmissions =
    gasKbtu * FACTORS_2024.gasKbtu +
    oil1Kbtu * FACTORS_2024.oil1Kbtu +
    oil2Kbtu * FACTORS_2024.oil2Kbtu +
    oil4Kbtu * FACTORS_2024.oil4Kbtu +
    oil56Kbtu * FACTORS_2024.oil56Kbtu +
    dieselKbtu * FACTORS_2024.dieselKbtu;

  const emissions =
    elecKwh * FACTORS_2024.elecKwh +
    fuelEmissions +
    steamKbtu * FACTORS_2024.steamKbtu;

  const emissions2030 =
    elecKwh * FACTORS_2030.elecKwh +
    fuelEmissions +
    steamKbtu * FACTORS_2030.steamKbtu;

  // Límite ponderado por áreas de uso ESPM si existen
  let weightedArea = 0;
  let limit2024 = 0;
  let limit2030 = 0;
  const groupsUsed = new Set();

  for (const [field, grp] of GFA_FIELDS) {
    const area = posNum(ll84Row[field]);
    if (area > 0 && ESPM_LIMITS[grp]) {
      weightedArea += area;
      limit2024 += area * ESPM_LIMITS[grp][0];
      limit2030 += area * ESPM_LIMITS[grp][1];
      groupsUsed.add(grp);
    }
  }

  let method = 'weighted';
  let group = [...groupsUsed].join(' / ');

  if (weightedArea === 0) {
    const fallbackGroup = mapTypeToGroup(ll84Row.primary_property_type);
    const totalGfa = posNum(ll84Row.property_gfa_calculated) || posNum(ll84Row.property_gfa_self_reported);
    if (!fallbackGroup || !totalGfa) return null;
    limit2024 = totalGfa * ESPM_LIMITS[fallbackGroup][0];
    limit2030 = totalGfa * ESPM_LIMITS[fallbackGroup][1];
    group = fallbackGroup;
    method = 'primary';
  }

  const excess2024 = Math.max(0, emissions - limit2024);
  const excess2030 = Math.max(0, emissions2030 - limit2030);
  const maybeArt321 = groupsUsed.has('MULTIFAMILY') || groupsUsed.has('WORSHIP') || /multifamily|worship/i.test(ll84Row.primary_property_type || '');
  const greenPct = posNum(ll84Row.percent_of_electricity_that);
  const onsiteKwh = posNum(ll84Row.electricity_use_generated);

  return {
    emissions: Math.round(emissions * 10) / 10,
    emissions2030: Math.round(emissions2030 * 10) / 10,
    limit2024: Math.round(limit2024 * 10) / 10,
    limit2030: Math.round(limit2030 * 10) / 10,
    excess2024: Math.round(excess2024 * 10) / 10,
    excess2030: Math.round(excess2030 * 10) / 10,
    penalty2024: Math.round(excess2024 * PENALTY_PER_TON),
    penalty2030: Math.round(excess2030 * PENALTY_PER_TON),
    group,
    method,
    maybeArt321,
    greenPct,
    onsiteKwh,
    rule: '1 RCNY §103-14',
    mix: {
      elec: elecKwh * 3.412,
      gas: gasKbtu,
      steam: steamKbtu,
      oil: oil1Kbtu + oil2Kbtu + oil4Kbtu + oil56Kbtu + dieselKbtu,
    },
  };
}
