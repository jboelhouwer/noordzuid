// 3D-weergave met de fotorealistische 3D-beelden van Google (Maps JavaScript API, <gmp-map-3d>).
// Werkt net als de gewone kaart: zolang je niet fietst zie je de hele route van boven, tijdens een rit
// hangt de camera schuin achter het poppetje en kijkt mee in je rijrichting. Sleep je zelf, dan stopt
// het volgen tot je op de knop rechtsonder drukt (of, tijdens een rit, een halve minuut niets doet).
//
// Hiervoor is een eigen Google Maps API-sleutel nodig. Die staat alleen in de instellingen op dit
// apparaat en gaat alleen naar Google, bij het laden van de kaart. Google rekent per keer dat de
// 3D-kaart laadt, dus de kaart wordt maar één keer gemaakt en daarna alleen getoond of verborgen.

import { Cyclist } from './cyclist.js';
import { NAV_CAM } from './maps.js';

const FOV = 35;          // standaard beeldhoek van de 3D-kaart, verticaal in graden
const ML_CAM = 1.5;      // de gewone kaart (MapLibre) zet de camera op 1,5 × de schermhoogte van het midden
const EARTH = 40075016.686; // omtrek van de aarde in meters
const MIN_RANGE = 70, MAX_RANGE = 8000;
const LINE_W = 8;        // dikte van de routelijn in beeldpunten
const DONE_STEP = 200;   // zelfde opbouw van de paarse lijn als op de gewone kaart: lang stuk + kort staartje

let loading = null;      // de Google-bibliotheek laadt maar één keer per pagina
let current = null;      // de kaart die een sleutelfout van Google moet horen
let keyError = null;     // na een sleutelfout werkt 3D pas weer als je de app opnieuw opent

// Wat Google's foutcodes betekenen (https://developers.google.com/maps/documentation/javascript/error-messages)
const KEY_ERRORS = {
  InvalidKeyMapError: 'Google kent deze sleutel niet. Kijk of je hem goed hebt overgenomen bij Instellingen.',
  ApiNotActivatedMapError: 'De Maps JavaScript API staat nog niet aan in je Google Cloud-project.',
  ApiTargetBlockedMapError: 'Deze sleutel mag de Maps JavaScript API niet gebruiken. Voeg die API toe bij de beperkingen van de sleutel.',
  RefererNotAllowedMapError: 'Deze sleutel mag niet gebruikt worden op dit webadres. Voeg het adres toe bij de sleutel in Google Cloud.',
  BillingNotEnabledMapError: 'In je Google Cloud-project staat de facturering nog niet aan.',
  Onbekend: 'Google weigert de sleutel. Staat de Maps JavaScript API aan, en is dit webadres toegestaan bij de sleutel?',
  ExpiredKeyMapError: 'Deze sleutel is verlopen. Maak een nieuwe aan in Google Cloud.',
  DeletedApiProjectMapError: 'Het Google Cloud-project van deze sleutel bestaat niet meer.',
};

function keyFailure(code) {
  keyError = (KEY_ERRORS[code] || `Google Maps geeft een fout (${code}).`) + ' Open daarna de app opnieuw.';
  if (current) current.fail(keyError);
}

function loadGoogle(key) {
  if (window.google && google.maps && google.maps.importLibrary) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    window.__nzGoogleReady = () => resolve();
    // Google meldt een sleutelfout alleen in de console ("Google Maps JavaScript API error: RefererNotAllowedMapError");
    // die lezen we mee, zodat de app kan zeggen wat er mis is en terug kan naar de gewone kaart
    const log = console.error.bind(console);
    console.error = (...args) => {
      const m = /Google Maps JavaScript API error: (\w+)/.exec(String(args[0] || ''));
      if (m && /MapError$/.test(m[1])) keyFailure(m[1]);
      log(...args);
    };
    window.gm_authFailure = () => keyFailure('Onbekend');
    const q = new URLSearchParams({
      key, v: 'weekly', libraries: 'maps3d', language: 'nl', region: 'NL', loading: 'async', callback: '__nzGoogleReady',
    });
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?${q}`;
    s.async = true;
    s.onerror = () => { loading = null; s.remove(); reject(new Error('De 3D-kaart van Google kon niet laden. Heb je internet?')); };
    document.head.append(s);
  });
  return loading;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const RAD = Math.PI / 180;

export class EarthMap {
  // opts.overview: met het overzicht beginnen; opts.padding(): vrije ruimte rond de route in het overzicht;
  // opts.onError(tekst): de kaart werkt niet (sleutel, internet)
  constructor(el, route, start, key, opts = {}) {
    this.el = el;
    this.route = route;
    this.follow = true;
    this.lastInteract = 0;
    this.overview = opts.overview !== false;
    this.fitPending = this.overview;
    this.flyPending = 0;          // > 0: rustig naar de fietser vliegen, in zoveel ms
    this.zoom = opts.zoom || NAV_CAM.zoom; // zoom tijdens het volgen, in dezelfde maat als de gewone kaart
    this.padding = opts.padding || (() => ({ top: 40, bottom: 40, left: 40, right: 40 }));
    this.onError = opts.onError || (() => {});
    this.pos = start;
    this.heading = opts.heading || 0;
    this.lastDist = null;
    this.base = -1;
    this.lastTail = -1;
    this.poiOn = true;
    this.labels = opts.labels !== false; // namen van Google tonen
    this.mapId = opts.mapId || '';       // eigen kaartstijl uit Google Cloud
    this.ll = route.coords.map(([lng, lat]) => ({ lat, lng }));
    this.bounds = boundsOf(route.coords);
    this.cyclist = new Cyclist('rear');
    this.msg = document.createElement('div');
    this.msg.className = 'earth-msg';
    this.msg.textContent = '3D-kaart laden…';
    el.append(this.msg);
    el.classList.toggle('overview', this.overview);
    this.trackPointer();
    current = this;
    this.load(key).catch(e => this.fail(e.message));
  }

  async load(key) {
    if (keyError) throw new Error(keyError);
    await loadGoogle(key);
    if (this.dead) return;
    const lib = await google.maps.importLibrary('maps3d');
    if (this.dead) return;
    this.lib = lib;
    const map = new lib.Map3DElement({
      mode: this.labels ? 'HYBRID' : 'SATELLITE', // met of zonder namen van straten, plaatsen en winkels
      ...(this.mapId ? { mapId: this.mapId } : {}),
      defaultUIHidden: true, // eigen knoppen; het Google-logo en de bronvermelding blijven staan
      description: 'De route in 3D, met luchtbeelden van Google',
      ...(this.overview ? this.overviewCamera() : this.followCamera(this.pos, this.heading)),
    });
    map.addEventListener('gmp-error', () => this.fail('De 3D-kaart van Google start niet. Controleer je sleutel in de instellingen.'));
    map.addEventListener('gmp-steadychange', e => { if (e.isSteady) this.msg.hidden = true; });
    // stipjes pas als je ingezoomd bent, net als op de gewone kaart; van ver weg een vloeiende routelijn
    map.addEventListener('gmp-rangechange', () => { this.showPois(this.poiOn); this.syncLod(); });
    setTimeout(() => { this.msg.hidden = true; }, 15000);
    this.map = map;
    this.el.append(map);

    // als een voortgangsbalk: de route vooruit wit, het gereden stuk paars erover, even dik.
    // Zonder rand: die gaf bij elke knik in de lijn een donker hoekje.
    const line = (o) => new lib.Polyline3DElement({ altitudeMode: 'CLAMP_TO_GROUND', drawsOccludedSegments: true, strokeWidth: LINE_W, ...o });
    this.rest = line({ strokeColor: '#ffffff', zIndex: 1 });
    this.done = line({ strokeColor: '#5b3df5', zIndex: 2 });
    this.tail = line({ strokeColor: '#5b3df5', zIndex: 3 });
    map.append(this.rest, this.done, this.tail);
    this.lod = this.lodFor(map.range);

    const Html = lib.MarkerElement; // marker met eigen HTML; in oudere versies van de bibliotheek ontbreekt hij
    for (const wp of this.route.waypoints) {
      if (!Html) break;
      const m = new Html({ position: { lat: wp.lat, lng: wp.lon }, title: wp.name });
      const flag = document.createElement('div');
      flag.className = 'wp-marker';
      flag.innerHTML = `<span>⚑</span><b>${wp.name}</b>`;
      m.append(flag);
      map.append(m);
    }
    // het poppetje, rechtop met het wiel op je positie; de camera kijkt in je rijrichting
    this.marker = Html ? new Html({ position: this.latLng(this.pos) }) : new lib.Marker3DElement({ position: this.latLng(this.pos) });
    if (Html) this.marker.append(this.cyclist.el);
    map.append(this.marker);

    if (this.poiItems) this.applyPois();
    if (this.lastDist != null) this.update(this.pos, this.heading, this.lastDist);
  }

  fail(text) {
    if (this.dead) return;
    this.destroy();
    this.onError(text);
  }

  destroy() {
    this.dead = true;
    if (current === this) current = null;
    if (this.map) this.map.remove();
    this.msg.remove();
    this.el.classList.remove('overview');
  }

  latLng(p) { return { lat: p.lat, lng: p.lon }; }

  // namen aan (HYBRID) of uit (alleen luchtbeelden); dat wisselt zonder de kaart opnieuw te laden
  setLabels(on) {
    this.labels = on;
    if (this.map) this.map.mode = on ? 'HYBRID' : 'SATELLITE';
  }

  // eigen kaartstijl uit Google Cloud (Map ID); die bepaalt welke soorten namen je ziet
  setMapId(id) {
    if (id === this.mapId) return;
    this.mapId = id;
    if (!this.map) return;
    try { this.map.mapId = id || null; } catch (e) { console.warn('Kaartstijl instellen mislukt', e); }
  }

  // bij het wisselen naar deze kaart: direct naar de goede plek, niet vanaf het overzicht invliegen
  snap() {
    this.flyPending = 0;
    if (this.fitPending) this.fitPending = true;
  }

  // Slepen met één vinger of de muis: niet meer volgen. Knijpen of scrollen: inzoomen, maar wel blijven volgen.
  trackPointer() {
    this.pointers = new Map();
    this.pointerDown = false;
    this.holdUntil = 0;
    const el = this.el;
    el.addEventListener('pointerdown', e => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size > 1) this.pinch = true;
      this.pointerDown = true;
      this.lastInteract = performance.now();
    }, { capture: true });
    el.addEventListener('pointermove', e => {
      const p = this.pointers.get(e.pointerId);
      if (!p || this.pointers.size > 1 || !this.follow) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) this.setFollow(false);
    }, { capture: true });
    const up = e => {
      if (!this.pointers.delete(e.pointerId) || this.pointers.size) return;
      this.pointerDown = false;
      this.holdUntil = performance.now() + 300;
      if (this.pinch) { this.pinch = false; this.syncRange = true; }
    };
    window.addEventListener('pointerup', up, { capture: true });
    window.addEventListener('pointercancel', up, { capture: true });
    el.addEventListener('wheel', () => {
      this.holdUntil = performance.now() + 450;
      this.lastInteract = performance.now();
      this.syncRange = true;
    }, { capture: true, passive: true });
  }

  busy() { return this.pointerDown || performance.now() < this.holdUntil; }

  // stipjes voor rare plekken, feitjes en bezienswaardigheden; tik erop voor het kaartje
  setPois(items, onClick) {
    this.poiItems = items;
    this.poiClick = onClick;
    if (this.lib) this.applyPois();
  }

  applyPois() {
    for (const m of this.poiEls || []) m.remove();
    const lib = this.lib;
    const M = lib.MarkerInteractiveElement || lib.Marker3DInteractiveElement;
    this.poiEls = this.poiItems.map((p, i) => {
      const m = new M({ position: { lat: p.lat, lng: p.lon }, title: p.name });
      if (M === lib.MarkerInteractiveElement) {
        const dot = document.createElement('div');
        dot.className = `earth-dot${p.kind === 'sight' ? ' sight' : ''}`;
        m.append(dot);
        m.anchorLeft = '-50%';
        m.anchorTop = '-50%';
      }
      m.addEventListener('gmp-click', () => this.poiClick(i));
      return m;
    });
    this.poiShown = null;
    this.showPois(this.poiOn);
  }

  showPois(on) {
    this.poiOn = on;
    if (!this.map || !this.poiEls) return;
    // in het overzicht van de hele route geen stipjes: dan zie je alleen de route en wat je al gefietst hebt
    const whole = this.overview && this.follow;
    const show = on && !whole && (Number(this.map.range) || 0) < 100000;
    if (show === this.poiShown) return;
    this.poiShown = show;
    for (const m of this.poiEls) {
      if (show) this.map.append(m);
      else m.remove();
    }
  }

  // het gereden stuk paars, de rest wit
  setDone(dist) {
    if (!this.rest) return;
    const base = Math.max(0, Math.floor(dist / DONE_STEP) * DONE_STEP);
    if (base !== this.base) {
      this.base = base;
      this.setPath(this.done, base > 0 ? this.between(0, base) : null);
      this.setPath(this.rest, base < this.route.total - 1 ? this.between(base, this.route.total) : null);
      this.lastTail = -1;
    }
    if (Math.abs(dist - this.lastTail) > 1) {
      this.lastTail = dist;
      this.setPath(this.tail, dist - base > 0.5 ? this.between(base, dist) : null);
    }
  }

  // Google weigert een lege lijn; haal hem dan even van de kaart
  setPath(line, path) {
    if (!path || path.length < 2) { line.remove(); return; }
    line.path = path;
    if (!line.isConnected) this.map.append(line);
  }

  // Van ver weg is de echte route (duizenden GPS-punten) vol kleine zigzagjes, die als rare hoekjes in de
  // lijn te zien zijn. Dan tekenen we een vereenvoudigde lijn met afgeronde bochten, ongeveer anderhalf
  // beeldpunt nauwkeurig: je ziet geen verschil met de route, alleen dat hij vloeiend is.
  lodFor(range) {
    const tol = (Number(range) || 0) * 0.001; // meters per anderhalf beeldpunt, ongeveer
    if (tol < 20) return null;                // dichtbij: de echte route
    const step = 2 ** Math.round(Math.log2(tol));
    if (!this.lods) this.lods = new Map();
    if (!this.lods.has(step)) this.lods.set(step, smoothRoute(this.route, step));
    return this.lods.get(step);
  }

  syncLod() {
    if (!this.rest) return;
    const lod = this.lodFor(this.map.range);
    if (lod === this.lod) return;
    this.lod = lod;
    this.base = -1; // lijnen opnieuw opbouwen
    if (this.lastDist != null) this.setDone(this.lastDist);
  }

  between(a, b) {
    if (this.lod) return slicePts(this.lod, a, Math.max(a, b));
    const pa = this.route.at(a), pb = this.route.at(Math.max(a, b));
    return [this.latLng(pa), ...this.ll.slice(pa.i + 1, pb.i + 1), this.latLng(pb)];
  }

  // de hele route recht van boven, passend tussen de knoppen boven- en onderin
  overviewCamera() {
    const [[w, s], [e, n]] = this.bounds;
    const W = this.el.clientWidth || 400, H = this.el.clientHeight || 600;
    const pad = this.padding();
    const lat0 = (s + n) / 2, lon0 = (w + e) / 2;
    const mLat = 111320, mLon = 111320 * Math.cos(lat0 * RAD);
    const hM = (n - s) * mLat, wM = (e - w) * mLon;
    const useH = Math.max(80, H - pad.top - pad.bottom), useW = Math.max(80, W - pad.left - pad.right);
    const visH = Math.max(hM * H / useH, wM * H / useW);       // zoveel meter moet er verticaal in beeld
    const range = visH / (2 * Math.tan((FOV / 2) * RAD));
    const mpp = visH / H;                                       // meter per beeldpunt
    const dy = (pad.top - pad.bottom) / 2, dx = (pad.left - pad.right) / 2;
    return {
      center: { lat: lat0 + (dy * mpp) / mLat, lng: lon0 - (dx * mpp) / mLon, altitude: 0 },
      range, tilt: 0, heading: 0,
    };
  }

  // Dezelfde camera als de navigatieweergave van de gewone kaart: even ver van de fietser, even hoog,
  // in dezelfde richting. De gewone kaart zet de fietser lager in beeld met vrije ruimte bovenin; Google
  // kent dat niet en kijkt altijd naar het midden van het beeld. Daarom kijkt de 3D-camera vanaf dezelfde
  // plek een paar graden hoger, precies zoveel dat de fietser op dezelfde hoogte in beeld staat.
  navCamera(lat, zoom) {
    const H = this.el.clientHeight || 600;
    const mpp = (EARTH * Math.cos(lat * RAD)) / (512 * 2 ** zoom); // meter per beeldpunt op de gewone kaart
    const dist = ML_CAM * H * mpp;                                  // camera - fietser, in meters
    const up = dist * Math.cos(NAV_CAM.pitch * RAD);
    const back = dist * Math.sin(NAV_CAM.pitch * RAD);
    const riderY = NAV_CAM.padTop + (1 - NAV_CAM.padTop) / 2;       // zo laag staat de fietser in beeld (0,71)
    const below = Math.atan((riderY - 0.5) * 2 * Math.tan((FOV / 2) * RAD)); // fietser onder het midden
    const dip = (90 - NAV_CAM.pitch) * RAD - below;                 // kijkrichting onder de horizon
    return { ahead: up / Math.tan(dip) - back, range: up / Math.sin(dip), tilt: 90 - dip / RAD };
  }

  // schuin achter de fietser; het midden van het beeld ligt een stukje vóór je, zodat je zelf lager staat
  followCamera(pos, heading) {
    const c = this.navCamera(pos.lat, this.zoom);
    const lat = pos.lat + (c.ahead * Math.cos(heading * RAD)) / 111320;
    const lng = pos.lon + (c.ahead * Math.sin(heading * RAD)) / (111320 * Math.cos(pos.lat * RAD));
    return { center: { lat, lng, altitude: pos.ele || 0 }, heading, tilt: c.tilt, range: c.range };
  }

  // de zoom van de gewone kaart die bij deze afstand van de 3D-camera hoort (na knijpen of scrollen)
  zoomForRange(range) {
    const r = this.navCamera(this.pos.lat, this.zoom).range;
    return clamp(this.zoom + Math.log2(r / range), NAV_CAM.minZoom, NAV_CAM.maxZoom);
  }

  setCamera(c) {
    const m = this.map;
    m.center = c.center;
    m.heading = c.heading;
    m.tilt = c.tilt;
    m.range = c.range;
  }

  fly(cam, ms) {
    this.map.flyCameraTo({ endCamera: cam, durationMillis: ms });
    this.holdUntil = performance.now() + ms + 80;
  }

  get bearing() { return this.map ? Number(this.map.heading) || 0 : 0; }

  setFollow(f) {
    if (f === this.follow) return;
    this.follow = f;
    this.lastInteract = performance.now();
    this.showPois(this.poiOn);
    if (!f) return;
    if (this.overview) this.fitPending = 'animate';
    else this.flyPending = 900;
  }

  setOverview(on) {
    const changed = on !== this.overview;
    this.overview = on;
    this.follow = true;
    this.el.classList.toggle('overview', on);
    this.showPois(this.poiOn);
    if (on) this.fitPending = changed ? 'animate' : this.fitPending || true;
    else if (changed) this.flyPending = 2400;
  }

  zoomBy(dz) {
    this.lastInteract = performance.now();
    if (!this.map) return;
    if (this.overview) this.setFollow(false);
    if (this.follow) {
      this.zoom = clamp(this.zoom + dz, NAV_CAM.minZoom, NAV_CAM.maxZoom); // net als op de gewone kaart
    } else {
      const max = this.overview ? 3e6 : MAX_RANGE * 4;
      this.fly({ center: this.map.center, heading: this.map.heading, tilt: this.map.tilt,
        range: clamp((Number(this.map.range) || 1000) * 2 ** -dz, MIN_RANGE, max) }, 250);
    }
  }

  resize() {
    if (this.overview && this.follow) this.fitPending = this.fitPending || true;
  }

  update(pos, heading, dist) {
    this.pos = pos;
    this.heading = heading;
    this.lastDist = dist;
    if (!this.map) return;
    this.marker.position = this.latLng(pos);
    this.setDone(dist);
    if (!this.follow || this.busy() || !this.el.clientHeight) return;
    if (this.syncRange) {
      // na knijpen of scrollen: die afstand aanhouden bij het volgen
      this.syncRange = false;
      const r = Number(this.map.range);
      if (!this.overview && r > 0) this.zoom = this.zoomForRange(r);
    }
    if (this.overview) {
      if (this.fitPending) {
        const cam = this.overviewCamera();
        if (this.fitPending === 'animate') this.fly(cam, 1500); else this.setCamera(cam);
        this.fitPending = false;
      }
      return;
    }
    const cam = this.followCamera(pos, heading);
    if (this.flyPending) {
      const ms = this.flyPending;
      this.flyPending = 0;
      this.fly(cam, ms);
      return;
    }
    this.setCamera(cam);
  }
}

// Vereenvoudigen (Douglas-Peucker, tot op tol meter) en dan twee keer de hoeken afsnijden (Chaikin),
// zodat elke knik een bocht wordt. Elk punt houdt zijn afstand langs de route, voor het gereden stuk.
export function smoothRoute(route, tol) {
  const n = route.n;
  const kx = 111320 * Math.cos(route.lat[n >> 1] * RAD), ky = 111320;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop();
    const x0 = route.lon[i0] * kx, y0 = route.lat[i0] * ky;
    const dx = route.lon[i1] * kx - x0, dy = route.lat[i1] * ky - y0, l2 = dx * dx + dy * dy;
    let worst = -1, wi = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const px = route.lon[i] * kx - x0, py = route.lat[i] * ky - y0;
      const t = l2 ? clamp((px * dx + py * dy) / l2, 0, 1) : 0;
      const ex = px - t * dx, ey = py - t * dy, e = ex * ex + ey * ey;
      if (e > worst) { worst = e; wi = i; }
    }
    if (wi > 0 && worst > tol * tol) { keep[wi] = 1; stack.push([i0, wi], [wi, i1]); }
  }
  let pts = [];
  for (let i = 0; i < n; i++) if (keep[i]) pts.push([route.lat[i], route.lon[i], route.dist[i]]);
  const mix = (p, q, f) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
  for (let k = 0; k < 2; k++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) out.push(mix(pts[i], pts[i + 1], 0.25), mix(pts[i], pts[i + 1], 0.75));
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return { d: Float64Array.from(pts, p => p[2]), ll: pts.map(p => ({ lat: p[0], lng: p[1] })) };
}

// het stuk van de vereenvoudigde route tussen afstand a en b
function slicePts(lod, a, b) {
  const { d, ll } = lod, n = d.length;
  const first = x => { // eerste punt op of na afstand x
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (d[m] < x) lo = m + 1; else hi = m; }
    return lo;
  };
  const pt = (x, i) => {
    if (i <= 0) return ll[0];
    const f = clamp((x - d[i - 1]) / ((d[i] - d[i - 1]) || 1), 0, 1);
    const p = ll[i - 1], q = ll[i];
    return { lat: p.lat + (q.lat - p.lat) * f, lng: p.lng + (q.lng - p.lng) * f };
  };
  const ia = first(a), ib = first(b);
  return [pt(a, ia), ...ll.slice(ia, ib), pt(b, ib)];
}

function boundsOf(coords) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [lon, lat] of coords) {
    if (lon < w) w = lon; if (lon > e) e = lon;
    if (lat < s) s = lat; if (lat > n) n = lat;
  }
  return [[w, s], [e, n]];
}
