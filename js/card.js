// Voortgangsplaatje voor bij je rit op Strava: de hele route op een rustige kaart, met in paars wat je
// gefietst hebt en extra dik het stuk van deze rit. Staand (4:5), 1080 × 1350 beeldpunten.

import { smoothRoute } from './earth.js';

const W = 1080, H = 1350;
const ROUTE = { cx: 800, top: 170, bottom: 1235 }; // plek van de route in het plaatje
const LEFT = 72; // kantlijn van de tekst
const LAND = '#f4f3f0', SEA = '#dde3f0', INK = '#121212', MUTED = '#565b69';
const DONE = '#a395fa', TODAY = '#5b3df5';

const mx = lon => (lon + 180) / 360;
const my = lat => 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI);

const nf = (v, digits = 0) => v.toLocaleString('nl-NL', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// Uitsnede: de route past precies tussen top en bottom. Zelfde rekenwijze als MapLibre (wereld = 512 · 2^zoom).
function viewFor(route) {
  let n = -90, s = 90, w = 180, e = -180;
  for (let i = 0; i < route.n; i++) {
    n = Math.max(n, route.lat[i]); s = Math.min(s, route.lat[i]);
    w = Math.min(w, route.lon[i]); e = Math.max(e, route.lon[i]);
  }
  const world = (ROUTE.bottom - ROUTE.top) / (my(s) - my(n));
  const x0 = (mx(w) + mx(e)) / 2 * world - ROUTE.cx;
  const y0 = my(n) * world - ROUTE.top;
  const cx = (x0 + W / 2) / world, cy = (y0 + H / 2) / world;
  return {
    zoom: Math.log2(world / 512),
    center: [cx * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * cy))) * 180 / Math.PI],
    xy: (lat, lon) => [mx(lon) * world - x0, my(lat) * world - y0],
  };
}

// De ondergrond (land, water, landsgrenzen) tekent MapLibre één keer buiten beeld; daarna hergebruiken we hem.
let base = null;
function baseMap(view) {
  if (!base) {
    base = renderBase(view).catch(e => {
      console.warn('Kaart voor het plaatje niet geladen', e);
      base = null; // volgende keer opnieuw proberen
      return null;
    });
  }
  return base;
}

function renderBase(view) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;left:-${W + 100}px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    let map = null, ended = false;
    const finish = (err) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      let copy = null;
      if (!err) {
        copy = document.createElement('canvas');
        copy.width = W; copy.height = H;
        copy.getContext('2d').drawImage(map.getCanvas(), 0, 0, W, H);
      }
      if (map) map.remove();
      el.remove();
      if (err) reject(err); else resolve(copy);
    };
    const timer = setTimeout(() => finish(new Error('duurde te lang')), 9000);
    try {
      map = new maplibregl.Map({
        container: el, center: view.center, zoom: view.zoom, interactive: false, attributionControl: false,
        pixelRatio: 1, preserveDrawingBuffer: true, fadeDuration: 0,
        style: {
          version: 8,
          sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
          layers: [
            { id: 'land', type: 'background', paint: { 'background-color': LAND } },
            { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': SEA } },
            {
              id: 'grens', type: 'line', source: 'omt', 'source-layer': 'boundary',
              filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
              paint: { 'line-color': '#b9b8b4', 'line-width': 2.5 },
            },
          ],
        },
      });
      // geen internet of kaartserver: niet wachten, het plaatje kan ook zonder ondergrond
      map.on('error', e => setTimeout(finish, 0, e.error || new Error('kaartdelen ontbreken')));
      map.once('idle', () => finish(null));
    } catch (e) { finish(e); }
  });
}

// info: { stage, date, startDist, endDist, distance, time (tekst), avgP, avgHr, ascent }
export async function drawCard(route, info) {
  const view = viewFor(route);
  const [ground] = await Promise.all([
    baseMap(view),
    ...['400', '500'].map(w => document.fonts.load(`${w} 40px Inter`).catch(() => null)),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.fillStyle = LAND;
  c.fillRect(0, 0, W, H);
  if (ground) c.drawImage(ground, 0, 0);

  fade(c);
  drawRoute(c, route, view, info);
  drawText(c, route, info);
  if (ground) text(c, '© OpenStreetMap, OpenMapTiles, OpenFreeMap', W - 28, H - 24, 17, 400, MUTED, 'right');

  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('plaatje maken mislukt')), 'image/png'));
}

// achter de cijfers linksonder de kaart wat laten wegvallen, zodat grenzen en rivieren er niet doorheen lopen
function fade(c) {
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, LAND);
  g.addColorStop(0.62, LAND + 'e6');
  g.addColorStop(1, LAND + '00');
  c.save();
  c.translate(210, H - 130);
  c.scale(470, 430);
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}

function text(c, str, x, y, size, weight, color, align = 'left', spacing = 0) {
  c.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
  c.letterSpacing = `${(spacing * size).toFixed(2)}px`;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillText(str, x, y);
  return c.measureText(str).width;
}

function drawRoute(c, route, view, info) {
  const lod = smoothRoute(route, 420); // 420 m is hier ongeveer anderhalf beeldpunt
  const pts = lod.ll.map(p => view.xy(p.lat, p.lng));
  const at = d => { const p = route.at(d); return view.xy(p.lat, p.lon); };
  const line = (a, b, width, color) => {
    c.beginPath();
    c.moveTo(...at(a));
    for (let i = 0; i < pts.length; i++) if (lod.d[i] > a && lod.d[i] < b) c.lineTo(...pts[i]);
    c.lineTo(...at(b));
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  };
  c.lineCap = c.lineJoin = 'round';
  const { startDist: a, endDist: b } = info, end = route.total;
  c.save(); // wit valt weg tegen het lichte land, dus met een zachte schaduw
  c.shadowColor = 'rgba(30, 25, 70, .28)';
  c.shadowBlur = 9;
  c.shadowOffsetY = 2;
  line(0, end, 13, '#ffffff');
  c.restore();
  if (a > 0) line(0, a, 13, DONE);
  line(a, b, 25, '#ffffff');
  line(a, b, 17, TODAY);

  // begin, middelpunt en eind
  const names = ['Noordkaap', 'Middelpunt van Nederland', 'Drielandenpunt'];
  const me = at(b);
  route.waypoints.forEach((w, i) => {
    const [x, y] = at(w.dist);
    if (Math.hypot(x - me[0], y - me[1]) > 24) dot(c, x, y, 11, w.dist <= b ? TODAY : INK); // anders staat jouw stip er al
    if (i === 1) { // binnen de bocht is rechts ruimte
      text(c, 'Middelpunt', x + 30, y - 4, 25, 500, INK);
      text(c, 'van Nederland', x + 30, y + 26, 25, 500, INK);
    } else text(c, names[i] || w.name, x, i ? y + 48 : y - 32, 25, 500, INK, 'center');
  });

  dot(c, ...me, 15, TODAY); // hier ben je nu
}

function dot(c, x, y, r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fillStyle = '#ffffff';
  c.fill();
  c.beginPath();
  c.arc(x, y, r * 0.58, 0, 7);
  c.fillStyle = color;
  c.fill();
}

// Midden: je totaal op de hele route (de lijn op de kaart is de voortgangsbalk). Onderaan: alleen deze rit.
function drawText(c, route, info) {
  text(c, 'Noord–Zuid', LEFT, 128, 34, 500, TODAY, 'left', -0.01);
  text(c, `Etappe ${info.stage}`, LEFT, 236, 100, 500, INK, 'left', -0.045);
  text(c, new Date(info.date).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }), LEFT, 292, 32, 400, MUTED);

  const total = route.total, done = info.endDist >= total - 1;
  text(c, done ? 'Totaal' : 'Totaal tot nu toe', LEFT, 440, 34, 500, TODAY, 'left', -0.01);
  const w = text(c, nf(info.endDist / 1000, 1), LEFT - 3, 530, 84, 500, INK, 'left', -0.045);
  text(c, 'km', LEFT + w + 6, 530, 42, 500, INK, 'left', -0.03);
  if (done) text(c, 'Aangekomen bij het Drielandenpunt!', LEFT, 584, 30, 400, INK);
  else {
    text(c, `van de ${nf(total / 1000, 1)} km`, LEFT, 584, 30, 400, MUTED);
    text(c, `${nf(info.endDist / total * 100, 1)}% van de route`, LEFT, 624, 30, 400, MUTED);
  }

  const stats = [
    ['Afstand', `${nf(info.distance / 1000, 1)} km`], ['Tijd', info.time],
    ['Vermogen', `${nf(info.avgP)} W`], info.avgHr ? ['Hartslag', `${nf(info.avgHr)} bpm`] : null,
    ['Hoogtemeters', `${nf(info.ascent)} m`],
  ].filter(Boolean);
  const rows = Math.ceil(stats.length / 2), rowH = 118, y0 = H - 92 - (rows - 1) * rowH;
  text(c, 'Deze rit', LEFT, y0 - 108, 34, 500, TODAY, 'left', -0.01);
  stats.forEach(([label, value], i) => {
    const x = LEFT + (i % 2) * 236, y = y0 + (i >> 1) * rowH;
    text(c, label, x, y - 46, 25, 400, MUTED);
    text(c, value, x, y, 44, 500, INK, 'left', -0.03);
  });
}
