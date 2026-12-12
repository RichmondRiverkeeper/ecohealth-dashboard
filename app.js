/* Richmond River — Ecological Health Grades (interactive report card)
 *
 * Data files (edit these, not the code):
 *   data/report_card.csv       built by scripts/build_report_card.py
 *   data/catchment_grades.csv  catchment grades per season (season, catchment, grade, note)
 *   data/flow.json             written by scripts/fetch_flow.py
 *   data/subcatchments.geojson optional catchment boundaries (property "name")
 */

const CONFIG = {
  center: [-28.75, 153.1],
  zoom: 9,
  files: {
    reportCard: 'data/report_card.csv',
    catchment: 'data/catchment_grades.csv',
    flow: 'data/flow.json',
    boundaries: 'data/subcatchments.geojson',
  },
  playIntervalMs: 1800,
  // Catchment cards: order and which side of the map they sit on.
  catchments: [
    { name: 'Upper Richmond River', side: 'left' },
    { name: 'Iron Pot Creek', side: 'left' },
    { name: 'Bungawalbin Creek', side: 'left' },
    { name: "Wilson's River", side: 'right' },
    { name: 'North Creek', side: 'right' },
    { name: 'Lower Richmond River', side: 'right' },
  ],
  // Indicator columns, in report card order.
  indicators: [
    { name: 'Riparian', icon: 'riparian', label: 'Riparian' },
    { name: 'Macroinvertebrates', icon: 'macro', label: 'Macroinvertebrates' },
    { name: 'Water quality', icon: 'water', label: 'Water quality' },
  ],
  gradePoints: { A: 5, B: 4, C: 3, D: 2, E: 1 },
  bands: {
    good: { label: 'Good', colour: '#5f7f3a', text: '#fff' },
    fair: { label: 'Fair', colour: '#f4ea1c', text: '#222' },
    poor: { label: 'Poor', colour: '#e5a12a', text: '#222' },
    vpoor: { label: 'Very Poor', colour: '#c8281e', text: '#fff' },
    none: { label: 'No site grade', colour: '#a7afb3', text: '#fff' },
  },
  lineColours: { Overall: '#1e1e1e', Riparian: '#6f8f8b', Macroinvertebrates: '#b08a4f', 'Water quality': '#5b7fb0' },
};

const state = {
  rows: [],
  sites: new Map(),          // site_id -> site
  catchGrades: {},           // season -> catchment -> {grade, note}
  seasons: [],
  season: null,
  colourBy: 'Overall',
  flow: { gauges: [] },
  markers: new Map(),
  openSite: null,
  playTimer: null,
  charts: {},
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- grades ---------- */

// Band for a grade, following the report card's grading system:
// A+ to B Good, B- to C Fair, C- to D Poor, D- to E Very Poor.
function band(grade) {
  if (!grade) return 'none';
  const g = grade.trim().toUpperCase();
  const L = g.charAt(0);
  const minus = g.endsWith('-');
  if (L === 'A') return 'good';
  if (L === 'B') return minus ? 'fair' : 'good';
  if (L === 'C') return minus ? 'poor' : 'fair';
  if (L === 'D') return minus ? 'vpoor' : 'poor';
  if (L === 'E' || L === 'F') return 'vpoor';
  return 'none';
}

function points(grade) {
  const p = CONFIG.gradePoints[(grade || '').trim().charAt(0).toUpperCase()];
  return p === undefined ? null : p;
}

function scoreToGrade(score) {
  const n = Math.max(1, Math.min(5, Math.floor(score)));
  return Object.keys(CONFIG.gradePoints).find((k) => CONFIG.gradePoints[k] === n);
}

function seasonKey(s) {
  const year = Number((s.match(/\d{4}/) || [0])[0]);
  const order = { summer: 0.1, autumn: 0.3, winter: 0.5, spring: 0.8 };
  const name = (s.match(/summer|autumn|winter|spring/i) || [''])[0].toLowerCase();
  return year + (order[name] || 0);
}

function findRow(siteId, season, indicator) {
  return state.rows.find((r) => r.site_id === siteId && r.season === season && r.indicator === indicator);
}

function siteHasData(siteId, season) {
  return state.rows.some((r) => r.site_id === siteId && r.season === season);
}

// Catchment grade: from catchment_grades.csv, otherwise worked out from site Overall scores.
function catchmentGrade(catchment, season) {
  const listed = state.catchGrades[season] && state.catchGrades[season][catchment];
  if (listed && listed.grade) return { grade: listed.grade, note: listed.note, calc: false };
  const scores = state.rows
    .filter((r) => r.season === season && r.indicator === 'Overall' &&
      (catchment === 'Overall' || state.sites.get(r.site_id).subcatchment === catchment))
    .map((r) => parseFloat(r.score))
    .filter(Number.isFinite);
  if (!scores.length) return null;
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { grade: scoreToGrade(mean), note: `Worked out from ${scores.length} site scores (mean ${mean.toFixed(2)})`, calc: true };
}

function previousGrade(catchment, season) {
  const i = state.seasons.indexOf(season);
  if (i <= 0) return null;
  const g = catchmentGrade(catchment, state.seasons[i - 1]);
  return g ? g.grade : null;
}

/* ---------- drawing helpers ---------- */

function badgeSvg(grade, prev) {
  const big = grade || '–';
  const fs = big.length > 1 ? 19 : 23;
  return `<svg viewBox="0 0 64 80" role="img" aria-label="Grade ${esc(big)}${prev ? `, previous ${esc(prev)}` : ''}">
    <path d="M32 3C26 14 8 33 8 51a24 24 0 0 0 48 0C56 33 38 14 32 3z" fill="#e8f0f6" stroke="#b7cadb" stroke-width="2"/>
    <circle cx="32" cy="51" r="20" fill="#e9a320" stroke="#fff" stroke-width="2"/>
    <text x="32" y="${prev ? 55 : 59}" text-anchor="middle" font-family="Open Sans, sans-serif" font-weight="700" font-size="${fs}" fill="#1e1e1e">${esc(big)}</text>
    ${prev ? `<text x="32" y="66" text-anchor="middle" font-family="Open Sans, sans-serif" font-weight="600" font-size="8" fill="#1e1e1e">${esc(prev)}</text>` : ''}
  </svg>`;
}

function icon(name, sm) {
  return `<svg class="icon ic-${name}${sm ? ' sm' : ''}"><use href="#i-${name}"/></svg>`;
}

function siteBand(siteId, season, indicator) {
  const r = findRow(siteId, season, indicator || 'Overall');
  return band(r && r.grade);
}

function numChip(site, b) {
  return `<span class="num band-${b}-bg">${esc(site.no)}</span>`;
}

/* ---------- data ---------- */

function loadCsv(url) {
  return new Promise((resolve, reject) => {
    Papa.parse(url, {
      download: true, header: true, skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: (res) => resolve(res.data), error: reject,
    });
  });
}

async function loadJson(url) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function loadData() {
  const [rows, grades, flow] = await Promise.all([
    loadCsv(CONFIG.files.reportCard),
    loadCsv(CONFIG.files.catchment).catch(() => []),
    loadJson(CONFIG.files.flow),
  ]);

  state.rows = rows
    .map((r) => ({ ...r, site_id: (r.site_id || '').trim(), season: (r.season || '').trim(),
      indicator: (r.indicator || '').trim(), grade: (r.grade || '').trim() }))
    .filter((r) => r.site_id && r.season && r.indicator);

  state.rows.forEach((r) => {
    if (state.sites.has(r.site_id)) return;
    state.sites.set(r.site_id, {
      id: r.site_id, no: r.site_no || '', name: r.site_name || r.site_id,
      subcatchment: r.subcatchment || '', lat: parseFloat(r.lat), lon: parseFloat(r.lon),
      gauge_id: (r.gauge_id || '').trim(),
    });
  });

  grades.forEach((g) => {
    const s = (g.season || '').trim();
    const c = (g.catchment || '').trim();
    if (!s || !c) return;
    (state.catchGrades[s] = state.catchGrades[s] || {})[c] = { grade: (g.grade || '').trim(), note: (g.note || '').trim() };
  });

  state.seasons = [...new Set(state.rows.map((r) => r.season))].sort((a, b) => seasonKey(a) - seasonKey(b));
  state.flow = flow && Array.isArray(flow.gauges) ? flow : { gauges: [] };
}

/* ---------- map ---------- */

let map, baseLayers, boundaryLayer;

function initMap() {
  map = L.map('map', { zoomSnap: 0.25 }).setView(CONFIG.center, CONFIG.zoom);
  baseLayers = {
    topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17, attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)' }),
    sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 18, attribution: 'Imagery © Esri' }),
    light: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap contributors © CARTO' }),
  };
  baseLayers.topo.addTo(map);

  const bounds = [];
  state.sites.forEach((site) => {
    if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) return;
    const m = L.marker([site.lat, site.lon], { icon: pinIcon(site, 'none'), riseOnHover: true }).addTo(map);
    m.bindTooltip('', { direction: 'top', offset: [0, -14] });
    m.on('click', () => openSite(site.id));
    state.markers.set(site.id, m);
    bounds.push([site.lat, site.lon]);
  });
  if (bounds.length > 1) map.fitBounds(bounds, { padding: [30, 30] });

  // Optional catchment boundaries.
  loadJson(CONFIG.files.boundaries).then((gj) => {
    if (!gj) return;
    boundaryLayer = L.geoJSON(gj, {
      style: { color: '#111', weight: 2, fill: false },
      interactive: false,
    }).addTo(map);
    boundaryLayer.bringToBack();
  });
}

function pinIcon(site, b) {
  const c = CONFIG.bands[b];
  return L.divIcon({
    className: '',
    html: `<div class="pin" style="background:${c.colour};color:${c.text}">${esc(site.no)}</div>`,
    iconSize: [28, 28], iconAnchor: [14, 14],
  });
}

function updateMarkers() {
  state.markers.forEach((m, siteId) => {
    const site = state.sites.get(siteId);
    const r = findRow(siteId, state.season, state.colourBy);
    const has = siteHasData(siteId, state.season);
    m.setIcon(pinIcon(site, band(r && r.grade)));
    m.setOpacity(has ? 1 : 0.45);
    m.setTooltipContent(`${esc(site.subcatchment)} ${esc(site.no)}: ${esc(site.name)}<br>${esc(state.colourBy)}: ${r && r.grade ? esc(r.grade) : 'no data'}`);
    if (state.openSite === siteId) setPinClass(siteId, 'sel', true);
  });
}

function setPinClass(siteId, cls, on) {
  const m = state.markers.get(siteId);
  const el = m && m.getElement() && m.getElement().querySelector('.pin');
  if (el) el.classList.toggle(cls, on);
}

function highlightCatchment(name, on) {
  state.markers.forEach((m, id) => {
    const inC = state.sites.get(id).subcatchment === name;
    setPinClass(id, 'hl', on && inC);
    setPinClass(id, 'dim', on && !inC);
  });
}

function renderLegend() {
  $('legend').innerHTML = ['good', 'fair', 'poor', 'vpoor', 'none']
    .map((b) => `<span><i style="background:${CONFIG.bands[b].colour}"></i>${CONFIG.bands[b].label}</span>`)
    .join('') + `<span class="muted">Faded pins: not sampled this season</span>`;
}

/* ---------- catchment cards ---------- */

function renderCards() {
  const left = [], right = [];
  CONFIG.catchments.forEach((c) => {
    const html = cardHtml(c.name);
    if (html) (c.side === 'left' ? left : right).push(html);
  });
  $('col-left').innerHTML = left.join('');
  $('col-right').innerHTML = right.join('');

  document.querySelectorAll('.cc').forEach((card) => {
    const name = card.dataset.catchment;
    card.onmouseenter = () => { card.classList.add('hl'); highlightCatchment(name, true); };
    card.onmouseleave = () => { card.classList.remove('hl'); highlightCatchment(name, false); };
  });
  document.querySelectorAll('.cc tbody tr').forEach((tr) => {
    tr.onclick = () => openSite(tr.dataset.site, true);
    tr.onmouseenter = () => setPinClass(tr.dataset.site, 'sel', true);
    tr.onmouseleave = () => { if (state.openSite !== tr.dataset.site) setPinClass(tr.dataset.site, 'sel', false); };
  });
}

function cardHtml(name) {
  const sites = [...state.sites.values()]
    .filter((s) => s.subcatchment === name && siteHasData(s.id, state.season))
    .sort((a, b) => Number(a.no) - Number(b.no));
  const g = catchmentGrade(name, state.season);
  if (!sites.length && !g) return '';

  const prev = previousGrade(name, state.season);
  const head = `<tr><th></th>${CONFIG.indicators.map((i) => `<th title="${esc(i.label)}">${icon(i.icon, true)}</th>`).join('')}</tr>`;
  const body = sites.map((s) => {
    const cells = CONFIG.indicators.map((i) => {
      const r = findRow(s.id, state.season, i.name);
      return `<td>${r && r.grade ? esc(r.grade) : 'NA'}</td>`;
    }).join('');
    const sel = state.openSite === s.id ? ' class="sel"' : '';
    return `<tr data-site="${esc(s.id)}"${sel}><td><span class="site">${numChip(s, siteBand(s.id, state.season))}${esc(s.name)}</span></td>${cells}</tr>`;
  }).join('');

  const notes = [];
  if (g && g.note) notes.push(g.calc ? `Catchment grade ${g.note.charAt(0).toLowerCase()}${g.note.slice(1)}.` : `${g.note}.`);
  if (!sites.length) notes.push('No site data for this season in this dashboard.');

  return `<article class="cc" data-catchment="${esc(name)}">
    <h3>${esc(name)}${!sites.length ? '*' : ''}</h3>
    <div class="badge-wrap">${badgeSvg(g && g.grade, prev)}</div>
    <div class="cc-body">
      ${sites.length ? `<table><thead>${head}</thead><tbody>${body}</tbody></table>` : ''}
      ${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
    </div>
  </article>`;
}

function renderOverall() {
  const g = catchmentGrade('Overall', state.season);
  $('overall-badge').innerHTML = badgeSvg(g && g.grade, previousGrade('Overall', state.season));
  $('overall-season').textContent = state.season;
  $('overall-note').textContent = g && g.note ? g.note : '';
}

/* ---------- site panel ---------- */

function openSite(siteId, pan) {
  if (state.openSite && state.openSite !== siteId) setPinClass(state.openSite, 'sel', false);
  state.openSite = siteId;
  setPinClass(siteId, 'sel', true);
  document.querySelectorAll('.cc tbody tr').forEach((tr) => tr.classList.toggle('sel', tr.dataset.site === siteId));

  const site = state.sites.get(siteId);
  if (pan && Number.isFinite(site.lat)) map.panTo([site.lat, site.lon]);
  $('site-panel').hidden = false;
  $('panel-title').textContent = `${site.no}. ${site.name}`;
  $('panel-sub').textContent = [site.subcatchment, state.season].filter(Boolean).join(' · ');

  const o = findRow(siteId, state.season, 'Overall');
  const ob = band(o && o.grade);
  const cells = [
    `<div class="overall-cell"><div class="g" style="background:${CONFIG.bands[ob].colour};color:${CONFIG.bands[ob].text}">${o ? esc(o.grade) : '–'}</div>Site grade${o && o.raw_score ? `<div class="raw">${esc(o.raw_score)} / 5</div>` : ''}</div>`,
    ...CONFIG.indicators.map((i) => {
      const r = findRow(siteId, state.season, i.name);
      const raw = r && r.raw_score ? `<div class="raw">${esc(r.raw_score)} ${esc(r.raw_unit)}</div>` : '';
      return `<div>${icon(i.icon, true)}<div class="g">${r && r.grade ? esc(r.grade) : 'NA'}</div>${raw}</div>`;
    }),
  ];
  $('panel-grades').innerHTML = cells.join('');

  const names = ['Overall', ...CONFIG.indicators.map((i) => i.name)];
  drawChart('site', $('site-chart'), {
    type: 'line',
    data: {
      labels: state.seasons,
      datasets: names.map((n) => ({
        label: n === 'Overall' ? 'Site grade' : n,
        data: state.seasons.map((s) => {
          const r = findRow(siteId, s, n);
          if (!r) return null;
          const v = parseFloat(r.score);
          return Number.isFinite(v) ? v : points(r.grade);
        }),
        borderColor: CONFIG.lineColours[n], backgroundColor: CONFIG.lineColours[n],
        borderWidth: n === 'Overall' ? 3 : 1.5, tension: 0.2, spanGaps: true,
      })),
    },
    options: {
      scales: { y: { min: 1, max: 5, ticks: { stepSize: 1, callback: (v) => scoreToGrade(v) } } },
      plugins: { legend: { labels: { boxWidth: 10, font: { size: 10 } } } },
    },
  });

  const gauge = gaugeForSite(site);
  if (gauge && gauge.series && gauge.series.length) {
    $('panel-flow').hidden = false;
    $('panel-gauge').textContent = `${gauge.name} (${gauge.id})`;
    drawFlowChart('siteFlow', $('site-flow-chart'), gauge, 365, true);
  } else {
    $('panel-flow').hidden = true;
  }
}

function closeSite() {
  if (state.openSite) setPinClass(state.openSite, 'sel', false);
  state.openSite = null;
  $('site-panel').hidden = true;
  document.querySelectorAll('.cc tbody tr.sel').forEach((tr) => tr.classList.remove('sel'));
}

/* ---------- flow ---------- */

function gaugeForSite(site) {
  const g = state.flow.gauges;
  if (!g.length) return null;
  if (site.gauge_id) {
    const match = g.find((x) => String(x.id) === site.gauge_id);
    if (match) return match;
  }
  if (!Number.isFinite(site.lat)) return null;
  let best = null, bestD = Infinity;
  g.forEach((x) => {
    const d = (x.lat - site.lat) ** 2 + (x.lon - site.lon) ** 2;
    if (d < bestD) { bestD = d; best = x; }
  });
  return best;
}

function drawFlowChart(key, canvas, gauge, days, compact) {
  let pts = gauge.series.map(([t, v]) => ({ x: Date.parse(t), y: v }));
  if (days > 0 && pts.length) {
    const end = pts[pts.length - 1].x;
    pts = pts.filter((p) => p.x >= end - days * 86400000);
  }
  drawChart(key, canvas, {
    type: 'line',
    data: { datasets: [{
      label: `${gauge.variable || 'Discharge'} (${gauge.unit || ''})`, data: pts,
      borderColor: '#5b7fb0', backgroundColor: 'rgba(91,127,176,.18)', fill: true, pointRadius: 0, borderWidth: 1.5,
    }] },
    options: {
      parsing: false,
      plugins: { legend: { display: !compact } },
      scales: {
        x: { type: 'time', time: { unit: days && days <= 90 ? 'day' : 'month' } },
        y: { beginAtZero: true, title: { display: !compact, text: gauge.unit || '' } },
      },
    },
  });
}

function initFlowTab() {
  const sel = $('gauge');
  if (!state.flow.gauges.length) {
    $('flow-updated').textContent = 'No flow data yet. Run the "Update flow data" workflow in GitHub, or scripts/fetch_flow.py.';
    sel.disabled = true;
    return;
  }
  sel.innerHTML = state.flow.gauges.map((g) => `<option value="${esc(g.id)}">${esc(g.name)} (${esc(g.id)})</option>`).join('');
  const render = () => {
    const g = state.flow.gauges.find((x) => String(x.id) === sel.value);
    const n = g.series.length;
    $('flow-updated').textContent = n
      ? `Updated ${state.flow.updated || 'unknown'} · latest reading ${g.series[n - 1][0].slice(0, 10)} · source WaterNSW`
      : 'No readings for this gauge.';
    if (n) drawFlowChart('flow', $('flow-chart'), g, Number($('period').value), false);
  };
  sel.onchange = render;
  $('period').onchange = render;
  render();
}

function drawChart(key, canvas, config) {
  if (state.charts[key]) state.charts[key].destroy();
  config.options = { responsive: true, maintainAspectRatio: false, animation: false, ...config.options };
  state.charts[key] = new Chart(canvas, config);
}

/* ---------- controls ---------- */

function setSeason(s) {
  state.season = s;
  $('season').value = s;
  refresh();
}

function refresh() {
  updateMarkers();
  renderCards();
  renderOverall();
  if (state.openSite) openSite(state.openSite);
}

function stopPlay() {
  clearInterval(state.playTimer);
  state.playTimer = null;
  $('play').textContent = '▶ Play';
}

function initControls() {
  $('season').innerHTML = state.seasons.map((s) => `<option>${esc(s)}</option>`).join('');
  $('indicator').innerHTML = [['Overall', 'Site grade'], ...CONFIG.indicators.map((i) => [i.name, i.label])]
    .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  state.season = state.seasons[state.seasons.length - 1];
  $('season').value = state.season;
  $('key-badge').innerHTML = badgeSvg('C-', 'C');

  $('season').onchange = (e) => { stopPlay(); setSeason(e.target.value); };
  $('indicator').onchange = (e) => { state.colourBy = e.target.value; updateMarkers(); };
  $('basemap').onchange = (e) => {
    Object.values(baseLayers).forEach((l) => map.removeLayer(l));
    baseLayers[e.target.value].addTo(map);
  };

  $('play').onclick = () => {
    if (state.playTimer) return stopPlay();
    $('play').textContent = '❚❚ Pause';
    let i = -1;
    const step = () => {
      i += 1;
      if (i >= state.seasons.length) return stopPlay();
      setSeason(state.seasons[i]);
    };
    step();
    state.playTimer = setInterval(step, CONFIG.playIntervalMs);
  };

  $('panel-close').onclick = closeSite;

  document.querySelectorAll('.tabs button').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${btn.dataset.tab}`));
      if (btn.dataset.tab === 'card') map.invalidateSize();
    };
  });
}

/* ---------- start ---------- */

(async function main() {
  try {
    await loadData();
  } catch (e) {
    document.querySelector('#tab-card .board').textContent = 'Could not load data/report_card.csv. Check the file is there.';
    console.error(e);
    return;
  }
  initMap();
  initControls();
  renderLegend();
  refresh();
  initFlowTab();
})();
