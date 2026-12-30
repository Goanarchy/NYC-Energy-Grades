# NYC Energy Grades — Interactive Building Efficiency & LL97 Intelligence Map

[![Live Web App](https://img.shields.io/badge/Live%20Web%20App-GitHub%20Pages-0F2C59?style=for-the-badge)](https://goanarchy.github.io/NYC-Energy-Grades/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Buildings](https://img.shields.io/badge/NYC%20Buildings-46%2C255%20Unique-1FAA59)](#official-public-data-sources)
[![Daily Update](https://img.shields.io/badge/Auto%20Update-GitHub%20Actions-0ea5e9)](#automatic-daily-updates)
[![Bilingual](https://img.shields.io/badge/Language-EN%20%7C%20ES-a855f7)](#features)

> **Open-Data B2B Intelligence Tool:** Zero-backend, bilingual (**EN / ES**) interactive 3D map covering **46,255 deduplicated New York City buildings** (including **554 real Grade `F` non-filers** derived from DOB violations), real photos, LL97 penalty modeling under **1 RCNY §103-14**, ownership & ACRIS deed trails, compliance violations, and HPD residential contacts.

> **Live Demo (GitHub Pages):** https://goanarchy.github.io/NYC-Energy-Grades/

---

## Screenshots & Feature Tour

![NYC Energy Grades — Full 46,255 Building Overview Map](./docs/screenshots/01-nyc-overview-map.png)

| Building Profile, Real Photo & Lead Brief | Hot Leads Ranking & LL87 '26/'27 Filter |
| :---: | :---: |
| ![Empire State Building Profile & Real Photo](./docs/screenshots/03-building-profile-esb.png) | ![Hot Leads & LL87 '26/'27 Filter Drawer](./docs/screenshots/02-hot-leads-ll87.png) |
| *Real Wikidata photo, LPC/Green Power chips, animated gauge, Lead Score, CRM status & recreated 2026 label.* | *Opportunity scoring (`HOT/WARM/WATCH`), LL87 tax-block deadline filter (4,497 buildings), & CRM CSV export.* |

| Interactive LL97 Penalty Simulator (`1 RCNY §103-14`) | Seamless 3D Midtown Buildings |
| :---: | :---: |
| ![LL97 Interactive Penalty Simulator](./docs/screenshots/04-ll97-energy-simulator.png) | ![Midtown Manhattan 3D Extruded Buildings](./docs/screenshots/05-midtown-3d-buildings.png) |
| *Live electrification sliders projecting 2024–29 & 2030–34 savings (`$71,848/yr` / `$359,240` over 10 yrs).* | *Smooth 2D→3D crossfade with persistent spatial caching and zero clashing dots.* |

<div align="center">
  <img src="./docs/screenshots/06-pixel-9-pro-xl-mobile.png" alt="Pixel 9 Pro XL Mobile View" width="320" />
  <br />
  <em>Tuned for Google Pixel 9 Pro XL (448×997 CSS, 3× DPR, Display P3, 100dvh, safe-area insets & draggable 3-snap bottom sheet).</em>
</div>

---

## Features

- **Seamless 2D → 3D Map Engine (MapLibre GL JS):**
  - Smooth zoom crossfade between 2D grade dots (`A–F/N`) and **3D extruded NYC building footprints** (`5zhs-2jue`) with persistent spatial caching (zero flicker while panning) and a 1-tap **2D / 3D toggle**.
  - Three map modes: **Points**, **Heat** (inefficiency heatmap), and **Satellite** (Esri World Imagery), plus smooth 3D **Orbit** mode.
- **Omnibox Search (Local + NYC GeoSearch):**
  - Instant search by building name, address, **BBL** (10-digit), **BIN** (7-digit), or ZIP code, plus **Favorites** and **Recent** shortcuts.
- **Real Building Photo Gallery (Zero Generic Placeholders):**
  - Prioritizes **Wikidata (`P6082` BIN + coordinate fallback)** → **Wikimedia Commons** (strictly filtered nearby photos) → **DPR-aware Esri satellite aerial with the building's exact footprint polygon** → **live Google Street View iframe** (keyless, lazy-loaded) + fullscreen **Lightbox**.
- **Dynamic 7-Tab Building Profile:**
  - **Overview:** Animated ENERGY STAR gauge, recreated downloadable **PNG label**, goal meter (*points to next grade*), peer percentile (same property type & cycle), dynamic chips (`LPC Landmark`, `100% Green Power`, `Solar`, `Label Violation`, `Grade F`), and DOF market value.
  - **Energy:** Monthly electricity/gas chart (`Jan–Dec` / `Ene–Dic`, 2022–2025), energy mix donut, national median comparisons, **1 RCNY §103-14 LL97 estimator** (`2024–29` & `2030–34`), **Article 321** eligibility notice, and an **interactive LL97 savings simulator** with live sliders.
  - **Building:** Wikipedia summary, LPC architecture/landmark records (architect, style, original developer), PLUTO tax lot fields, and DOB building systems (elevators, cooling towers, boilers).
  - **Owner & Contact:** PLUTO owner, DOF valuation, latest DOB NOW filing (cleaning DOB placeholders like `"PR"`), **HPD residential contacts**, **ACRIS deeds/mortgages** (buyer, seller, amount, direct document link), plus **Copy all contacts** and **Download vCard (`.vcf`)**.
  - **Compliance:** Local Law traffic lights (`LL84`, `LL33`, `LL87`, `LL97`), active DOB safety energy violations, DOB/ECB violation counts, **open HPD violations (A/B/C)**, and **311 complaints (last 12 months)**.
  - **History & Sources:** Historical ENERGY STAR bars (`2022–2025`), official DOB 2022 grade, vertical building timeline, and live `rowsUpdatedAt` dates for all 19 datasets.
- **Consultant Lead Intelligence (Zero Clutter):**
  - **Commercial Lead Score (`0–100` · `HOT / WARM / WATCH`):** combines Grade `F`/`D`, active `LL97`/`LL33`/`LL87` violations, building size, age, and **LL87 tax-block due year** (including DOB's Cycle 4 extension for blocks ending in `6` → **March 31, 2027**!).
  - **Opportunity Filters & CRM CSV Export:** filter `Hot`, `Label Viol.`, `LL97`, and `LL87 '26/'27` inside the Ranking drawer and export enriched CSV files with `lead_score`, `lead_tier`, `ll87_due_year`, `active_violations`, and CRM notes.
  - **Owner Portfolio Lookup:** 1-click live PLUTO cross-reference revealing other NYC buildings owned by the same LLC/entity.
  - **1-Click Outreach Pitch (`EN / ES`):** copies a personalized cold email / WhatsApp message packed with the building's real metrics, violations, and live profile link.
  - **Local CRM Pipeline:** tag buildings (`New · Contacted · Proposal · Won · Skip`) and save private call notes directly in `localStorage`.
- **Side-by-Side Comparator, Ranking & CSV Export:**
  - Compare up to **3 buildings** with aerial footprint thumbnails, filter `Best / Worst`, inspect grade distribution stats, and export filtered results to **UTF-8 CSV** (Excel-ready).
- **Mobile & Pixel 9 Pro XL Tuned:**
  - Uses `100dvh`, `env(safe-area-inset-*)`, `Display P3` wide-gamut accents, `44px+` touch targets, `overscroll-behavior: contain`, subtle haptics (`Vibration API`), draggable 3-snap bottom sheet, PWA `manifest.webmanifest`, and crisp 2x DPR aerial canvas.
- **Instant Bilingual Switch (`EN ↔ ES`):**
  - Switches the entire interface — including open building profiles, charts, tooltips, dates, and `aria-label`s — instantly with zero reload.
- **Keyboard Shortcuts:** `/` Search · `Esc` Close modal/profile/drawer · `←`/`→` Switch tab · `F` Favorite · `C` Compare · `?` Help.

---

## Official Public Data Sources (19 Keyless APIs)

| Category | Dataset / API | ID / Endpoint |
|---|---|---|
| Energy & Benchmarking | LL84 Disclosure (2022–Present) | `5zyy-y8am` |
| Monthly Usage | LL84 Monthly Data (Calendar Year) | `fvp3-gcb2` |
| Official 2022 Grades | DOB Sustainability Compliance Map: LL33 | `355w-xvp2` |
| Energy Violations & Grade `F` | DOB Safety Violations (`FTF-EN-BENCH`, `FTP-EN-EGRDE*`, `*LL97*`, `FTF-EN-EARCX`) | `855j-jady` |
| Violations & 311 | DOB (`3h2n-5cm9`), ECB (`6bgk-3dad`), HPD (`wvxf-dwi5`), 311 (`erm2-nwe9`) | NYC Open Data |
| Ownership & Valuation | PLUTO (`64uk-42ks`), DOF Valuation (`8y4t-faws`), DOB NOW Filings (`w9ak-ipjd`) | NYC Open Data |
| Deeds & Mortgages | ACRIS Legals (`8h5j-fqxa`), Master (`bnx9-e6tj`), Parties (`636b-3b5g`) | NYC Open Data |
| Residential Contacts | HPD Registrations (`tesw-yqqr`) & Contacts (`feu5-w2e2`) | NYC Open Data |
| Architecture & Systems | LPC Landmarks (`gpmc-yuvp`), Footprints (`5zhs-2jue`), Elevators (`e5aq-a4j2`), Cooling Towers (`y4fw-iqfr`), Boilers (`52dp-yji6`) | NYC Open Data |
| Imagery & Context | Wikidata (`P6082`), Wikimedia Commons, Wikipedia Summary, Esri World Imagery, Google Street View embed | Public APIs |
| Geocoding & Basemap | NYC GeoSearch v2, OpenFreeMap (`dark` / `positron`) | Public APIs |

---

## Automatic Daily Updates

1. **GitHub Actions (`.github/workflows/update-data.yml`):** runs `node tools/build-data.mjs` daily at `10:15 UTC`, deduplicates superseded `property_id` filings, decodes HTML entities, derives real `F` rows from `FTF-EN-BENCH`, compacts the snapshot (`~1.97 MB` gzip / `7.27 MB` raw), and commits updated `data/` files automatically.
2. **Client-Side Freshness Check:** on load, checks `rowsUpdatedAt` from `5zyy-y8am`. If the snapshot is older than 24 hours or newer source data exists, it rebuilds live in IndexedDB. Users can also trigger a manual refresh (`↻`).

---

## Run Locally

```bash
git clone https://github.com/Goanarchy/NYC-Energy-Grades.git
cd NYC-Energy-Grades
python -m http.server 8765
```

Open `http://localhost:8765` in your browser. To regenerate the snapshot manually:

```bash
node tools/build-data.mjs
```

---

## Transparent Limitations

- **LL97 Estimates:** Computed from LL84 usage and `1 RCNY §103-14` (`$268/tCO₂e` excess, 2030 steam `0.00004320`). They are indicative estimates, not legal DOB filings.
- **Grade `F`:** Derived from `FTF-EN-BENCH` violations in DOB Safety Violations (`855j-jady`) for buildings absent from the latest LL84 cycle.
- **Rating Label Image:** A faithful visual recreation from official data. Official printable lobby PDFs are only downloadable by owners inside DOB NOW.
- **Phone Numbers & Emails:** NYC Open Data does not publish owner phone numbers or email addresses. Only official names, corporations, and business addresses are displayed.

## License

MIT License — see [LICENSE](./LICENSE).
