/* Bonn & Köln Apartment Map — plain JS, no build step.
 *
 * Data:     data/pois.json (OSM via Overpass, refreshed weekly by GitHub Actions)
 *           data/stations.json (direct trains from GTFS, refreshed weekly)
 *           data/gym_prices.json (hand-curated)
 * Services (called from the browser, all free / no key):
 *           Photon (komoot)           – address search
 *           Valhalla (FOSSGIS)        – walking areas, walking/bike times
 *           Transitous (MOTIS)        – public-transport journeys
 */
"use strict";

const CFG = {
  center: [50.722, 7.11],
  bbox: { s: 50.62, w: 6.78, n: 51.09, e: 7.25 }, // Bonn + Köln (same as the data scripts)
  photon: "https://photon.komoot.io/api/",
  valhalla: "https://valhalla1.openstreetmap.de",
  transitous: "https://api.transitous.org/api/v5/plan",
  overpass: ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"],
  analysisVersion: 9,
};

// Two search areas. Apartments are judged by the region they are in: in Bonn the key station is
// one with direct trains to Köln, in Köln one with direct trains to Bonn (where work is).
const REGIONS = {
  bonn: { name: "Bonn", center: [50.722, 7.11], other: "Köln", mainKeys: ["koeln", "koeln_deutz"], heat: { s: 50.655, w: 7.025, n: 50.775, e: 7.205 } },
  koeln: { name: "Köln", center: [50.938, 6.958], other: "Bonn", mainKeys: ["bonn"], heat: { s: 50.87, w: 6.84, n: 51.03, e: 7.1 } },
};
const regionAt = (lat) => (lat >= 50.85 ? "koeln" : "bonn");
// The direct-train entry that matters for a station: to the other city.
function mainDirect(s, region = regionAt(s.lat)) {
  const d = s.direct || {};
  for (const k of REGIONS[region].mainKeys) if (d[k]) return d[k];
  return null;
}

const DEFAULT_SETTINGS = {
  workName: "DHL Consulting",
  workAddr: "Fritz-Erler-Straße 5, 53113 Bonn",
  workLat: 50.7155811,
  workLon: 7.1264088,
  arrive: "09:00",
  weights: { discounter: 3, gym: 2, station: 2, commute: 2, pharmacy: 0 },
};

// Category definitions. good/bad = walking minutes for full / zero score.
const CATS = {
  discounter: { label: "Discounters", one: "Discounter", sub: "Aldi, Lidl, Penny, Netto, Norma", icon: "🛒", color: "--c-discounter", on: true, good: 5, bad: 20 },
  gym: { label: "Gyms", one: "Gym", icon: "🏋️", color: "--c-gym", on: true, good: 5, bad: 25 },
  station: { label: "Train stations", one: "Train station", sub: "RE/RB/S-Bahn/ICE", icon: "🚆", color: "--c-station", on: true, good: 8, bad: 30 },
  supermarket: { label: "Other supermarkets", one: "Supermarket", sub: "Rewe, Edeka, Kaufland…", icon: "🛍️", color: "--c-supermarket", on: false, good: 5, bad: 20 },
  tram: { label: "Stadtbahn / tram stops", one: "Stadtbahn stop", icon: "🚊", color: "--c-tram", on: false },
  pharmacy: { label: "Pharmacies", one: "Pharmacy", icon: "💊", color: "--c-pharmacy", on: false, good: 5, bad: 20 },
  bakery: { label: "Bakeries", one: "Bakery", icon: "🥐", color: "--c-bakery", on: false },
  doctor: { label: "Family doctors", one: "Family doctor (GP)", sub: "Allgemeinmedizin", icon: "🩺", color: "--c-doctor", on: false },
  park: { label: "Parks", one: "Park", icon: "🌳", color: "--c-park", on: false },
  parcel: { label: "Packstation & post", one: "Parcel / post", sub: "DHL Packstation, post offices", icon: "📦", color: "--c-parcel", on: false },
  kiosk: { label: "Kiosks", one: "Kiosk", sub: "late-night Büdchen", icon: "🏪", color: "--c-kiosk", on: false },
};
const EXTRA_CATS = ["bakery", "doctor", "park", "parcel", "kiosk"];
const SCORE_KEYS = {
  discounter: { label: "Discounter", good: 5, bad: 20 },
  gym: { label: "Gym", good: 5, bad: 25 },
  station: { label: "Station → Köln / Bonn", good: 8, bad: 30 },
  commute: { label: "Commute", good: 15, bad: 50 },
  pharmacy: { label: "Pharmacy", good: 5, bad: 20 },
};

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
function haversine(aLat, aLon, bLat, bLon) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const fmtMin = (s) => (s == null ? "–" : `${Math.max(1, Math.round(s / 60))} min`);
const fmtDist = (m) => (m == null ? "" : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const eur = (n) => {
  if (n == null || n === "") return "";
  const v = Number(n);
  return `${v.toLocaleString("de-DE", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })} €`;
};
function grade(min, good, bad) {
  if (min == null) return "bad";
  return min <= good ? "good" : min <= (good + bad) / 2 ? "ok" : "bad";
}
function partScore(min, good, bad) {
  if (min == null) return 0;
  return Math.max(0, Math.min(1, (bad - min) / (bad - good)));
}
function toast(msg, ms = 3500) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
async function getJSON(url, opts = {}, timeout = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} ${r.statusText} (${new URL(url, location.href).host})`);
    return await r.json();
  } finally { clearTimeout(timer); }
}
const postJSON = (url, body, timeout) =>
  getJSON(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, timeout);

// Links for a place: Google Maps (shows reviews/ratings), website, OSM.
function googleLink(p) {
  const q = p.address ? `${p.name}, ${p.address}` : `${p.name} ${p.lat},${p.lon}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

// Local time in Europe/Berlin as ISO string with offset, for the next weekday (Tue) at hh:mm.
function nextWeekdayISO(hhmm, weekday = 2) {
  const now = new Date();
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== weekday) d.setDate(d.getDate() + 1); // default: next Tuesday
  const date = d.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }); // YYYY-MM-DD
  const probe = new Date(`${date}T12:00:00Z`);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "longOffset" })
    .formatToParts(probe).find((p) => p.type === "timeZoneName").value.replace("GMT", "") || "+00:00";
  return { iso: `${date}T${hhmm}:00${off}`, date };
}
// GTFS times can exceed 24:00 ("25:10" = 01:10 the next morning)
const gtfsTime = (t) => { if (!t) return "–"; const [h, m] = t.split(":").map(Number); return `${String(h % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
// Encoded polyline (Google format) with the given precision → [[lat, lon], …]
function decodePolyline(str, precision = 6) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, res = 0, b;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    out.push([+(lat / f).toFixed(5), +(lon / f).toFixed(5)]);
  }
  return out;
}
// Douglas-Peucker, to keep stored routes small
function simplifyLine(pts, tol = 0.00004) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [y1, x1] = pts[a], [y2, x2] = pts[b];
    const dx = x2 - x1, dy = y2 - y1, n = Math.hypot(dx, dy) || 1e-12;
    let best = 0, idx = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * (pts[i][1] - x1) - dx * (pts[i][0] - y1)) / n; if (d > best) { best = d; idx = i; } }
    if (idx >= 0 && best > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const hhmmBerlin = (iso) => new Date(iso).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });

// ---------- state ----------
let settings = { ...DEFAULT_SETTINGS, ...store.get("settings", {}) };
settings.weights = { ...DEFAULT_SETTINGS.weights, ...(settings.weights || {}) };
let apts = store.get("apartments", []);
let selectedId = null;
// An address you only look at: analysed like an apartment but not saved (id PREVIEW, never in `apts`).
const PREVIEW = "preview";
let preview = null;
const getApt = (id) => (id === PREVIEW ? preview : apts.find((x) => x.id === id));
const curApt = () => (selectedId ? getApt(selectedId) : null);
let picking = false;
const DATA = { pois: {}, stations: [], gymPrices: [], poisMeta: null, stationsMeta: null };

// ---------- map ----------
const savedView = store.get("mapView", null);
const map = L.map("map", { zoomControl: true, preferCanvas: true })
  .setView(savedView ? [savedView.lat, savedView.lon] : CFG.center, savedView?.zoom || 13);
map.on("moveend", () => { const c = map.getCenter(); store.set("mapView", { lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5), zoom: map.getZoom() }); });
// Jump between the two search areas
const regionSwitch = L.control({ position: "topright" });
regionSwitch.onAdd = () => {
  const d = L.DomUtil.create("div", "region-switch");
  d.innerHTML = Object.entries(REGIONS).map(([k, R]) => `<button type="button" data-region="${k}">${R.name}</button>`).join("");
  L.DomEvent.disableClickPropagation(d);
  d.addEventListener("click", (e) => {
    const k = e.target.dataset.region;
    if (k) map.setView(REGIONS[k].center, 13);
  });
  return d;
};
regionSwitch.addTo(map);
const markRegion = () => { const k = regionAt(map.getCenter().lat); document.querySelectorAll(".region-switch button").forEach((b) => b.classList.toggle("on", b.dataset.region === k)); };
map.on("moveend", markRegion);
markRegion();
// Layers button + panel (the panel's markup is in index.html)
const layerCtl = L.control({ position: "topright" });
layerCtl.onAdd = () => {
  const d = L.DomUtil.create("div", "layer-ctl");
  d.innerHTML = `<button type="button" class="layer-btn" aria-controls="layer-panel" aria-expanded="false" title="Map layers: places, heatmap, transport lines">
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5-10-5Zm-7.6 9L2 13.2l10 5 10-5-2.4-1.2L12 15.8 4.4 12Zm0 4L2 17.2l10 5 10-5-2.4-1.2L12 19.8 4.4 16Z" fill="currentColor"/></svg>
    <span>Layers</span></button>`;
  d.appendChild($("#layer-panel"));
  L.DomEvent.disableClickPropagation(d);
  L.DomEvent.disableScrollPropagation(d);
  return d;
};
layerCtl.addTo(map);
function fitLayerPanel() {
  const p = $("#layer-panel");
  if (p.hidden) return;
  const top = p.getBoundingClientRect().top - map.getContainer().getBoundingClientRect().top;
  p.style.maxHeight = `${Math.max(160, map.getSize().y - top - 12)}px`;
}
function openLayerPanel(open) {
  $("#layer-panel").hidden = !open;
  $(".layer-btn").hidden = open;
  $(".layer-btn").setAttribute("aria-expanded", open);
  store.set("layersPanel", open);
  fitLayerPanel();
  if (open) $("#layer-close").focus(); else $(".layer-btn").focus({ preventScroll: true });
}
$(".layer-btn").addEventListener("click", () => openLayerPanel(true));
$("#layer-close").addEventListener("click", () => openLayerPanel(false));
map.on("resize", fitLayerPanel);
if (store.get("layersPanel", false) && !matchMedia("(max-width: 760px)").matches) { $("#layer-panel").hidden = false; $(".layer-btn").hidden = true; }

// Base map: the OSM standard map, faded (CSS filter) so our markers stand out, or in full colour
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, className: "base-tiles",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
function setBasemap(k) {
  if (k !== "osm") k = "light";
  map.getContainer().classList.toggle("calm", k === "light");
  store.set("basemap", k);
  document.querySelectorAll("#basemap-switch button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.base === k));
}
setBasemap(store.get("basemap", "light"));
$("#basemap-switch").addEventListener("click", (e) => { if (e.target.dataset.base) setBasemap(e.target.dataset.base); });
// on a phone the attribution is one line; tap to read it all
map.attributionControl.getContainer().addEventListener("click", (e) => { if (e.target.tagName !== "A") e.currentTarget.classList.toggle("open"); });
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
map.attributionControl.addAttribution('Routing <a href="https://valhalla1.openstreetmap.de">FOSSGIS Valhalla</a> · Transit <a href="https://transitous.org">Transitous</a>');

const layers = {};
const isoLayer = L.layerGroup().addTo(map);
const highlightLayer = L.layerGroup().addTo(map);
map.createPane("route");
map.getPane("route").style.zIndex = 450; // above lines and walking areas, below markers
const routeLayer = L.layerGroup().addTo(map);
let routeShownFor = null; // apartment id whose commute is drawn
const aptLayer = L.layerGroup().addTo(map);
let workMarker = null;

function poiPopup(cat, p) {
  const c = CATS[cat];
  let h = `<div class="pop"><div class="pop-cat">${c.icon} ${esc(c.one)}</div><div class="pop-title">${esc(p.name)}</div>`;
  if (p.address) h += `<div class="small muted">${esc(p.address)}</div>`;
  if (p.hours) h += `<div class="small">🕑 ${esc(p.hours)}</div>`;
  if (p.late) h += `<div class="small"><span class="pill">🌙 Open late (22:00+)</span></div>`;
  if (cat === "parcel") h += `<div class="small muted">${p.kind === "locker" ? "Parcel locker" : "Post office / parcel shop"}</div>`;
  if (p.studio) h += `<div class="small"><span class="pill">Studio / specialised</span></div>`;
  if (p.women) h += `<div class="small"><span class="pill">Women only</span></div>`;
  if (p.price) {
    const pr = p.price;
    h += `<div class="pop-price"><b>${eur(pr.monthly_eur)}/month</b>`;
    const extra = [pr.joining_fee_eur != null ? `${eur(pr.joining_fee_eur)} joining fee` : "", pr.min_term_months ? `${pr.min_term_months} months min. term` : ""].filter(Boolean).join(" · ");
    if (extra) h += `<div class="small">${esc(extra)}</div>`;
    if (pr.note) h += `<div class="small muted">${esc(pr.note)}</div>`;
    h += `<div class="small muted">Approx. ${esc(pr.checked || "")}${pr.source ? ` · <a href="${esc(pr.source)}" target="_blank" rel="noopener">source</a>` : ""}, verify on website</div></div>`;
  } else if (cat === "gym") {
    h += `<div class="pop-price small muted">No price on file. Check the website, or add the chain to data/gym_prices.json.</div>`;
  }
  if (cat === "station") {
    h += `<div class="small" style="margin-top:4px">${p.lines.map((l) => `<span class="pill">${esc(l)}</span>`).join("")}</div>`;
    const d = p.direct || {};
    const rows = ["bonn", "koeln", "koeln_deutz", "duesseldorf", "airport"].filter((k) => d[k]);
    if (rows.length) {
      h += `<table style="margin-top:6px"><tr><th>Direct to</th><th>trains/day</th><th>fastest</th><th>first–last</th></tr>`;
      for (const k of rows) h += `<tr><td>${esc(d[k].label)}</td><td>${d[k].trips_per_day}</td><td>${d[k].fastest_min} min</td><td>${esc(d[k].first)}–${esc(d[k].last)}</td></tr>`;
      h += `</table>`;
      h += `<table style="margin-top:6px"><tr><th>Weekend / night</th><th>Sat</th><th>Sun</th><th>last back (Mon–Thu / Fri / Sat)</th></tr>`;
      for (const k of rows) {
        const b = d[k].back || {};
        h += `<tr><td>${esc(d[k].label)}</td><td>${d[k].sat?.trips ?? "–"}</td><td>${d[k].sun?.trips ?? "–"}</td>
          <td>${gtfsTime(b.wd?.last)} / ${gtfsTime(b.fri?.last)} / ${gtfsTime(b.sat?.last)}</td></tr>`;
      }
      h += `</table>`;
    } else h += `<div class="small muted" style="margin-top:4px">No direct trains to Köln, Bonn or Düsseldorf.</div>`;
    h += `<div class="small muted">${regionalOnly() ? "Regional trains only (RE/RB/S-Bahn)" : "Direct regional + long-distance trains"}. Weekday = Tuesday; "last back" = last direct train from there to this station (night trains included).</div>`;
  }
  const links = [];
  if (p.website) links.push(`<a href="${esc(p.website)}" target="_blank" rel="noopener">Website</a>`);
  links.push(`<a href="${googleLink(p)}" target="_blank" rel="noopener">Google Maps / reviews</a>`);
  if (p.osm) links.push(`<a href="${esc(p.osm)}" target="_blank" rel="noopener">OSM</a>`);
  if (cat === "station") links.push(`<a href="https://www.bahn.de/buchung/fahrplan/suche#sts=true&so=${encodeURIComponent(p.name)}" target="_blank" rel="noopener">DB timetable</a>`);
  h += `<div class="pop-links small">${links.join("")}</div>`;
  return h + "</div>";
}

// ---------- filters (gyms, discounter chains) ----------
const CHAINS = ["aldi", "lidl", "penny", "netto", "norma"];
const STUDIO_RX = /yoga|pilates|personal|boxing|box\b|thai|kick|reha|rücken|physio|tanz|dance|\bems\b|ems-|körperformen|crossfit|mbsr|kampf|judo|karate|stunt|namalia|miriya|butterfly|kopfk|visio-?life|beat ?81|pole|barre|cryo/i;
const WOMEN_RX = /frauen|ladies|donna|women|lady/i;
let filters = { gymStudios: false, gymPricedOnly: false, gymMaxPrice: null, chains: Object.fromEntries(CHAINS.map((c) => [c, true])), ...store.get("filters", {}) };
function chainOf(p) {
  const m = `${p.brand || ""} ${p.name}`.toLowerCase().match(/aldi|lidl|penny|netto|norma/);
  return m ? m[0] : null;
}
function passes(cat, p) {
  if (cat === "gym") {
    if (!filters.gymStudios && p.studio) return false;
    if (filters.gymPricedOnly && !p.price) return false;
    if (filters.gymMaxPrice && (!p.price || p.price.monthly_eur > filters.gymMaxPrice)) return false;
  }
  if (cat === "discounter") {
    const c = chainOf(p);
    if (c && !filters.chains[c]) return false;
  }
  return true;
}
function poisOf(cat) {
  const list = cat === "station" ? DATA.stations : DATA.pois[cat] || [];
  return list.filter((p) => passes(cat, p));
}
function filtersKey() { return JSON.stringify([filters.gymStudios, filters.gymPricedOnly, filters.gymMaxPrice, CHAINS.filter((c) => filters.chains[c])]); }
function setFilters(patch) {
  filters = { ...filters, ...patch };
  store.set("filters", filters);
  for (const cat of ["gym", "discounter"]) rebuildMarkers(cat);
  renderApts();
  renderHeat();
  if (selectedId) selectApt(selectedId, { keepView: true }); else analyzeRest();
}

function rebuildMarkers(cat) {
  const c = CATS[cat];
  const g = layers[cat] || (layers[cat] = L.layerGroup());
  g.clearLayers();
  const list = poisOf(cat);
  for (const p of list) {
    let m;
    if (cat === "station") {
      const major = !!mainDirect(p);
      m = L.circleMarker([p.lat, p.lon], {
        radius: major ? 9 : 6, color: "#fff", weight: 2, fillColor: cssVar(c.color), fillOpacity: major ? 1 : 0.6,
      });
      m.bindTooltip(p.name, { permanent: true, direction: "right", offset: [8, 0], className: "station-label" });
    } else {
      m = L.circleMarker([p.lat, p.lon], {
        radius: cat === "tram" ? 4 : 6, color: "#fff", weight: 1.5, fillColor: cssVar(c.color), fillOpacity: 0.95,
      });
      m.bindTooltip(esc(p.name), { direction: "top", offset: [0, -6] });
    }
    m.bindPopup(() => poiPopup(cat, p), { maxWidth: 320 });
    g.addLayer(m);
  }
  const cnt = document.querySelector(`.check[data-cat="${cat}"] .count`);
  if (cnt) cnt.textContent = list.length;
  if (cat === "station") updateStationLabels();
  scaleMarkers(cat);
}
// Zoomed out, hundreds of shop/gym dots hide everything else: draw them smaller.
let markerScale = null;
function scaleMarkers(only) {
  const z = map.getZoom();
  const f = z >= 14 ? 1 : z >= 13 ? 0.8 : z >= 12 ? 0.6 : 0.45;
  if (!only && f === markerScale) return;
  markerScale = f;
  for (const [cat, g] of Object.entries(layers)) {
    if (only && cat !== only) continue;
    g.eachLayer((m) => {
      if (!m.setRadius) return;
      m.options.baseR ??= m.options.radius;
      m.setRadius(Math.max(2.5, m.options.baseR * (cat === "station" ? Math.max(f, 0.7) : f)));
      if (cat !== "station") m.setStyle({ weight: f < 0.7 ? 0.5 : 1.5 });
    });
  }
}
map.on("zoomend", () => scaleMarkers());

function filterControls(cat) {
  const div = document.createElement("div");
  div.className = "subfilters";
  if (cat === "gym") {
    div.innerHTML = `
      <label class="check small"><input type="checkbox" data-f="gymStudios" ${filters.gymStudios ? "checked" : ""}> Include studios (yoga, EMS, boxing, personal training, rehab)</label>
      <label class="check small"><input type="checkbox" data-f="gymPricedOnly" ${filters.gymPricedOnly ? "checked" : ""}> Only gyms with a known price</label>
      <label class="check small">Max. price <input type="number" min="0" step="5" class="tiny" data-f="gymMaxPrice" value="${filters.gymMaxPrice ?? ""}" placeholder="any"> €/month</label>`;
    div.addEventListener("change", (e) => {
      const f = e.target.dataset.f;
      if (!f) return;
      if (f === "gymMaxPrice") setFilters({ gymMaxPrice: e.target.value ? Number(e.target.value) : null });
      else setFilters({ [f]: e.target.checked });
    });
  } else if (cat === "discounter") {
    div.innerHTML = `<div class="chips">${CHAINS.map((ch) =>
      `<button type="button" class="chip${filters.chains[ch] ? " on" : ""}" data-chain="${ch}">${ch[0].toUpperCase() + ch.slice(1)}</button>`).join("")}</div>`;
    div.addEventListener("click", (e) => {
      const ch = e.target.dataset.chain;
      if (!ch) return;
      const next = { ...filters.chains, [ch]: !filters.chains[ch] };
      if (!CHAINS.some((x) => next[x])) { toast("Keep at least one chain selected."); return; }
      e.target.classList.toggle("on", next[ch]);
      setFilters({ chains: next });
    });
  }
  return div;
}

function buildLayers() {
  const box = $("#layers");
  box.innerHTML = "";
  const savedOn = store.get("layersOn", null);
  for (const [cat, c] of Object.entries(CATS)) {
    rebuildMarkers(cat);
    const g = layers[cat];
    const on = savedOn && cat in savedOn ? !!savedOn[cat] : c.on;
    if (on) g.addTo(map);
    const lab = document.createElement("label");
    lab.className = "check";
    lab.dataset.cat = cat;
    lab.innerHTML = `<input type="checkbox" ${on ? "checked" : ""}><span class="dot" style="background:${cssVar(c.color)}"></span>
      <span>${esc(c.label)}${c.sub ? ` <span class="muted small">${esc(c.sub)}</span>` : ""}</span><span class="count">${poisOf(cat).length}</span>`;
    lab.querySelector("input").addEventListener("change", (e) => {
      e.target.checked ? g.addTo(map) : map.removeLayer(g);
      const state = store.get("layersOn", {}) || {};
      for (const k of Object.keys(CATS)) state[k] = map.hasLayer(layers[k]);
      store.set("layersOn", state);
    });
    box.appendChild(lab);
    if (cat === "gym" || cat === "discounter") box.appendChild(filterControls(cat));
  }
  updateStationLabels();
}
function updateStationLabels() {
  const show = map.getZoom() >= 12;
  layers.station?.eachLayer((m) => {
    const t = m.getTooltip();
    if (t) t.setOpacity(show ? 1 : 0);
  });
}
map.on("zoomend", updateStationLabels);

function drawWork() {
  if (workMarker) workMarker.remove();
  workMarker = L.marker([settings.workLat, settings.workLon], {
    icon: L.divIcon({ className: "", html: '<div class="marker-work"><span>💼</span></div>', iconSize: [30, 30], iconAnchor: [15, 30] }),
    zIndexOffset: 1000,
  }).addTo(map).bindPopup(`<div class="pop"><div class="pop-cat">Work</div><div class="pop-title">${esc(settings.workName)}</div><div class="small muted">${esc(settings.workAddr)}</div></div>`);
}

// ---------- transport lines ----------
map.createPane("lines");
map.getPane("lines").style.zIndex = 350;
const lineRenderer = L.canvas({ pane: "lines", tolerance: 6 });
const lineLayer = L.layerGroup().addTo(map);
const LINES = { rail: null, bus: null };
let linesOn = { rail: false, bus: false, hideLongDistance: true, ...store.get("linesOn", {}) };
// ICE, IC, EC, night trains (NJ/EN), European Sleeper, Flixtrain
const isLongDistance = (l) => l.mode === "train" && /^(ICE|IC|ECE|EC|NJ|EN|ES|FLX|TGV|RJX?)(\s|\d|$)/i.test(l.ref);
const lineVisible = (l) => !(linesOn.hideLongDistance && isLongDistance(l));
const regionalOnly = () => !!linesOn.hideLongDistance;
// Transitous modes without ICE/IC/EC (Deutschlandticket-compatible)
const transitModesParam = () => (regionalOnly() ? "&transitModes=TRAM,SUBWAY,BUS,FERRY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,SUBURBAN,METRO" : "");
// Point each station's direct/lines at the all-trains or regional-only figures.
function applyTrainMode() {
  for (const s of DATA.stations) {
    if (!s.directAll) { s.directAll = s.direct; s.linesAll = s.lines; }
    const reg = regionalOnly() && s.direct_regional;
    s.direct = reg ? s.direct_regional : s.directAll;
    s.lines = reg ? s.lines_regional : s.linesAll;
  }
}
let activeLine = null;
const MODE_LABEL = { train: "Train", tram: "Stadtbahn / tram", bus: "Bus" };

async function loadLines(kind) {
  if (!LINES[kind]) {
    try { LINES[kind] = (await getJSON(`data/lines_${kind}.json`)).lines; }
    catch (e) { LINES[kind] = []; toast(`Transport lines not available yet (${e.message}).`); }
  }
  return LINES[kind];
}
const allLines = () => [...(LINES.rail || []), ...(LINES.bus || [])];
function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return "#fff";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#111" : "#fff";
}
const chipHTML = (l) => `<button type="button" class="line-chip${activeLine === l.id ? " active" : ""}" data-line="${esc(l.id)}"
  style="background:${esc(l.colour)};color:${textOn(l.colour)}" title="${esc(l.name)}">${esc(l.ref)}</button>`;

function renderLines() {
  lineLayer.clearLayers();
  const shown = [];
  for (const kind of ["rail", "bus"]) if (linesOn[kind] && LINES[kind]) shown.push(...LINES[kind].filter(lineVisible));
  const active = allLines().find((l) => l.id === activeLine);
  if (active && !shown.includes(active)) shown.push(active);
  for (const l of shown) {
    const on = l === active;
    const dim = active && !on;
    const base = l.mode === "bus" ? 2.5 : 3.5;
    if (on) L.polyline(l.segs, { renderer: lineRenderer, color: "#fff", weight: base + 7, opacity: 0.9, interactive: false }).addTo(lineLayer);
    const pl = L.polyline(l.segs, {
      renderer: lineRenderer, color: l.colour, weight: on ? base + 3 : base, opacity: dim ? 0.12 : on ? 1 : 0.75,
    }).addTo(lineLayer);
    pl.on("click", (e) => { L.DomEvent.stopPropagation(e); if (!picking) highlightLine(l.id === activeLine ? null : l.id); });
    pl.bindTooltip(`${MODE_LABEL[l.mode]} ${esc(l.ref)}`, { sticky: true });
  }
  if (active) {
    for (const [lat, lon, name] of active.stops) {
      L.circleMarker([lat, lon], { renderer: lineRenderer, radius: 4.5, color: active.colour, weight: 2.5, fillColor: "#fff", fillOpacity: 1 })
        .bindTooltip(esc(name), { permanent: map.getZoom() >= 14, direction: "right", offset: [6, 0], className: "stop-label" })
        .addTo(lineLayer);
    }
  }
  renderLineChips();
}
map.on("zoomend", () => { if (activeLine) renderLines(); });

function renderLineChips() {
  const box = $("#line-chips");
  const groups = [["train", "Trains & S-Bahn"], ["tram", "Stadtbahn / tram"], ["bus", "Buses"]];
  // Stadtbahn and buses split by city (Bonn and Köln reuse line numbers); trains serve both.
  const REG_LABEL = { bonn: "Bonn", koeln: "Köln", "bonn+koeln": "Bonn ↔ Köln" };
  box.innerHTML = groups.map(([mode, label]) => {
    const ls = allLines().filter((l) => l.mode === mode && (mode === "bus" ? linesOn.bus : linesOn.rail) && lineVisible(l));
    if (!ls.length) return "";
    const parts = mode === "train" ? [[null, ls]] : ["bonn", "koeln", "bonn+koeln"].map((rg) => [rg, ls.filter((l) => (l.region || "bonn") === rg)]).filter(([, x]) => x.length);
    return parts.map(([rg, x]) => `<details class="line-group" ${mode !== "bus" || x.length < 40 ? "open" : ""}><summary>${label}${rg && parts.length > 1 ? ` · ${REG_LABEL[rg]}` : ""} (${x.length})</summary><div class="chips">${x.map(chipHTML).join("")}</div></details>`).join("");
  }).join("");
  const info = $("#line-info");
  const l = allLines().find((x) => x.id === activeLine);
  info.hidden = !l;
  if (l) {
    const variants = (l.variants || [l.name]).map(esc).join("<br>");
    info.innerHTML = `<div class="row-between"><div>${chipHTML(l)} <b>${MODE_LABEL[l.mode]} ${esc(l.ref)}</b>${l.region && l.mode !== "train" ? ` <span class="muted small">${l.region === "koeln" ? "Köln" : l.region === "bonn" ? "Bonn" : "Bonn ↔ Köln"}</span>` : ""}</div>
      <div class="row gap-s"><button class="btn small ghost" type="button" id="line-zoom">Zoom</button><button class="btn small ghost" type="button" id="line-clear">✕</button></div></div>
      <div class="small" style="margin-top:4px">${variants}</div>
      ${l.stops.length ? `<details class="stops"><summary>${l.stops.length} stops</summary>${l.stops.map((s) => esc(s[2])).join(" · ")}</details>` : ""}
      <div class="small" style="margin-top:4px"><a href="https://www.openstreetmap.org/relation/${l.osm[0]}" target="_blank" rel="noopener">OSM</a></div>`;
    $("#line-zoom").onclick = () => zoomToLine(l);
    $("#line-clear").onclick = () => clearLine(true);
  }
}
$("#lines-block").addEventListener("click", (e) => {
  const id = e.target.closest(".line-chip")?.dataset.line;
  if (id && !e.target.closest("#line-info")) highlightLine(id === activeLine ? null : id, true);
});
function zoomToLine(l) {
  map.fitBounds(L.latLngBounds(l.segs.flat()).pad(0.05), { maxZoom: 15 });
}
// While a line is highlighted, a bar on the map says which one and offers the way back
// (also Esc, or a tap on an empty spot of the map). Back returns to the view from before the zoom.
let viewBeforeLine = null;
const lineBar = L.DomUtil.create("div", "line-bar", map.getContainer());
lineBar.hidden = true;
L.DomEvent.disableClickPropagation(lineBar);
L.DomEvent.disableScrollPropagation(lineBar);
lineBar.addEventListener("click", (e) => {
  const l = allLines().find((x) => x.id === activeLine);
  if (e.target.closest(".lb-back")) clearLine(true);
  else if (e.target.closest(".lb-zoom") && l) zoomToLine(l);
});
function renderLineBar() {
  const l = allLines().find((x) => x.id === activeLine);
  lineBar.hidden = !l;
  if (!l) return;
  lineBar.innerHTML = `${chipHTML(l).replace("<button", '<span').replace("</button>", "</span>")}
    <span class="lb-name">${MODE_LABEL[l.mode]} ${esc(l.ref)}${l.stops.length ? ` <span class="muted">· ${l.stops.length} stops</span>` : ""}</span>
    <button type="button" class="btn small ghost lb-zoom" title="Show the whole line">Whole line</button>
    <button type="button" class="btn small primary lb-back" title="Stop highlighting this line (Esc)">✕ Back</button>`;
}
function highlightLine(id, zoom = false) {
  if (id && zoom && !activeLine) viewBeforeLine = { center: map.getCenter(), zoom: map.getZoom() };
  if (!id) viewBeforeLine = null;
  activeLine = id;
  renderLines();
  renderLineBar();
  const l = allLines().find((x) => x.id === id);
  if (l && zoom) zoomToLine(l);
  if (l && !$("#layer-panel").hidden) $("#line-info").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function clearLine(restoreView) {
  const v = viewBeforeLine;
  highlightLine(null);
  if (restoreView && v) map.setView(v.center, v.zoom);
}
map.on("click", () => { if (activeLine && !picking) clearLine(false); });
// Highlight a line by its public name, e.g. from a journey leg ("611", "RB30", "16").
async function highlightByRef(ref, mode) {
  await Promise.all([loadLines("rail"), loadLines("bus")]);
  // OSM refs can carry extras, e.g. "RE 5 (RRX)" for "RE5"
  const norm = (s) => String(s).replace(/\(.*?\)/g, "").replace(/\s+/g, "").toUpperCase();
  const want = mode === "BUS" ? ["bus"] : /TRAM|SUBWAY|METRO/.test(mode) ? ["tram"] : /RAIL|SUBURBAN|TRAIN|DISTANCE/.test(mode) ? ["train"] : ["train", "tram", "bus"];
  const r = norm(ref);
  let hits = allLines().filter((l) => norm(l.ref) === r && want.includes(l.mode));
  if (!hits.length) hits = allLines().filter((l) => norm(l.ref) === r);
  // Bonn and Köln reuse line numbers: take the one closest to the selected apartment
  const a = curApt();
  const dist = (l) => (a ? Math.min(...l.segs.flat().filter((_, i) => i % 10 === 0).map(([la, lo]) => flatDist(a.lat, a.lon, la, lo))) : 0);
  const hit = hits.length > 1 ? hits.reduce((x, y) => (dist(y) < dist(x) ? y : x)) : hits[0];
  if (hit) highlightLine(hit.id, true); else toast(`Line ${ref} not found in map data.`);
}
for (const kind of ["rail", "bus"]) {
  const cb = $(`#lines-${kind}`);
  cb.checked = linesOn[kind];
  cb.addEventListener("change", async () => {
    linesOn = { ...linesOn, [kind]: cb.checked };
    store.set("linesOn", linesOn);
    if (cb.checked) await loadLines(kind);
    renderLines();
  });
}
{
  const cb = $("#lines-hide-ld");
  cb.checked = linesOn.hideLongDistance;
  cb.addEventListener("change", () => {
    linesOn = { ...linesOn, hideLongDistance: cb.checked };
    store.set("linesOn", linesOn);
    const act = allLines().find((l) => l.id === activeLine);
    if (act && !lineVisible(act)) { activeLine = null; viewBeforeLine = null; renderLineBar(); }
    renderLines();
    // stations, commute, score and heatmap follow the same setting
    applyTrainMode();
    rebuildMarkers("station");
    renderApts();
    renderHeat();
    if (selectedId) selectApt(selectedId, { keepView: true }); else analyzeRest();
  });
}
async function initLines() {
  for (const kind of ["rail", "bus"]) if (linesOn[kind]) await loadLines(kind);
  renderLines();
}

// ---------- neighbourhood heatmap ----------
map.createPane("heat");
map.getPane("heat").style.zIndex = 300;
const heatRenderer = L.canvas({ pane: "heat" });
const heatLayer = L.layerGroup();
// One grid for both cities (cells line up), filled only inside each region's heat box.
const HEAT = { s0: 50.6, w0: 6.7, stepM: 250 };
HEAT.dLat = HEAT.stepM / 111320;
HEAT.dLon = HEAT.stepM / (111320 * Math.cos((50.85 * Math.PI) / 180));
let heatStops = null, heatStopsKey = null, heatLegend = null;
const heatCells = new Map();
let heatGrid = null;
const WALK_M_PER_MIN = 80 / 1.3; // straight-line metres per walking minute (80 m/min on streets, 1.3 detour)

async function commuteStops() {
  const key = `${settings.workLat},${settings.workLon},${settings.arrive},${regionalOnly()}`;
  if (heatStops && heatStopsKey === key) return heatStops;
  const when = nextWeekdayISO(settings.arrive);
  const d = await getJSON(`https://api.transitous.org/api/v1/one-to-all?one=${settings.workLat},${settings.workLon}&time=${encodeURIComponent(when.iso)}&maxTravelTime=120&arriveBy=true${transitModesParam()}`, {}, 60000);
  const best = new Map();
  for (const x of d.all || []) {
    const k = `${x.place.lat.toFixed(4)},${x.place.lon.toFixed(4)}`;
    if (!best.has(k) || best.get(k).min > x.duration) best.set(k, { lat: x.place.lat, lon: x.place.lon, name: x.place.name, min: x.duration });
  }
  heatStops = [...best.values()];
  heatStopsKey = key;
  return heatStops;
}
function flatDist(lat1, lon1, lat2, lon2) {
  const kx = 111320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot((lon2 - lon1) * kx, (lat2 - lat1) * 111320);
}
// Bucket points into ~1 km cells so nearest-neighbour lookups stay fast over two cities.
const IX_CELL = 0.01, IX_MIN_M = IX_CELL * 111320 * 0.62; // smallest cell side in metres (east-west at 51.1°N)
function gridIndex(list) {
  const m = new Map();
  for (const p of list) {
    const k = `${Math.floor(p.lat / IX_CELL)},${Math.floor(p.lon / IX_CELL)}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return m;
}
function nearestFlat(ix, lat, lon, maxRings = 40) {
  const ci = Math.floor(lat / IX_CELL), cj = Math.floor(lon / IX_CELL);
  let best = null, bd = Infinity;
  for (let r = 0; r <= maxRings; r++) {
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
        for (const p of ix.get(`${i},${j}`) || []) { const d = flatDist(lat, lon, p.lat, p.lon); if (d < bd) { bd = d; best = p; } }
      }
    }
    if (best && bd <= r * IX_MIN_M) break; // anything in further rings is farther away
  }
  return best ? { p: best, d: bd } : null;
}
function withinFlat(ix, lat, lon, maxM) {
  const ci = Math.floor(lat / IX_CELL), cj = Math.floor(lon / IX_CELL), R = Math.ceil(maxM / IX_MIN_M);
  const out = [];
  for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
    for (const p of ix.get(`${i},${j}`) || []) { const d = flatDist(lat, lon, p.lat, p.lon); if (d <= maxM) out.push([p, d]); }
  }
  return out;
}
function heatColor(s) {
  // red (0) → amber (50) → green (100)
  const stops = [[0, [194, 65, 45]], [50, [224, 173, 58]], [100, [30, 138, 76]]];
  let i = 0;
  while (i < stops.length - 2 && s > stops[i + 1][0]) i++;
  const [s0, c0] = stops[i], [s1, c1] = stops[i + 1];
  const t = Math.max(0, Math.min(1, (s - s0) / (s1 - s0)));
  return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * t)).join(",")})`;
}
async function renderHeat() {
  heatLayer.clearLayers();
  heatCells.clear();
  if (!map.hasLayer(heatLayer)) return;
  let stops = [];
  try { stops = await commuteStops(); } catch (e) { toast(`Commute times for heatmap unavailable: ${e.message}`); }
  const allStops = gridIndex([...stops, ...poisOf("tram"), ...DATA.stations]);
  const stopIx = gridIndex(stops);
  const disc = gridIndex(poisOf("discounter")), gym = gridIndex(poisOf("gym")), pharm = gridIndex(poisOf("pharmacy"));
  // key station per region: direct trains to the other city
  const stMain = Object.fromEntries(Object.keys(REGIONS).map((rg) => [rg, gridIndex(DATA.stations.filter((x) => mainDirect(x, rg)))]));
  const { s0, w0, dLat, dLon } = HEAT;
  const W = settings.weights;
  heatGrid = { s: s0, w: w0, dLat, dLon };
  for (const [rg, R] of Object.entries(REGIONS)) {
    const b = R.heat;
    for (let i = Math.floor((b.s - s0) / dLat); s0 + i * dLat < b.n; i++) {
      for (let j = Math.floor((b.w - w0) / dLon); w0 + j * dLon < b.e; j++) {
        const lat = s0 + i * dLat, lon = w0 + j * dLon;
        const c = [lat + dLat / 2, lon + dLon / 2];
        const ns = nearestFlat(allStops, ...c, 1);
        if (!ns || ns.d > 650) continue; // outside the built-up / served area
        const mins = {};
        const nd = nearestFlat(disc, ...c), ng = nearestFlat(gym, ...c), np = nearestFlat(pharm, ...c), nk = nearestFlat(stMain[rg], ...c);
        mins.discounter = nd && nd.d / WALK_M_PER_MIN;
        mins.gym = ng && ng.d / WALK_M_PER_MIN;
        mins.pharmacy = np && np.d / WALK_M_PER_MIN;
        mins.station = nk && nk.d / WALK_M_PER_MIN;
        let commute = flatDist(...c, settings.workLat, settings.workLon) / WALK_M_PER_MIN, via = null;
        for (const [st, dd] of withinFlat(stopIx, ...c, 1200)) {
          const t = dd / WALK_M_PER_MIN + st.min;
          if (t < commute) { commute = t; via = st.name; }
        }
        // no stop with a known time nearby: leave commute out rather than pretend a walk to Bonn
        mins.commute = commute <= 180 ? commute : null;
        let sum = 0, ws = 0;
        for (const [k, wt] of Object.entries(W)) { if (!wt) continue; sum += wt * partScore(mins[k], SCORE_KEYS[k].good, SCORE_KEYS[k].bad); ws += wt; }
        const score = ws ? Math.round((sum / ws) * 100) : 0;
        L.rectangle([[lat, lon], [lat + dLat, lon + dLon]], {
          renderer: heatRenderer, stroke: false, fillColor: heatColor(score), fillOpacity: 0.5, interactive: false,
        }).addTo(heatLayer);
        heatCells.set(`${i},${j}`, { score, mins, nd, ng, nk, via });
      }
    }
  }
}
map.on("click", (ev) => {
  if (picking || activeLine || !map.hasLayer(heatLayer) || !heatGrid) return; // with a line highlighted, a tap only clears it
  const g = heatGrid;
  const cell = heatCells.get(`${Math.floor((ev.latlng.lat - g.s) / g.dLat)},${Math.floor((ev.latlng.lng - g.w) / g.dLon)}`);
  if (!cell) return;
  const { score, mins, nd, ng, nk, via } = cell;
  const f = (m) => (m == null ? "–" : `~${Math.max(1, Math.round(m))} min`);
  L.popup().setLatLng(ev.latlng).setContent(`<div class="pop"><div class="pop-cat">Area score</div><div class="pop-title">${score} / 100</div>
    <table>
    <tr><td>🛒 ${esc(nd?.p.name || "")}</td><td>${f(mins.discounter)}</td></tr>
    <tr><td>🏋️ ${esc(ng?.p.name || "")}</td><td>${f(mins.gym)}</td></tr>
    <tr><td>🚆 ${esc(nk?.p.name || "")}</td><td>${f(mins.station)}</td></tr>
    <tr><td>💼 ${esc(settings.workName)}${via ? ` <span class="muted">via ${esc(via)}</span>` : " (walk)"}</td><td>${f(mins.commute)}</td></tr>
    </table><div class="small muted">Estimates from straight-line distance. Add an apartment for exact times.</div>
    <div class="pop-links"><a href="#" data-addhere="${ev.latlng.lat},${ev.latlng.lng}">+ Add apartment here</a></div></div>`).openOn(map);
});
map.on("popupopen", (e) => {
  const a = e.popup.getElement()?.querySelector("[data-addhere]");
  if (!a) return;
  a.addEventListener("click", async (ev) => {
    ev.preventDefault();
    const [lat, lon] = a.dataset.addhere.split(",").map(Number);
    map.closePopup();
    let addr = `${lat.toFixed(5)}, ${lon.toFixed(5)}`, label = "Area pick";
    try {
      const d = await getJSON(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&lang=de`, {}, 8000);
      if (d.features?.[0]) { const l = photonLabel(d.features[0]); addr = l.full; label = l.l1 || label; }
    } catch { /* keep coordinates */ }
    openAptDialog({ addr, lat, lon, label });
  });
});
function setHeat(on) {
  if (on) {
    heatLayer.addTo(map);
    if (!heatLegend) {
      heatLegend = L.control({ position: "bottomleft" });
      heatLegend.onAdd = () => {
        const d = L.DomUtil.create("div", "heat-legend");
        d.innerHTML = `<div class="small"><b>Area score</b> (your priorities)</div><div class="bar"></div><div class="row-between small"><span>0</span><span>50</span><span>100</span></div>`;
        return d;
      };
    }
    heatLegend.addTo(map);
    renderHeat();
  } else {
    map.removeLayer(heatLayer);
    heatLegend?.remove();
  }
  store.set("heatOn", on);
}
$("#heat-toggle").addEventListener("change", (e) => setHeat(e.target.checked));

// ---------- data loading ----------
async function loadData() {
  const [stations, prices] = await Promise.all([
    getJSON("data/stations.json").catch(() => null),
    getJSON("data/gym_prices.json").catch(() => ({ chains: [] })),
  ]);
  DATA.rents = await getJSON("data/rents.json").catch(() => null);
  if (stations) { DATA.stations = stations.stations; DATA.stationsMeta = stations; applyTrainMode(); }
  DATA.gymPrices = prices.chains.map((c) => ({ ...c, rx: new RegExp(c.match, "i") }));

  let pois = await getJSON("data/pois.json").catch(() => null);
  if (!pois) pois = await livePois();
  DATA.poisMeta = pois;
  DATA.pois = pois ? pois.categories : {};
  for (const g of DATA.pois.gym || []) {
    const label = `${g.brand || ""} ${g.name}`;
    g.studio = STUDIO_RX.test(`${label} ${g.website || ""}`);
    g.women = WOMEN_RX.test(label);
    const hit = DATA.gymPrices.find((c) => c.rx.test(label) && (!c.region || c.region === regionAt(g.lat)));
    if (hit) {
      g.chain = hit.chain;
      g.price = { monthly_eur: hit.monthly_eur, joining_fee_eur: hit.joining_fee_eur, min_term_months: hit.min_term_months, note: hit.note, source: hit.source, checked: hit.checked };
      g.website = g.website || hit.website;
    }
  }
  renderDataInfo();
}

// Fallback when data/pois.json has not been generated yet: ask Overpass directly (cached 1 day).
async function livePois() {
  const cached = store.get("poisCache", null);
  if (cached && Date.now() - cached.t < 864e5) return cached.data;
  const b = CFG.bbox;
  const q = `[out:json][timeout:90][bbox:${b.s},${b.w},${b.n},${b.e}];(
    nwr["shop"~"^(supermarket|discount)$"];nwr["leisure"="fitness_centre"];nwr["amenity"="gym"];
    nwr["leisure"="sports_centre"]["sport"~"fitness"];nwr["amenity"="pharmacy"];
    node["railway"="tram_stop"];node["railway"~"^(station|halt)$"]["station"~"^(light_rail|subway)$"];);out center tags;`;
  for (const url of CFG.overpass) {
    try {
      const d = await getJSON(url, { method: "POST", body: new URLSearchParams({ data: q }) }, 120000);
      const out = { discounter: [], supermarket: [], gym: [], pharmacy: [], tram: [] };
      const seenTram = new Set();
      for (const el of d.elements) {
        const t = el.tags || {};
        const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
        if (lat == null || t.disused) continue;
        let cat;
        if (/^(supermarket|discount)$/.test(t.shop)) cat = /\b(aldi|lidl|penny|netto|norma)\b/i.test(`${t.brand || ""} ${t.name || ""}`) || t.shop === "discount" ? "discounter" : "supermarket";
        else if (t.amenity === "pharmacy") cat = "pharmacy";
        else if (t.railway) cat = "tram";
        else cat = "gym";
        const name = t.name || t.brand || (cat === "pharmacy" ? "Apotheke" : cat === "discounter" ? "Discounter" : cat === "supermarket" ? "Supermarket" : null);
        if (!name) continue;
        if (cat === "tram") { const k = `${name}|${lat.toFixed(3)}|${lon.toFixed(3)}`; if (seenTram.has(k)) continue; seenTram.add(k); }
        const street = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ");
        const city = [t["addr:postcode"], t["addr:city"]].filter(Boolean).join(" ");
        out[cat].push({
          name, lat, lon, brand: t.brand, hours: t.opening_hours, website: t.website || t["contact:website"],
          address: [street, city].filter(Boolean).join(", ") || undefined, osm: `https://www.openstreetmap.org/${el.type}/${el.id}`,
        });
      }
      const data = { generated: new Date().toISOString(), source: "© OpenStreetMap contributors (live Overpass query)", categories: out };
      store.set("poisCache", { t: Date.now(), data });
      return data;
    } catch (e) { console.warn("Overpass failed", url, e); }
  }
  toast("Could not load shops/gyms from OpenStreetMap right now. Try reloading later.");
  return null;
}

function renderDataInfo() {
  const p = DATA.poisMeta, s = DATA.stationsMeta;
  $("#data-info").innerHTML = `
    <p>Shops, gyms, pharmacies: ${p ? `${esc(p.source)}, updated ${esc((p.generated || "").slice(0, 10))}` : "not loaded"}.</p>
    <p>Trains: ${s ? `${esc(s.source)}, timetable of ${esc(s.sample_days.join(", "))}` : "not loaded"}.</p>
    <p>Gym prices are approximate (comparison portals, ${esc(DATA.gymPrices[0]?.checked || "")}). Always check the gym's site.</p>
    <p>Missing or wrong place? Fix it on <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OpenStreetMap</a>; the map picks it up within a week.</p>`;
}

// ---------- geocoding / search ----------
let searchTimer = null, suggestionItems = [], activeIdx = -1;
function photonLabel(f) {
  const p = f.properties;
  const street = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : "";
  const l1 = p.name && p.name !== street ? p.name : street || p.name || "";
  const l2 = [p.name && p.name !== street ? street : "", [p.postcode, p.city || p.locality].filter(Boolean).join(" "), p.district].filter(Boolean).join(", ");
  return { l1, l2, full: [l1, l2].filter(Boolean).join(", ") };
}
async function geocode(q, limit = 6) {
  const b = CFG.bbox;
  const box = [b.w - 0.1, b.s - 0.1, b.e + 0.1, b.n + 0.1].map((x) => x.toFixed(2));
  // prefer results near the part of the map you are looking at (Bonn or Köln)
  const mc = map.getCenter();
  const bias = mc.lat > b.s && mc.lat < b.n && mc.lng > b.w && mc.lng < b.e ? [mc.lat, mc.lng] : CFG.center;
  try {
    const url = `${CFG.photon}?q=${encodeURIComponent(q)}&limit=${limit}&lang=de&lat=${bias[0].toFixed(4)}&lon=${bias[1].toFixed(4)}&bbox=${box.join(",")}`;
    return (await getJSON(url, {}, 8000)).features;
  } catch (e) {
    // Fallback: Nominatim (OSM's own geocoder), converted to Photon-like features.
    console.warn("Photon failed, using Nominatim", e);
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=${limit}&countrycodes=de&viewbox=${box[0]},${box[3]},${box[2]},${box[1]}&q=${encodeURIComponent(q)}`;
    const d = await getJSON(url, { headers: { "Accept-Language": "de" } });
    return d.map((r) => {
      const a = r.address || {};
      return {
        geometry: { coordinates: [Number(r.lon), Number(r.lat)] },
        properties: {
          name: r.name && r.name !== a.road ? r.name : undefined, street: a.road, housenumber: a.house_number, postcode: a.postcode,
          city: a.city || a.town || a.village, district: a.suburb || a.city_district,
        },
      };
    });
  }
}
$("#search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (q.length < 3) { hideSuggestions(); return; }
  searchTimer = setTimeout(async () => {
    try {
      suggestionItems = await geocode(q);
      const ul = $("#suggestions");
      ul.innerHTML = suggestionItems.map((f, i) => { const l = photonLabel(f); return `<li data-i="${i}"><div>${esc(l.l1)}</div><div class="s2">${esc(l.l2)}</div></li>`; }).join("")
        || `<li class="muted">No results</li>`;
      ul.hidden = false; activeIdx = -1;
    } catch (err) { console.warn(err); }
  }, 300);
});
$("#search").addEventListener("keydown", (e) => {
  const lis = [...$("#suggestions").querySelectorAll("li[data-i]")];
  if (!lis.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    activeIdx = (activeIdx + (e.key === "ArrowDown" ? 1 : -1) + lis.length) % lis.length;
    lis.forEach((li, i) => li.classList.toggle("active", i === activeIdx));
  } else if (e.key === "Enter") {
    e.preventDefault();
    chooseSuggestion(activeIdx >= 0 ? activeIdx : 0);
  } else if (e.key === "Escape") hideSuggestions();
});
$("#suggestions").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-i]");
  if (li) chooseSuggestion(+li.dataset.i);
});
document.addEventListener("click", (e) => { if (!e.target.closest(".search")) hideSuggestions(); });
function hideSuggestions() { $("#suggestions").hidden = true; }
function chooseSuggestion(i) {
  const f = suggestionItems[i];
  if (!f) return;
  hideSuggestions();
  $("#search").value = "";
  const [lon, lat] = f.geometry.coordinates;
  const l = photonLabel(f);
  if (pendingImport) {
    const d = pendingImport;
    pendingImport = null;
    importListing({ ...d, addr: l.full, lat, lon, approx: false });
    return;
  }
  showPreview({ addr: l.full, lat, lon, label: l.l1 });
}
function showPreview(p) {
  if (routeShownFor === PREVIEW) { routeLayer.clearLayers(); routeShownFor = null; }
  preview = { ...p, id: PREVIEW };
  selectApt(PREVIEW);
}
function savePreview() {
  if (!preview) return;
  const { addr, lat, lon, label, analysis } = preview;
  openAptDialog({ addr, lat, lon, label, analysis, fromPreview: true });
}

$("#pick-on-map").addEventListener("click", () => setPicking(!picking));
function setPicking(on) {
  picking = on;
  document.body.classList.toggle("picking", on);
  $("#pick-on-map").classList.toggle("active", on);
  $("#pick-on-map").textContent = on ? "Click a spot on the map… (Esc to cancel)" : "…or click on the map";
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || document.querySelector("dialog[open]") || !$("#menu").hidden) return;
  if (picking) setPicking(false);
  else if (activeLine) clearLine(true);
  else if (selectedId) deselectApt();
});
map.on("click", async (e) => {
  if (!picking) return;
  setPicking(false);
  const { lat, lng } = e.latlng;
  let addr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`, label = "Picked location";
  try {
    const d = await getJSON(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=de`);
    if (d.features?.[0]) { const l = photonLabel(d.features[0]); addr = l.full; label = l.l1 || label; }
  } catch { /* keep coordinates */ }
  showPreview({ addr, lat, lon: lng, label });
});

// ---------- import a listing: pasted text (B) or "#add?…" magic link (A) ----------
// German number: "1.250,50" → 1250.5, "58,5" → 58.5, "750" → 750
function deNum(s) {
  if (s == null) return null;
  let t = String(s).replace(/[^\d.,]/g, "");
  if (!t) return null;
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{3}(\D|$)/.test(t) || /^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  else t = t.replace(",", ".");
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
}
// Find a value next to a label, in either order ("Kaltmiete: 750 €" or "750 € Kaltmiete").
function near(text, labelRx, valueRx, { after = 60, before = 25 } = {}) {
  const m = new RegExp(labelRx.source, "i").exec(text);
  if (!m) return null;
  const tail = text.slice(m.index + m[0].length, m.index + m[0].length + after);
  const v1 = new RegExp(valueRx.source, "i").exec(tail);
  if (v1 && !/[a-zäöü]{4,}/i.test(tail.slice(0, v1.index).replace(/zzgl|inkl|nebenkosten|heizkosten|ca|in|von|warm|kalt|euro|eur|mtl|monatlich|\(|\)/gi, ""))) return v1[1];
  const head = text.slice(Math.max(0, m.index - before), m.index);
  const all = [...head.matchAll(new RegExp(valueRx.source, "gi"))];
  if (all.length) return all[all.length - 1][1];
  return v1 ? v1[1] : null;
}
const EUR = /(\d{1,3}(?:[.\s]\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*(?:€|eur|euro)/;
const SQM = /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:m²|m2|qm|quadratmeter)/;
const STREET_RX = /([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.\- ]{2,40}?(?:straße|strasse|str\.|weg|allee|platz|gasse|ring|ufer|damm|chaussee|berg|hof|markt|pfad|steig|zeile|promenade|graben|wall|kamp|feld|busch|garten)\s*\d+\s*[a-zA-Z]?)\s*,?\s*(\d{5})\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß\- ]{2,30})/;

function parseListing(raw) {
  const text = raw.replace(/ /g, " ").replace(/[ \t]+/g, " ");
  const flat = text.replace(/\s*\n\s*/g, " \n ");
  const out = {};
  out.coldRent = deNum(near(flat, /kaltmiete|nettokaltmiete|miete \(kalt\)|kaltmiete \(zzgl\. nebenkosten\)/, EUR));
  out.rent = deNum(near(flat, /warmmiete|gesamtmiete|miete \(warm\)|monatsmiete warm/, EUR));
  const nk = deNum(near(flat, /nebenkosten/, EUR));
  const hk = /heizkosten in nebenkosten enthalten|heizkosten:? ?in nk enthalten/i.test(flat) ? 0 : deNum(near(flat, /heizkosten/, EUR));
  if (!out.rent && out.coldRent && nk != null) out.rent = Math.round(out.coldRent + nk + (hk || 0));
  if (!out.coldRent && out.rent && nk != null && nk < out.rent) out.coldRent = Math.round(out.rent - nk - (hk || 0));
  if (!out.coldRent && !out.rent) out.coldRent = deNum(near(flat, /\bmiete\b|preis/, EUR));
  out.size = deNum(near(flat, /wohnfläche|wohnflaeche|fläche|größe/, SQM)) ?? deNum((SQM.exec(flat) || [])[1]);
  out.rooms = deNum(near(flat, /zimmer\b|zimmeranzahl|räume/, /(\d{1,2}(?:[.,]5)?)(?!\s*(?:€|m²|m2|qm|\d))/, { after: 15, before: 12 }));
  const av = /(?:bezugsfrei ab|frei ab|verfügbar ab|einzug(?:sdatum)?|available from)[:\s]*\n?\s*([0-3]?\d\.[01]?\d\.(?:\d{2,4})?|sofort|ab sofort|nach vereinbarung|[A-Za-zäöü]+ \d{4})/i.exec(flat);
  if (av) out.available = av[1].trim();
  const st = STREET_RX.exec(text);
  if (st) {
    out.addr = `${st[1].trim()}, ${st[2]} ${st[3].trim().split(/\s{2,}|\n/)[0]}`;
  } else {
    // ImmoScout often hides the street: "53113 Bonn, Südstadt" / "50672 Köln, Neustadt-Nord" → approximate location
    const pc = /(\d{5})\s+(Bonn|Köln|Koeln|Cologne|Sankt Augustin|Siegburg|Troisdorf|Königswinter|Alfter|Bornheim|Wachtberg|Meckenheim|Niederkassel|Bad Honnef|Wesseling|Brühl|Hürth|Frechen|Pulheim|Leverkusen|Bergisch Gladbach|Rösrath|Lohmar)\b(?:[,\s(-]+((?:Bad |Sankt )?[A-ZÄÖÜ][A-Za-zäöüß\-]+))?/.exec(text);
    if (pc) { out.addr = [pc[3], `${pc[1]} ${pc[2]}`].filter(Boolean).join(", "); out.approx = true; }
  }
  const url = /https?:\/\/[^\s"'<>]+/.exec(raw);
  if (url) out.url = url[0];
  // a title: first reasonably long line that is not a number/label
  const title = raw.split("\n").map((l) => l.trim()).find((l) => l.length > 12 && l.length < 90 && l.split(/\s+/).length >= 3 &&
    !/€|m²|^\d{5}|kaltmiete|warmmiete|nebenkosten|verfügbar|bezugsfrei|frei ab|https?:|adresse/i.test(l));
  if (title) out.title = title;
  for (const k of Object.keys(out)) if (out[k] == null || out[k] === "") delete out[k];
  return out;
}

// Geocode the address, then open the "New apartment" form pre-filled.
async function importListing(d, source) {
  let lat = d.lat != null ? Number(d.lat) : null, lon = d.lon != null ? Number(d.lon) : null, addr = d.addr || "";
  let approx = !!d.approx;
  if ((lat == null || lon == null) && addr) {
    try {
      const [hit] = await geocode(addr, 1);
      if (hit) { [lon, lat] = hit.geometry.coordinates; if (!/\d/.test(addr.split(",")[0])) approx = true; }
    } catch (e) { console.warn(e); }
  }
  if (lat == null || lon == null || Number.isNaN(lat)) {
    toast(addr ? `Couldn't find “${addr}”. Search the address, the details are kept.` : "No address found in the listing. Search it manually; the details are kept.", 5000);
    pendingImport = d;
    $("#search").value = addr;
    $("#search").focus();
    $("#search").dispatchEvent(new Event("input"));
    return;
  }
  const street = addr.split(",")[0].trim();
  openAptDialog({
    addr: addr || `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, approx,
    label: d.label || (approx ? `${street} (approx.)` : street),
    coldRent: d.coldRent ?? d.cold, rent: d.rent ?? d.warm, size: d.size, rooms: d.rooms,
    available: d.available ?? d.from, url: d.url, notes: d.notes || (d.title ? d.title : ""),
  });
  if (source) $("#apt-dialog-addr").textContent = `${addr}${approx ? " · approximate location (street not given)" : ""} · from ${source}`;
}
let pendingImport = null; // details waiting for a manually searched address

// A) magic link: #add?addr=…&cold=750&warm=980&size=58&rooms=2&from=01.02.&url=…&notes=…
function readAddLink() {
  const h = location.hash;
  if (!/^#add[?&=]/.test(h)) return null;
  let q = h.replace(/^#add[?&=]?/, "");
  let d = {};
  try {
    if (/^[{%]/.test(q)) d = JSON.parse(decodeURIComponent(q)); // also accept #add={json}
    else for (const [k, v] of new URLSearchParams(q)) d[k] = v;
  } catch (e) { toast("This add-link looks broken."); return null; }
  for (const k of ["cold", "warm", "coldRent", "rent", "size", "rooms", "lat", "lon"]) if (d[k] != null && d[k] !== "") d[k] = deNum(d[k]) ?? Number(d[k]);
  if (d.approx != null) d.approx = d.approx === "1" || d.approx === "true" || d.approx === true;
  history.replaceState(null, "", location.pathname + location.search);
  return d;
}

// B) paste listing text
function openPasteDialog() {
  $("#paste-text").value = "";
  $("#paste-status").textContent = "";
  $("#paste-dialog").showModal();
  setTimeout(() => $("#paste-text").focus(), 50);
}
$("#paste-btn").addEventListener("click", openPasteDialog);
$("#paste-read").addEventListener("click", async () => {
  const txt = $("#paste-text").value;
  if (txt.trim().length < 10) { $("#paste-status").textContent = "Paste the listing text first."; return; }
  const d = parseListing(txt);
  const found = [d.addr && "address", d.coldRent && "cold rent", d.rent && "warm rent", d.size && "size", d.rooms && "rooms", d.available && "availability"].filter(Boolean);
  if (!found.length) { $("#paste-status").textContent = "Couldn't recognise anything. Is this the listing text?"; return; }
  $("#paste-dialog").close();
  await importListing(d, `pasted text (found: ${found.join(", ")})`);
});

// ---------- apartment dialog ----------
let editing = null;
function openAptDialog(apt) {
  editing = apt;
  const f = $("#apt-form");
  $("#apt-dialog-title").textContent = apt.id ? "Edit apartment" : apt.fromPreview ? "Save apartment" : "New apartment";
  $("#apt-dialog-addr").textContent = apt.addr;
  for (const k of ["label", "coldRent", "rent", "size", "rooms", "available", "url", "notes"]) f.elements[k].value = apt[k] ?? "";
  $("#apt-delete").hidden = !apt.id;
  $("#apt-dialog").showModal();
}
$("#apt-dialog").addEventListener("close", () => {
  if ($("#apt-dialog").returnValue !== "save" || !editing) return;
  const f = $("#apt-form");
  const vals = {};
  for (const k of ["label", "coldRent", "rent", "size", "rooms", "available", "url", "notes"]) vals[k] = f.elements[k].value.trim();
  for (const k of ["coldRent", "rent", "size", "rooms"]) vals[k] = vals[k] === "" ? null : Number(vals[k]);
  if (editing.id) {
    Object.assign(apts.find((a) => a.id === editing.id), vals, { updatedAt: Date.now() });
  } else {
    const a = { id: Math.random().toString(36).slice(2, 10), addr: editing.addr, lat: editing.lat, lon: editing.lon, approx: !!editing.approx, ...vals, createdAt: Date.now(), updatedAt: Date.now() };
    if (store.get("myName", "")) a.by = store.get("myName", "");
    if (editing.analysis) a.analysis = editing.analysis; // a looked-up address keeps its analysis
    if (editing.fromPreview) { preview = null; if (routeShownFor === PREVIEW) routeShownFor = a.id; }
    apts.push(a);
    selectedId = a.id;
  }
  const keepView = !!editing.fromPreview;
  saveApts();
  renderApts();
  if (selectedId) selectApt(selectedId, { keepView });
});
$("#apt-delete").addEventListener("click", () => {
  if (!editing?.id || !confirm(`Delete “${editing.label}”?`)) return;
  apts = apts.filter((a) => a.id !== editing.id);
  tombstone(editing.id);
  if (selectedId === editing.id) { deselectApt(); }
  editing = null;
  $("#apt-dialog").close("deleted");
  saveApts(); renderApts();
});
function saveApts(changed = true) {
  store.set("apartments", apts);
  if (changed) Sync.schedule();
}

// ---------- analysis ----------
function analysisKey() {
  return [CFG.analysisVersion, filtersKey(), regionalOnly(), DATA.poisMeta?.generated, DATA.stationsMeta?.generated, settings.workLat, settings.workLon, settings.arrive].join("|");
}
function nearestByAir(list, lat, lon, n, filter = () => true) {
  return list.filter(filter).map((p) => ({ p, d: haversine(lat, lon, p.lat, p.lon) })).sort((a, b) => a.d - b.d).slice(0, n);
}
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inGeom(lon, lat, g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polys.some((poly) => pointInRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => pointInRing(lon, lat, h)));
}

async function analyze(apt) {
  const { lat, lon } = apt;
  const res = { key: analysisKey(), nearest: {}, within: {}, errors: [] };

  // 1) walking isochrones
  try {
    const iso = await postJSON(`${CFG.valhalla}/isochrone`, {
      locations: [{ lat, lon }], costing: "pedestrian", contours: [{ time: 5 }, { time: 10 }, { time: 15 }], polygons: true, denoise: 0.3, generalize: 15,
    });
    res.iso = iso.features.map((f) => ({ min: f.properties.contour, geometry: f.geometry }));
    const c10 = res.iso.find((f) => f.min === 10), c15 = res.iso.find((f) => f.min === 15);
    for (const cat of ["discounter", "supermarket", "gym", "pharmacy"]) {
      const list = poisOf(cat);
      res.within[cat] = {
        10: c10 ? list.filter((p) => inGeom(p.lon, p.lat, c10.geometry)).length : null,
        15: c15 ? list.filter((p) => inGeom(p.lon, p.lat, c15.geometry)).length : null,
      };
    }
  } catch (e) { res.errors.push(`Walking areas: ${e.message}`); }

  // 2) real walking times to the nearest candidates (by air) of each category
  const groups = [];
  for (const cat of ["discounter", "gym", "supermarket", "pharmacy", ...EXTRA_CATS]) {
    groups.push({ key: cat, cat, cands: nearestByAir(poisOf(cat), lat, lon, EXTRA_CATS.includes(cat) ? 3 : 5) });
  }
  res.region = regionAt(lat);
  groups.push({ key: "stationMain", cat: "station", cands: nearestByAir(DATA.stations, lat, lon, 4, (s) => mainDirect(s, res.region)) });
  groups.push({ key: "stationDdf", cat: "station", cands: nearestByAir(DATA.stations, lat, lon, 3, (s) => s.direct?.duesseldorf) });
  groups.push({ key: "tram", cat: "tram", cands: nearestByAir(poisOf("tram"), lat, lon, 4) });
  const targets = [];
  for (const g of groups) for (const c of g.cands) { c.ti = targets.length; targets.push({ lat: c.p.lat, lon: c.p.lon }); }
  let times = null;
  if (targets.length) {
    try {
      // the public server limits matrix size, so ask in chunks
      times = [];
      for (let i = 0; i < targets.length; i += 25) {
        const m = await postJSON(`${CFG.valhalla}/sources_to_targets`, { sources: [{ lat, lon }], targets: targets.slice(i, i + 25), costing: "pedestrian" });
        times.push(...m.sources_to_targets[0]);
      }
    } catch (e) { res.errors.push(`Walking times: ${e.message} (showing straight-line estimates)`); }
  }
  for (const g of groups) {
    let best = null;
    for (const c of g.cands) {
      const t = times?.[c.ti];
      // fallback: straight line × 1.3 detour at 4.8 km/h
      const sec = t?.time ?? (c.d * 1.3) / (4.8 / 3.6);
      const dist = t?.distance != null ? t.distance * 1000 : c.d * 1.3;
      if (!best || sec < best.sec) best = { name: c.p.name, lat: c.p.lat, lon: c.p.lon, sec, dist, estimated: !t, cat: g.cat };
      if (best.name === c.p.name && best.lat === c.p.lat) best.ref = c.p;
    }
    if (best) {
      const p = best.ref;
      if (p?.price) best.price = p.price;
      if (p?.direct) best.direct = p.direct;
      if (p?.lines) best.lines = p.lines;
      delete best.ref;
    }
    res.nearest[g.key] = best;
  }

  // 2b) which Stadtteil is this? (for rent comparison)
  try {
    const r = await getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=16&addressdetails=1`, { headers: { "Accept-Language": "de" } }, 10000);
    const ad = r.address || {};
    res.area = { suburb: ad.suburb || ad.quarter || null, district: ad.city_district || ad.borough || null, quarter: ad.quarter || null };
  } catch (e) { res.area = null; }

  // 3) commute to work: public transport, bike, walk
  res.commute = {};
  const when = nextWeekdayISO(settings.arrive);
  res.commute.date = when.date;
  try {
    const url = `${CFG.transitous}?fromPlace=${lat},${lon}&toPlace=${settings.workLat},${settings.workLon}&time=${encodeURIComponent(when.iso)}&arriveBy=true${transitModesParam()}`;
    const d = await getJSON(url);
    const its = (d.itineraries || []);
    if (its.length) {
      // fastest connection, but leave as late as possible if a later one is within 5 min of it
      const fastest = Math.min(...its.map((x) => x.duration));
      const it = its.filter((x) => x.duration <= fastest + 300).reduce((a, b) => (new Date(b.startTime) > new Date(a.startTime) ? b : a));
      res.commute.transit = {
        sec: it.duration, transfers: it.transfers, dep: hhmmBerlin(it.startTime), arr: hhmmBerlin(it.endTime),
        legs: it.legs.map((l) => ({
          mode: l.mode, line: l.displayName || l.routeShortName || "", ref: l.routeShortName || "", headsign: l.headsign || "",
          color: l.routeColor ? `#${l.routeColor}` : null, from: l.from?.name, to: l.to?.name, sec: l.duration,
          dep: hhmmBerlin(l.startTime), arr: hhmmBerlin(l.endTime), dist: l.distance,
          track: l.from?.track || l.from?.scheduledTrack || "",
          fromPt: l.from && [l.from.lat, l.from.lon], toPt: l.to && [l.to.lat, l.to.lon],
          stops: (l.intermediateStops || []).map((x) => [+x.lat.toFixed(5), +x.lon.toFixed(5), x.name]),
          geom: l.legGeometry?.points ? simplifyLine(decodePolyline(l.legGeometry.points, l.legGeometry.precision || 6)) : null,
        })),
      };
    }
    if (d.direct?.length) res.commute.walkDirect = d.direct[0].duration;
  } catch (e) { res.errors.push(`Public transport: ${e.message}`); }
  // 3b) getting home after a Friday night out in Köln (leave Köln Hbf after 00:30 Saturday)
  try {
    const sat = nextWeekdayISO("00:30", 6);
    const d = await getJSON(`${CFG.transitous}?fromPlace=50.94303,6.958727&toPlace=${lat},${lon}&time=${encodeURIComponent(sat.iso)}${transitModesParam()}`);
    const it = (d.itineraries || [])[0];
    if (it) {
      res.night = {
        dep: hhmmBerlin(it.startTime), arr: hhmmBerlin(it.endTime), sec: it.duration, transfers: it.transfers,
        lines: it.legs.filter((l) => l.mode !== "WALK").map((l) => l.displayName || l.routeShortName || l.mode),
      };
    }
  } catch (e) { res.errors.push(`Night connection: ${e.message}`); }

  for (const costing of ["bicycle", "pedestrian"]) {
    try {
      const r = await postJSON(`${CFG.valhalla}/route`, { locations: [{ lat, lon }, { lat: settings.workLat, lon: settings.workLon }], costing, units: "kilometers" });
      res.commute[costing === "bicycle" ? "bike" : "walk"] = { sec: r.trip.summary.time, km: r.trip.summary.length };
    } catch (e) { res.errors.push(`${costing} route: ${e.message}`); }
  }
  return res;
}

function scoreOf(an) {
  if (!an) return null;
  const mins = {
    discounter: an.nearest.discounter && an.nearest.discounter.sec / 60,
    gym: an.nearest.gym && an.nearest.gym.sec / 60,
    station: an.nearest.stationMain && an.nearest.stationMain.sec / 60,
    commute: an.commute?.transit ? Math.min(an.commute.transit.sec, an.commute.walk?.sec ?? Infinity) / 60 : an.commute?.walk ? an.commute.walk.sec / 60 : null,
    pharmacy: an.nearest.pharmacy && an.nearest.pharmacy.sec / 60,
  };
  let sum = 0, wsum = 0;
  for (const [k, w] of Object.entries(settings.weights)) {
    if (!w) continue;
    sum += w * partScore(mins[k], SCORE_KEYS[k].good, SCORE_KEYS[k].bad);
    wsum += w;
  }
  return wsum ? Math.round((sum / wsum) * 100) : null;
}
const scoreClass = (s) => (s == null ? "" : s >= 70 ? "good" : s >= 45 ? "ok" : "bad");

// ---------- rent check ----------
// Cold rent per m² (entered, or estimated from warm rent) vs typical asking rents of the area.
function rentCheck(a, area, region = regionAt(a.lat)) {
  const R = DATA.rents?.regions?.[region];
  if (!R || !a.size) return null;
  const utilities = DATA.rents.utilities_eur_m2;
  let cold = a.coldRent, estimated = false;
  if (!cold && a.rent) { cold = a.rent - utilities * a.size; estimated = true; }
  if (!cold || cold <= 0) return null;
  const sqm = cold / a.size;
  const norm = (s) => (s || "").toLowerCase().replace(/[^a-zäöüß]/g, "");
  const find = (name) => name && Object.entries(R.areas).find(([k]) => norm(k) === norm(name)) ||
    name && Object.entries(R.areas).find(([k]) => norm(name).includes(norm(k)));
  let hit = null;
  for (const n of [area?.quarter, area?.suburb, area?.district]) { hit = find(n); if (hit) break; }
  const [areaName, vals] = hit || [`${R.name} (city average)`, R.city];
  const vs = vals.map((x) => x.v);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const verdict = sqm < lo * 0.92 ? "cheap" : sqm > hi * 1.08 ? "expensive" : "typical";
  const srcs = [...new Set(vals.map((x) => x.s))].map((s) => R.sources[s]).filter(Boolean);
  return { sqm, cold, estimated, areaName, lo, hi, verdict, srcs, matched: !!hit, suburb: area?.suburb, official: R.official };
}
const VERDICT = { cheap: ["good", "Below typical"], typical: ["ok", "Typical"], expensive: ["bad", "Above typical"] };

// ---------- rendering ----------
function renderApts() {
  const ul = $("#apt-list");
  $("#no-apts").hidden = apts.length > 0;
  document.body.classList.toggle("has-apts", apts.length > 0);
  $("#apt-count").textContent = apts.length ? `(${apts.length})` : "";
  ul.innerHTML = "";
  aptLayer.clearLayers();
  apts.forEach((a, i) => {
    const sc = a.analysis?.key === analysisKey() ? scoreOf(a.analysis) : null;
    const li = document.createElement("li");
    li.className = `apt${a.id === selectedId ? " selected" : ""}`;
    const meta = [a.rent ? eur(a.rent) : a.coldRent ? `${eur(a.coldRent)} kalt` : "", a.size ? `${a.size} m²` : "", a.rooms ? `${a.rooms} Zi.` : "", a.rent && a.size ? `${(a.rent / a.size).toFixed(1)} €/m²` : ""].filter(Boolean).join(" · ");
    const by = a.by && a.by !== store.get("myName", "") ? ` <span class="by">· ${esc(a.by)}</span>` : "";
    li.innerHTML = `<span class="num">${i + 1}</span><span class="title">${esc(a.label || a.addr)}</span>
      <span class="score ${scoreClass(sc)}" title="Score 0–100 based on your priorities">${sc ?? "…"}</span>
      <span class="meta">${esc(meta || a.addr)}${by}</span>`;
    li.addEventListener("click", () => toggleApt(a.id));
    ul.appendChild(li);
    L.marker([a.lat, a.lon], {
      icon: L.divIcon({ className: "", html: `<div class="marker-apt${a.id === selectedId ? " selected" : ""}"><span>${i + 1}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] }),
      zIndexOffset: a.id === selectedId ? 2000 : 1500,
    }).on("click", () => toggleApt(a.id)).bindTooltip(esc(a.label || a.addr), { direction: "top", offset: [0, -28] }).addTo(aptLayer);
  });
  if (preview) {
    L.marker([preview.lat, preview.lon], {
      icon: L.divIcon({ className: "", html: `<div class="marker-apt preview${selectedId === PREVIEW ? " selected" : ""}"><span>?</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] }),
      zIndexOffset: 2100,
    }).on("click", () => toggleApt(PREVIEW)).bindTooltip(`${esc(preview.label || preview.addr)} · not saved`, { direction: "top", offset: [0, -28] }).addTo(aptLayer);
  }
}

$("#detail").addEventListener("click", (e) => {
  if (e.target.closest(".close-detail")) deselectApt();
  else if (e.target.closest("#save-preview")) savePreview();
  else if (e.target.closest("#edit-apt")) { const a = curApt(); if (a) openAptDialog(a); }
  else if (e.target.closest(".pill, a, details")) return;
  else if (e.target.closest('[data-route][role="button"]')) toggleRoute();
  else if (e.target.closest(".near")) showNearby(e.target.closest(".near"));
});
$("#detail").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  if (e.target.matches('[data-route][role="button"]')) { e.preventDefault(); toggleRoute(); }
  else if (e.target.matches(".near")) { e.preventDefault(); showNearby(e.target); }
});
// Draw / hide the commute of the selected apartment on the map.
function toggleRoute(force) {
  const a = curApt();
  const t = a?.analysis?.commute?.transit;
  const show = force ?? routeShownFor !== a?.id;
  routeLayer.clearLayers();
  routeShownFor = null;
  if (a && t && show) {
    drawRoute(a, t);
    routeShownFor = a.id;
  }
  if (a) renderDetail(a, false);
}
function drawRoute(a, t) {
  const pts = [];
  const walkColor = cssVar("--text") || "#333";
  const transit = t.legs.filter((l) => l.mode !== "WALK");
  let side = 0; // alternate label sides so nearby stops don't overlap
  for (const l of t.legs) {
    const g = l.geom || (l.fromPt && l.toPt ? [l.fromPt, l.toPt] : null);
    if (!g) continue;
    pts.push(...g);
    if (l.mode === "WALK") {
      L.polyline(g, { pane: "route", color: walkColor, weight: 4, opacity: 0.8, dashArray: "1 8", lineCap: "round", interactive: false }).addTo(routeLayer);
      continue;
    }
    const col = l.color || "#1f5fbf";
    L.polyline(g, { pane: "route", color: "#fff", weight: 9, opacity: 0.95, interactive: false }).addTo(routeLayer);
    L.polyline(g, { pane: "route", color: col, weight: 5.5, opacity: 1 })
      .bindTooltip(`${esc(l.ref || l.line)} ${esc(l.from)} → ${esc(l.to)}`, { sticky: true }).addTo(routeLayer);
    for (const [la, lo, nm] of l.stops || []) {
      L.circleMarker([la, lo], { pane: "route", radius: 3.5, color: col, weight: 2, fillColor: "#fff", fillOpacity: 1 })
        .bindTooltip(esc(nm), { direction: "top" }).addTo(routeLayer);
    }
    // where you get on and off
    // where you get on, and where you finally get off (a change is labelled by the next boarding)
    const board = (pt, label) => {
      const right = side++ % 2 === 0;
      L.circleMarker(pt, { pane: "route", radius: 6.5, color: col, weight: 3, fillColor: "#fff", fillOpacity: 1 })
        .bindTooltip(label, { permanent: true, direction: right ? "right" : "left", offset: [right ? 8 : -8, 0], className: "route-label" }).addTo(routeLayer);
    };
    if (l.fromPt) board(l.fromPt, `${esc(l.dep)} ${esc(l.ref || l.line)} ${esc(l.from)}${l.track ? ` · Gl. ${esc(l.track)}` : ""}`);
    if (l.toPt && l === transit[transit.length - 1]) board(l.toPt, `${esc(l.arr)} off at ${esc(l.to)}`);
    else if (l.toPt) L.circleMarker(l.toPt, { pane: "route", radius: 5, color: col, weight: 3, fillColor: "#fff", fillOpacity: 1 }).bindTooltip(`${esc(l.arr)} ${esc(l.to)}`, { direction: "top" }).addTo(routeLayer);
  }
  if (pts.length) {
    const phone = matchMedia("(max-width: 760px)").matches;
    map.fitBounds(L.latLngBounds(pts), { padding: phone ? [24, 24] : [60, 60], maxZoom: 16 });
  }
}
// Clicking the selected apartment again hides its walking areas and details.
function toggleApt(id) {
  if (id === selectedId) deselectApt(); else selectApt(id);
}
function deselectApt() {
  if (selectedId === PREVIEW) preview = null; // closing a looked-up address forgets it
  selectedId = null;
  routeLayer.clearLayers();
  routeShownFor = null;
  isoLayer.clearLayers();
  highlightLayer.clearLayers();
  $("#detail").hidden = true;
  document.body.classList.remove("detail-open");
  renderApts();
  $("#panel").scrollTop = 0;
}
async function selectApt(id, opts = {}) {
  if (routeShownFor && routeShownFor !== id) { routeLayer.clearLayers(); routeShownFor = null; }
  if (id !== PREVIEW) preview = null; // one look-up at a time; opening a saved apartment drops it
  selectedId = id;
  const a = getApt(id);
  if (!a) return;
  renderApts();
  const panel = $("#panel");
  if (!opts.keepView) panel.scrollTop = 0;
  if (panel.classList.contains("collapsed")) panel.classList.remove("collapsed");
  if (!opts.keepView && !map.getBounds().pad(-0.1).contains([a.lat, a.lon])) map.setView([a.lat, a.lon], Math.max(map.getZoom(), 14));
  if (a.analysis?.key !== analysisKey()) {
    renderDetail(a, true);
    try {
      a.analysis = await analyze(a);
      if (id !== PREVIEW) saveApts(false);
    } catch (e) {
      console.error(e);
      toast(`Analysis failed: ${e.message}`);
    }
    if (selectedId !== id) return;
    renderApts();
  }
  renderDetail(a, false);
  drawAnalysis(a);
  const outer = a.analysis?.iso?.find((f) => f.min === 15);
  if (outer && !opts.keepView) map.fitBounds(L.geoJSON(outer.geometry).getBounds().pad(0.15), { maxZoom: 16 });
  if (!opts.keepView) $("#panel").scrollTop = 0;
  analyzeRest();
}

// Analyse other apartments one by one in the background so scores/compare are complete.
let restRunning = false;
async function analyzeRest() {
  if (restRunning) return;
  restRunning = true;
  try {
    for (const a of apts) {
      if (a.analysis?.key === analysisKey()) continue;
      try { a.analysis = await analyze(a); saveApts(false); renderApts(); } catch (e) { console.warn("background analysis", e); }
    }
  } finally { restRunning = false; }
}

function drawAnalysis(a) {
  isoLayer.clearLayers();
  highlightLayer.clearLayers();
  const an = a.analysis;
  if (!an) return;
  if (an.iso && $("#iso-toggle").checked) {
    const shades = { 15: 0.08, 10: 0.12, 5: 0.18 };
    for (const f of [...an.iso].sort((x, y) => y.min - x.min)) {
      L.geoJSON(f.geometry, { interactive: false, style: { color: cssVar("--accent"), weight: 1.5, opacity: 0.7, fillColor: cssVar("--accent"), fillOpacity: shades[f.min] ?? 0.1, dashArray: f.min === 15 ? "4 4" : null } }).addTo(isoLayer);
    }
  }
  for (const key of ["discounter", "gym", "stationMain"]) {
    const n = an.nearest[key];
    if (!n) continue;
    const color = cssVar(CATS[n.cat].color);
    L.polyline([[a.lat, a.lon], [n.lat, n.lon]], { color, weight: 2, dashArray: "2 6", interactive: false }).addTo(highlightLayer);
    L.circleMarker([n.lat, n.lon], { radius: 13, color, weight: 2.5, fill: false, interactive: false }).addTo(highlightLayer);
  }
}
$("#iso-toggle").addEventListener("change", () => { const a = curApt(); if (a) drawAnalysis(a); });

// One nearby place as a tile: tap to show it on the map next to the apartment.
function tile(cat, label, p, sub = "") {
  const c = CATS[cat];
  const g = c.good != null ? grade(p.sec / 60, c.good, c.bad) : grade(p.sec / 60, 5, 15);
  return `<div class="near" role="button" tabindex="0" data-lat="${p.lat}" data-lon="${p.lon}" data-cat="${cat}" title="Show on the map">
    <span class="near-top"><span class="ico">${c.icon}</span><span class="near-what">${label}</span><span class="val ${g}">${fmtMin(p.sec)}${p.estimated ? "*" : ""}</span></span>
    <span class="near-name">${esc(p.name)}</span>${sub ? `<span class="near-sub">${sub}</span>` : ""}</div>`;
}
function renderDetail(a, loading) {
  const el = $("#detail");
  el.hidden = false;
  document.body.classList.add("detail-open");
  const an = a.analysis?.key === analysisKey() ? a.analysis : null;
  const sc = scoreOf(an);
  const g = (q) => `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lon}&destination=${q}`;
  const ext = (href, text) => `<a class="btn small ghost" href="${esc(href)}" target="_blank" rel="noopener">${text} ↗</a>`;
  const look = a.id === PREVIEW;
  const head = `<div class="detail-nav"><button type="button" class="btn ghost small close-detail" title="${look ? "Close (Esc)" : "Back to the list (Esc)"}">${look && !apts.length ? "✕ Close" : "← All apartments"}</button></div>
    <div class="detail-head"><div class="detail-title"><h3>${esc(a.label || "Apartment")}</h3>
      <div class="small muted">${esc(a.addr)}${a.approx ? ' · <span title="The listing did not give the street; distances are approximate.">≈ approximate location</span>' : ""}${a.by ? ` · added by ${esc(a.by)}` : ""}${look ? ' · <span class="tag">not saved</span>' : ""}</div></div>
      ${sc != null ? `<div class="big-score ${scoreClass(sc)}" title="Score 0–100: how well this place matches your priorities (⋯ → Settings → Importance)">${sc}<small>score</small></div>` : ""}</div>
    <div class="detail-actions">${look ? '<button class="btn small primary" id="save-preview" type="button">＋ Save as apartment</button>' : '<button class="btn small" id="edit-apt" type="button">Edit</button>'}${a.url ? ext(a.url, "Listing") : ""}${ext(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${a.lat},${a.lon}`, "Street View")}</div>
    ${a.notes ? `<p class="notes">${esc(a.notes)}</p>` : ""}`;

  // rent card
  const rc = an ? rentCheck(a, an.area) : null;
  let rent = "";
  if (a.rent || a.coldRent || a.size || a.rooms) {
    const facts = [a.coldRent && a.rent ? `${eur(a.coldRent)} cold` : "", a.size ? `${a.size} m²` : "", a.rooms ? `${a.rooms} rooms` : "", a.rent && a.size ? `${(a.rent / a.size).toFixed(2)} €/m²` : "", a.available ? `from ${esc(a.available)}` : ""].filter(Boolean).join(" · ");
    let check = "";
    if (rc) {
      const [cls, word] = VERDICT[rc.verdict];
      check = `<div class="rentcheck"><span class="tag ${cls}">${word}</span> <b>${rc.sqm.toFixed(2)} €/m²</b> cold${rc.estimated ? " (est.)" : ""} <span class="muted">vs. ${rc.lo.toFixed(2)}${rc.hi !== rc.lo ? "–" + rc.hi.toFixed(2) : ""} typical in ${esc(rc.areaName)}</span>
        <details class="src"><summary>How is this checked?</summary>Cold rent${rc.estimated ? " (estimated: warm − ~" + DATA.rents.utilities_eur_m2 + " €/m² utilities)" : ""} compared with typical asking rents for new listings${!rc.matched && rc.suburb ? ` (no data for ${esc(rc.suburb)}, so the city average)` : ""}. Sources: ${rc.srcs.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join(", ")} · <a href="${esc(rc.official.url)}" target="_blank" rel="noopener" title="${esc(rc.official.label)}">${esc(rc.official.short)}</a></details></div>`;
    } else if (an?.area?.suburb) {
      check = `<div class="small muted">${esc(an.area.suburb)}: ${a.size ? "add the rent to compare it with the area." : "add size (m²) and rent to compare with typical rents."}</div>`;
    }
    rent = `<div class="card"><div class="card-row"><span class="card-label">💶 Rent</span><span class="big">${a.rent ? `${eur(a.rent)} <small>warm</small>` : a.coldRent ? `${eur(a.coldRent)} <small>cold</small>` : "–"}</span></div>
      ${facts ? `<div class="small muted">${facts}</div>` : ""}${check}</div>`;
  } else if (look && an) {
    // no rent yet: show what is typical in the area instead
    const t = rentCheck({ lat: a.lat, size: 1, coldRent: 1 }, an.area);
    if (t) rent = `<div class="card"><div class="card-row"><span class="card-label">💶 Typical rent here</span><span class="big">${t.lo.toFixed(1)}${t.hi !== t.lo ? "–" + t.hi.toFixed(1) : ""} <small>€/m² cold</small></span></div>
      <div class="small muted">${esc(t.areaName)} · so 60 m² ≈ ${Math.round(t.lo * 6) * 10}${t.hi !== t.lo ? "–" + Math.round(t.hi * 6) * 10 : ""} € cold</div></div>`;
  }
  if (loading || !an) {
    el.innerHTML = `${head}${rent}<p class="small muted"><span class="spinner"></span> Calculating walking areas, distances and commute…</p>`;
    return;
  }
  const n = an.nearest;
  const w = an.within || {};
  const region = an.region || regionAt(a.lat);

  // commute card
  const c = an.commute || {};
  const t = c.transit;
  const others = [c.bike ? `🚲 ${fmtMin(c.bike.sec)}` : "", c.walk && c.walk.sec < 3600 ? `🚶 ${fmtMin(c.walk.sec)}` : ""].filter(Boolean).join(" · ");
  let commute = "";
  if (t) {
    const shown = routeShownFor === a.id;
    const pill = (l) => `<span class="pill clickable" data-ref="${esc(l.ref || l.line)}" data-mode="${esc(l.mode)}" title="Show the whole line on the map"${l.color ? ` style="background:${esc(l.color)};color:${textOn(l.color)}"` : ""}>${esc(l.ref || l.line || l.mode)}</span>`;
    const chain = t.legs.map((l) => (l.mode === "WALK" ? `<span class="walk" title="walk ${fmtMin(l.sec)}">🚶<small>${Math.max(1, Math.round(l.sec / 60))}</small></span>` : pill(l))).join('<span class="sep">›</span>');
    const steps = t.legs.map((l) => (l.mode === "WALK"
      ? `<li class="walk">${esc(l.dep)} 🚶 walk ${fmtMin(l.sec)}${l.dist ? ` (${fmtDist(l.dist)})` : ""} → ${esc(l.to === "END" ? settings.workName : l.to)}</li>`
      : `<li>${esc(l.dep)} ${pill(l)} ${esc(l.from)}${l.track ? ` <span class="muted">(Gl. ${esc(l.track)})</span>` : ""} → ${esc(l.to)} <span class="muted">· ${fmtMin(l.sec)}${l.stops?.length ? `, ${l.stops.length} stop${l.stops.length === 1 ? "" : "s"}` : ""}${l.headsign ? `, towards ${esc(l.headsign)}` : ""}</span></li>`)).join("");
    const hasGeom = t.legs.some((l) => l.geom || l.fromPt);
    commute = `<div class="card commute" data-route="1"${hasGeom ? ' role="button" tabindex="0" title="Tap to show the journey on the map"' : ""}>
      <div class="card-row"><span class="card-label">💼 To ${esc(settings.workName)}</span><span class="big val ${grade(t.sec / 60, 15, 50)}">${fmtMin(t.sec)}</span></div>
      <div class="small muted">Leave ${t.dep}, arrive ${t.arr} · ${t.transfers} transfer${t.transfers === 1 ? "" : "s"}${others ? ` · ${others}` : ""}</div>
      <div class="chain">${chain}</div>
      <div class="row gap-s wrap">${hasGeom ? `<button type="button" class="btn small ${shown ? "primary" : ""} route-btn">${shown ? "Hide route" : "Show route on map"}</button>` : ""}
      <a class="btn small ghost" href="${g(`${settings.workLat},${settings.workLon}`)}&travelmode=transit" target="_blank" rel="noopener">Google Maps ↗</a></div>
      <details class="steps-d"${shown ? " open" : ""}><summary>Step by step</summary><ol class="journey">${steps}</ol></details></div>`;
  } else if (others) {
    commute = `<div class="card"><div class="card-row"><span class="card-label">💼 To ${esc(settings.workName)}</span><span class="small muted">${others}</span></div><div class="small muted">No public transport connection found.</div></div>`;
  }

  // nearby tiles
  const within = (cat) => (w[cat]?.[10] != null ? `${w[cat][10]} within 10 min` : "");
  const tiles = [];
  if (n.discounter) tiles.push(tile("discounter", "Discounter", n.discounter, within("discounter")));
  if (n.gym) tiles.push(tile("gym", "Gym", n.gym, n.gym.price ? `${eur(n.gym.price.monthly_eur)}/month` : within("gym")));
  const st = n.stationMain;
  const md = st ? mainDirect(st, region) : null;
  if (st) tiles.push(tile("station", `Train → ${REGIONS[region].other}`, st, md ? `${md.trips_per_day}×/day, ${md.fastest_min} min` : ""));
  let tramLines = "";
  if (n.tram) {
    // which Stadtbahn/tram lines stop here (matched by stop name and proximity)
    const served = (LINES.rail || []).filter((l) => l.mode === "tram" && l.stops.some(([la, lo, nm]) =>
      flatDist(la, lo, n.tram.lat, n.tram.lon) < 250 && (nm.includes(n.tram.name) || n.tram.name.includes(nm.replace(/^(Bonn|Köln)[ -]/, "")))));
    tramLines = served.map((l) => `<span class="pill clickable" data-ref="${esc(l.ref)}" data-mode="TRAM" title="Show the line on the map">${esc(l.ref)}</span>`).join("");
    tiles.push(tile("tram", "Stadtbahn", n.tram, tramLines ? `Lines ${tramLines}` : ""));
    if (served.some((l) => l.ref === "16" || l.ref === "18")) tramLines = `Stadtbahn 16/18 from ${esc(n.tram.name)} run direct to ${REGIONS[region].other} (≈60 min).`;
    else tramLines = "";
  }
  if (n.supermarket) tiles.push(tile("supermarket", "Supermarket", n.supermarket, within("supermarket")));
  if (n.pharmacy) tiles.push(tile("pharmacy", "Pharmacy", n.pharmacy));
  const extra = EXTRA_CATS.filter((k) => n[k]).map((k) => tile(k, CATS[k].one.replace(/ \(.*\)/, ""), n[k]));

  // train details (folded)
  const tr = [];
  if (st) {
    const d = st.direct || {};
    const parts = [];
    if (md) parts.push(`${esc(md.label)} ${md.trips_per_day}×/day, fastest ${md.fastest_min} min`);
    if (d.duesseldorf) parts.push(`Düsseldorf ${d.duesseldorf.trips_per_day}×/day, ${d.duesseldorf.fastest_min} min`);
    tr.push(`<li><b>${esc(st.name)}</b> (${fmtMin(st.sec)} walk): direct to ${parts.join(" · ") || "–"}</li>`);
    const kb = md?.back;
    if (kb) tr.push(`<li>Last direct train back from ${esc(md.label)}: ${gtfsTime(kb.wd?.last)} on weekdays, Fri ${gtfsTime(kb.fri?.last)}, Sat ${gtfsTime(kb.sat?.last)}. Weekend: ${md.sat?.trips ?? "–"} trains Sat, ${md.sun?.trips ?? "–"} Sun.</li>`);
  }
  const sd = n.stationDdf;
  if (sd && (!st || sd.name !== st.name)) tr.push(`<li>To Düsseldorf: <b>${esc(sd.name)}</b> (${fmtMin(sd.sec)} walk), direct ${sd.direct.duesseldorf.trips_per_day}×/day, fastest ${sd.direct.duesseldorf.fastest_min} min</li>`);
  if (tramLines) tr.push(`<li>${tramLines}</li>`);
  if (an.night) {
    const nt = an.night;
    tr.push(`<li>Home from Köln Hbf on a Friday night after 00:30: next departs ${nt.dep}, arrives ${nt.arr} · ${nt.transfers} transfer${nt.transfers === 1 ? "" : "s"} · ${nt.lines.map(esc).join(" → ") || "walk"}</li>`);
  }
  const anyEst = Object.values(n).some((x) => x?.estimated);

  el.innerHTML = `${head}${commute}${rent}
    <h4 class="sec-title">Walking distance</h4>
    <div class="near-grid">${tiles.join("")}</div>
    ${extra.length ? `<details class="more-d"><summary>More nearby (${extra.length})</summary><div class="near-grid">${extra.join("")}</div></details>` : ""}
    ${tr.length ? `<details class="more-d"><summary>Trains: connections, last train home</summary><ul class="tr-list">${tr.join("")}</ul></details>` : ""}
    ${an.errors?.length ? `<p class="small" style="color:var(--bad)">${an.errors.map(esc).join("<br>")}</p>` : ""}
    <p class="small muted detail-foot">${anyEst ? "* straight-line estimate · " : ""}Commute on ${esc(c.date || "")} (Tue), arriving by ${esc(settings.arrive)} · <button class="linkish" id="reanalyze" type="button">Recalculate</button></p>`;
  el.querySelectorAll(".pill.clickable").forEach((p) => { p.onclick = (e) => { e.stopPropagation(); highlightByRef(p.dataset.ref, p.dataset.mode); }; });
  $("#reanalyze").onclick = () => { a.analysis = null; routeLayer.clearLayers(); routeShownFor = null; selectApt(a.id); };
}
// Tap a nearby tile: show the apartment and that place together, with a ring around the place.
function showNearby(tileEl) {
  const a = curApt();
  const lat = +tileEl.dataset.lat, lon = +tileEl.dataset.lon;
  if (!a || !lat) return;
  map.fitBounds(L.latLngBounds([[a.lat, a.lon], [lat, lon]]).pad(0.35), { maxZoom: 17 });
  const ring = L.circleMarker([lat, lon], { radius: 18, color: cssVar(CATS[tileEl.dataset.cat].color), weight: 3, fill: false, interactive: false, className: "pulse" }).addTo(map);
  setTimeout(() => ring.remove(), 2500);
}

// ---------- compare ----------
$("#compare-btn").addEventListener("click", () => {
  if (!apts.length) { toast("Add some apartments first."); return; }
  if (apts.some((a) => a.analysis?.key !== analysisKey())) toast("Some apartments are still being analysed. Reopen in a moment.");
  const rows = apts.map((a, i) => {
    const an = a.analysis?.key === analysisKey() ? a.analysis : null;
    const n = an?.nearest || {};
    return {
      rc: an ? rentCheck(a, an.area) : null, coldSqm: an ? rentCheck(a, an.area)?.sqm : null,
      i: i + 1, a, score: scoreOf(an), rent: a.rent, size: a.size, sqm: a.rent && a.size ? a.rent / a.size : null,
      disc: n.discounter?.sec, gym: n.gym?.sec, gymPrice: n.gym?.price?.monthly_eur, station: n.stationMain?.sec, stationName: n.stationMain?.name,
      transit: an?.commute?.transit?.sec, bike: an?.commute?.bike?.sec,
      discCount: an?.within?.discounter?.[10], gymCount: an?.within?.gym?.[10],
    };
  });
  const cols = [
    ["#", (r) => r.i], ["Apartment", (r) => esc(r.a.label || r.a.addr)], ["Score", (r) => r.score ?? "–", "score", "max"],
    ["Rent", (r) => eur(r.rent), "rent", "min"], ["Cold €/m²", (r) => (r.rc ? `${r.rc.sqm.toFixed(1)} <span class="val ${VERDICT[r.rc.verdict][0]}">${VERDICT[r.rc.verdict][1].toLowerCase()}</span>` : "–"), "coldSqm", "min"], ["m²", (r) => r.size ?? "", "size", "max"], ["Warm €/m²", (r) => (r.sqm ? r.sqm.toFixed(1) : ""), "sqm", "min"],
    ["🛒 Discounter", (r) => fmtMin(r.disc), "disc", "min"], ["🛒 in 10 min", (r) => r.discCount ?? "–", "discCount", "max"],
    ["🏋️ Gym", (r) => fmtMin(r.gym), "gym", "min"], ["🏋️ €/mo", (r) => eur(r.gymPrice), "gymPrice", "min"],
    ["🚆 Station→Köln/Bonn", (r) => (r.station != null ? `${fmtMin(r.station)} <span class="muted">${esc(r.stationName)}</span>` : "–"), "station", "min"],
    ["💼 Transit", (r) => fmtMin(r.transit), "transit", "min"], ["🚲 Bike", (r) => fmtMin(r.bike), "bike", "min"],
  ];
  const best = {};
  for (const [, , key, dir] of cols) {
    if (!key) continue;
    const vals = rows.map((r) => r[key]).filter((v) => v != null && v !== "");
    if (vals.length > 1) best[key] = dir === "min" ? Math.min(...vals) : Math.max(...vals);
  }
  $("#compare-table").innerHTML = `<thead><tr>${cols.map((c) => `<th>${c[0]}</th>`).join("")}</tr></thead><tbody>${rows.map((r) =>
    `<tr>${cols.map(([, fn, key]) => `<td class="${key && best[key] != null && r[key] === best[key] ? "best" : ""}">${fn(r)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("#compare-dialog").showModal();
});

// ---------- sync between devices (secret GitHub Gist) ----------
function tombstone(id) {
  const t = store.get("deletedApts", {});
  t[id] = Date.now();
  store.set("deletedApts", t);
}
const Sync = {
  api: "https://api.github.com",
  file: "bonn-apartments.json",
  desc: "Bonn Apartment Map – synced apartments (private)",
  timer: null, busy: false, again: false,
  get token() { return store.get("syncToken", null); },
  get gistId() { return store.get("syncGistId", null); },
  status(msg, cls = "") {
    const el = $("#sync-status");
    if (el) { el.textContent = msg; el.className = `small sync-status ${cls}`; }
    const d = $("#sync-dialog-status");
    if (d) d.textContent = msg;
  },
  async gh(path, opts = {}) {
    const r = await fetch(this.api + path, {
      cache: "no-cache", // GitHub sends max-age=60; revalidate so a partner's change shows up at once
      ...opts,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${this.token}`, "X-GitHub-Api-Version": "2022-11-28", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    });
    if (!r.ok) throw new Error(r.status === 401 ? "token invalid or expired" : r.status === 404 ? "gist not found (check the token has the 'gist' scope)" : `GitHub ${r.status}`);
    return r.status === 204 ? null : r.json();
  },
  async connect(token) {
    store.set("syncToken", token.trim());
    store.set("syncGistId", null);
    // Reuse an existing gist made by this app (e.g. on another device).
    for (let page = 1; page <= 5; page++) {
      const list = await this.gh(`/gists?per_page=100&page=${page}`);
      const hit = list.find((g) => g.description === this.desc && g.files[this.file]);
      if (hit) { store.set("syncGistId", hit.id); break; }
      if (list.length < 100) break;
    }
    if (!this.gistId) {
      const g = await this.gh("/gists", { method: "POST", body: JSON.stringify({ description: this.desc, public: false, files: { [this.file]: { content: JSON.stringify(this.local()) } } }) });
      store.set("syncGistId", g.id);
    }
    await this.run();
  },
  async join(token, gistId) {
    store.set("syncToken", token);
    store.set("syncGistId", gistId);
    await this.gh(`/gists/${gistId}`); // throws if the token/gist is wrong
    await this.run();
  },
  inviteLink() {
    const code = btoa(JSON.stringify({ t: this.token, g: this.gistId })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `${location.origin}${location.pathname}#join=${code}`;
  },
  disconnect() {
    store.set("syncToken", null);
    store.set("syncGistId", null);
    this.status("");
    renderSyncBadge();
  },
  local() {
    return {
      v: 1,
      apartments: apts.map(({ analysis, ...a }) => a),
      deleted: store.get("deletedApts", {}),
      settings,
    };
  },
  merge(remote) {
    const deleted = { ...(remote.deleted || {}) };
    for (const [id, t] of Object.entries(store.get("deletedApts", {}))) deleted[id] = Math.max(deleted[id] || 0, t);
    const byId = new Map();
    for (const a of [...(remote.apartments || []), ...apts]) {
      const cur = byId.get(a.id);
      if (!cur || (a.updatedAt || 0) > (cur.updatedAt || 0)) byId.set(a.id, a);
    }
    const localById = new Map(apts.map((a) => [a.id, a]));
    const merged = [];
    for (const a of byId.values()) {
      if (deleted[a.id] && deleted[a.id] >= (a.updatedAt || 0)) continue;
      const loc = localById.get(a.id);
      // keep the locally cached analysis if the location did not change
      merged.push(loc && loc.lat === a.lat && loc.lon === a.lon && loc.analysis ? { ...a, analysis: loc.analysis } : { ...a });
    }
    // order: by first creation on any device (stable list numbers everywhere)
    const order = new Map([...(remote.apartments || []), ...apts].map((a, i) => [a.id, i]));
    merged.sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0) || order.get(x.id) - order.get(y.id));
    const rs = remote.settings;
    const mergedSettings = rs && (rs.updatedAt || 0) > (settings.updatedAt || 0) ? { ...settings, ...rs } : settings;
    return { apartments: merged, deleted, settings: mergedSettings };
  },
  schedule() {
    if (!this.token) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 1500);
  },
  async run() {
    if (!this.token || !this.gistId) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    this.status("Syncing…");
    try {
      const g = await this.gh(`/gists/${this.gistId}`);
      const f = g.files[this.file];
      let remote = {};
      if (f) {
        const text = f.truncated ? await (await fetch(f.raw_url)).text() : f.content;
        try { remote = JSON.parse(text || "{}"); } catch { remote = {}; }
      }
      const m = this.merge(remote);
      const strip = (list) => JSON.stringify(list.map(({ analysis, ...a }) => a));
      const aptsChanged = strip(m.apartments) !== strip(apts);
      const before = new Set(apts.map((a) => a.id));
      const arrived = m.apartments.filter((a) => !before.has(a.id) && !(this.seen || new Set()).has(a.id));
      const settingsChanged = JSON.stringify(m.settings) !== JSON.stringify(settings);
      apts = m.apartments;
      store.set("deletedApts", m.deleted);
      settings = m.settings;
      store.set("settings", settings);
      store.set("apartments", apts);
      const out = this.local();
      if (JSON.stringify(out) !== JSON.stringify({ v: 1, apartments: remote.apartments, deleted: remote.deleted, settings: remote.settings })) {
        await this.gh(`/gists/${this.gistId}`, { method: "PATCH", body: JSON.stringify({ files: { [this.file]: { content: JSON.stringify(out) } } }) });
      }
      if (settingsChanged) drawWork();
      if (selectedId && selectedId !== PREVIEW && !apts.some((a) => a.id === selectedId)) { deselectApt(); }
      if (aptsChanged || settingsChanged) {
        renderApts();
        analyzeRest();
        const sel = curApt();
        if (sel && !$("#detail").hidden) renderDetail(sel, false);
      }
      // a first sync on a new device brings everything in: no toast for that
      if (this.seen && arrived.length) {
        const who = [...new Set(arrived.map((a) => a.by).filter(Boolean))].join(" & ");
        toast(`${arrived.length} new apartment${arrived.length === 1 ? "" : "s"}${who ? ` from ${who}` : ""}`, 5000);
      }
      this.seen = new Set(apts.map((a) => a.id));
      this.status(`Synced ${new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`, "ok");
    } catch (e) {
      console.warn("sync", e);
      this.status(`Sync failed: ${e.message}`, "err");
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; this.run(); }
    }
  },
};
function renderSyncBadge() {
  const el = $("#sync-status");
  if (el) el.hidden = !Sync.token;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") Sync.run(); });
// pick up the other person's changes while the map is open
setInterval(() => { if (document.visibilityState === "visible" && !document.querySelector("dialog[open]")) Sync.run(); }, 60000);

function openSyncDialog(mode) {
  const on = !!Sync.token;
  const join = mode === "join";
  $("#sync-join").hidden = !join;
  $("#sync-connected").hidden = join || !on;
  $("#sync-setup").hidden = join || on;
  $("#sync-title").textContent = join ? "Join a shared list" : "Sync & share";
  $("#sync-token").value = "";
  $("#sync-dialog-status").textContent = "";
  $("#sync-name").value = $("#sync-join-name").value = store.get("myName", "");
  if (on && !join) $("#sync-invite").value = Sync.gistId ? Sync.inviteLink() : "";
  $("#sync-dialog").showModal();
}
const saveName = (v) => { store.set("myName", v.trim().slice(0, 20)); renderApts(); };
$("#sync-name").addEventListener("change", (e) => saveName(e.target.value));
$("#sync-copy").addEventListener("click", async () => {
  const link = $("#sync-invite").value;
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: "Our apartment map", url: link });
    else { await navigator.clipboard.writeText(link); toast("Invite link copied. Send it to your partner."); }
  } catch (e) {
    if (e.name === "AbortError") return;
    $("#sync-invite").select(); toast("Select the link and copy it.");
  }
});
// #join=… invite link from the partner
let pendingJoin = null;
function readJoinLink() {
  const m = location.hash.match(/^#join=([\w-]+)/);
  if (!m) return false;
  history.replaceState(null, "", location.pathname + location.search); // don't leave the token in the address bar
  try {
    const d = JSON.parse(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (!d.t || !d.g) throw new Error("incomplete");
    if (Sync.token === d.t && Sync.gistId === d.g) { toast("This device is already on the shared list."); return true; }
    pendingJoin = d;
    openSyncDialog("join");
  } catch { toast("This invite link looks broken. Ask for a new one."); }
  return true;
}
$("#sync-join-btn").addEventListener("click", async () => {
  if (!pendingJoin) return;
  saveName($("#sync-join-name").value);
  $("#sync-dialog-status").textContent = "Joining…";
  try {
    await Sync.join(pendingJoin.t, pendingJoin.g);
    pendingJoin = null;
    renderSyncBadge();
    $("#sync-dialog").close();
    toast(`You're on the shared list: ${apts.length} apartment${apts.length === 1 ? "" : "s"}.`);
    if (apts.length) map.fitBounds(L.latLngBounds(apts.map((a) => [a.lat, a.lon])).pad(0.3), { maxZoom: 15 });
  } catch (e) {
    store.set("syncToken", null); store.set("syncGistId", null);
    $("#sync-dialog-status").textContent = `Could not join: ${e.message}. The token may have expired: ask for a new link.`;
  }
});
$("#sync-connect").addEventListener("click", async () => {
  const t = $("#sync-token").value.trim();
  if (!t) return;
  $("#sync-dialog-status").textContent = "Connecting…";
  try {
    await Sync.connect(t);
    renderSyncBadge();
    $("#sync-dialog").close();
    toast("Sync is on. Open Sync & share again for your partner's invite link.");
  } catch (e) {
    store.set("syncToken", null);
    $("#sync-dialog-status").textContent = `Could not connect: ${e.message}`;
  }
});
$("#sync-now").addEventListener("click", () => Sync.run());
$("#sync-off").addEventListener("click", () => { Sync.disconnect(); $("#sync-dialog").close(); toast("Sync turned off on this device. Your apartments stay here."); });

// ---------- menu: export / import / settings ----------
function showMenu(open) {
  $("#menu").hidden = !open;
  $("#menu-btn").setAttribute("aria-expanded", open);
}
$("#menu-btn").addEventListener("click", (e) => { e.stopPropagation(); showMenu($("#menu").hidden); });
document.addEventListener("click", (e) => { if (!$("#menu").hidden && !e.target.closest("#menu")) showMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#menu").hidden) { showMenu(false); $("#menu-btn").focus(); } });
$("#menu").addEventListener("click", (e) => {
  const act = e.target.dataset.action;
  if (!act) return;
  showMenu(false);
  if (act === "export") {
    const blob = new Blob([JSON.stringify({ apartments: apts.map(({ analysis, ...a }) => a), settings }, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: `bonn-apartments-${new Date().toISOString().slice(0, 10)}.json` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (act === "import") $("#import-file").click();
  else if (act === "settings") openSettings();
  else if (act === "sync") openSyncDialog();
});
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    const incoming = (d.apartments || []).filter((a) => typeof a.lat === "number" && typeof a.lon === "number");
    let added = 0;
    for (const a of incoming) {
      if (apts.some((x) => x.id === a.id || (Math.abs(x.lat - a.lat) < 1e-5 && Math.abs(x.lon - a.lon) < 1e-5))) continue;
      apts.push({ ...a, id: a.id || Math.random().toString(36).slice(2, 10), updatedAt: Date.now() });
      added++;
    }
    if (d.settings && confirm("Also import settings (work place, priorities)?")) { settings = { ...settings, ...d.settings, updatedAt: Date.now() }; store.set("settings", settings); Sync.schedule(); drawWork(); }
    saveApts(); renderApts();
    toast(`Imported ${added} apartment${added === 1 ? "" : "s"}.`);
  } catch (err) { toast(`Import failed: ${err.message}`); }
  e.target.value = "";
});

function openSettings() {
  const f = $("#settings-form");
  f.elements.workName.value = settings.workName;
  f.elements.workAddr.value = settings.workAddr;
  f.elements.arrive.value = settings.arrive;
  $("#weights").innerHTML = Object.entries(SCORE_KEYS).map(([k, s]) =>
    `<label>${esc(s.label)} <input name="w_${k}" type="number" min="0" max="3" step="1" value="${settings.weights[k] ?? 0}"></label>`).join("");
  $("#settings-dialog").showModal();
}
$("#settings-dialog").addEventListener("close", async () => {
  if ($("#settings-dialog").returnValue !== "save") return;
  const f = $("#settings-form");
  const next = { ...settings, workName: f.elements.workName.value.trim(), arrive: f.elements.arrive.value, weights: {} };
  for (const k of Object.keys(SCORE_KEYS)) next.weights[k] = Number(f.elements[`w_${k}`].value) || 0;
  const addr = f.elements.workAddr.value.trim();
  if (addr !== settings.workAddr) {
    try {
      const [hit] = await geocode(addr, 1);
      if (!hit) throw new Error("address not found");
      [next.workLon, next.workLat] = hit.geometry.coordinates;
      next.workAddr = addr;
    } catch (e) { toast(`Could not find work address: ${e.message}`); return; }
  }
  settings = { ...next, updatedAt: Date.now() };
  store.set("settings", settings);
  Sync.schedule();
  drawWork(); renderApts(); renderHeat();
  if (selectedId) selectApt(selectedId);
});

// ---------- mobile panel ----------
$("#panel-toggle").addEventListener("click", () => {
  const p = $("#panel");
  if (p.classList.contains("expanded")) { p.classList.remove("expanded"); p.classList.add("collapsed"); }
  else if (p.classList.contains("collapsed")) p.classList.remove("collapsed");
  else p.classList.add("expanded");
  setTimeout(() => map.invalidateSize(), 250);
});

// ---------- boot ----------
(async function boot() {
  drawWork();
  renderApts();
  try { await loadData(); } catch (e) { console.error(e); toast(`Data load failed: ${e.message}`); }
  buildLayers();
  renderApts();
  await loadLines("rail"); // also used to list the lines at the nearest Stadtbahn stop
  initLines();
  if (curApt()) renderDetail(curApt(), false);
  if (store.get("heatOn", false)) { $("#heat-toggle").checked = true; setHeat(true); }
  renderSyncBadge();
  Sync.run();
  readJoinLink();
  const add = readAddLink();
  if (add) importListing(add, "link");
  if (apts.length) {
    const b = L.latLngBounds(apts.map((a) => [a.lat, a.lon])).extend([settings.workLat, settings.workLon]);
    map.fitBounds(b.pad(0.3), { maxZoom: 15 });
    analyzeRest();
  }
})();
