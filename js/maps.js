// Kaarten: moderne kaart (MapLibre, navigatieweergave schuin van achteren)
// en historische kaarten van Topotijdreis (Kadaster, Leaflet in Rijksdriehoekstelsel, noorden boven).
// Zolang je niet fietst, tonen beide kaarten het overzicht: de hele route recht van boven, met het
// gereden stuk in paars. Tijdens een rit volgen ze de fietser. Sleep je de kaart zelf, dan stopt het
// volgen tot je op de knop rechtsonder drukt (of, tijdens een rit, een halve minuut niets doet).
//
// opts.overview: met het overzicht beginnen; opts.padding(): vrije ruimte rond de route in het overzicht
// (zodat de knoppen boven- en onderin de route niet bedekken).

/* global maplibregl, L */

import { Cyclist } from './cyclist.js';

// Houdt bij of de gebruiker de kaart aanraakt of scrolt, zodat het volgen dan even pauzeert
// en het slepen/zoomen niet wordt onderbroken.
function trackPointer(owner, el) {
  owner.pointerDown = false;
  owner.holdUntil = 0;
  el.addEventListener('pointerdown', () => { owner.pointerDown = true; owner.lastInteract = performance.now(); }, { capture: true });
  const up = () => { if (owner.pointerDown) { owner.pointerDown = false; owner.holdUntil = performance.now() + 300; } };
  window.addEventListener('pointerup', up, { capture: true });
  window.addEventListener('pointercancel', up, { capture: true });
  el.addEventListener('wheel', () => { owner.holdUntil = performance.now() + 450; owner.lastInteract = performance.now(); }, { capture: true, passive: true });
}

const busy = owner => owner.pointerDown || performance.now() < owner.holdUntil;

const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

// Camera van de navigatieweergave. De 3D-kaart (earth.js) rekent met dezelfde getallen,
// zodat je in 2D en 3D vanaf dezelfde plek in dezelfde richting kijkt.
export const NAV_CAM = {
  zoom: 16.8,          // standaardzoom tijdens het volgen
  minZoom: 8, maxZoom: 19,
  pitch: 60,           // graden vanaf recht naar beneden
  padTop: 0.42,        // vrije ruimte bovenin als deel van de hoogte: de fietser staat op 71% van de hoogte
};

// Het gereden stuk (paars) bestaat uit twee lijnen: het lange stuk tot de laatste hele DONE_STEP meter,
// dat zelden ververst hoeft te worden, en een kort staartje tot precies waar je nu bent. Dat staartje
// groeit elk beeldje mee, zodat de lijn vloeiend achter het poppetje aan komt in plaats van in sprongen.
const DONE_STEP = 200;
const doneBase = dist => Math.max(0, Math.floor(dist / DONE_STEP) * DONE_STEP);
const lineOf = coordinates => ({ type: 'Feature', geometry: { type: 'LineString', coordinates } });
// stukje route van a tot b ([lon, lat]), met precies op a en b een punt
function coordsBetween(route, a, b) {
  const pa = route.at(a), pb = route.at(Math.max(a, b));
  const out = [[pa.lon, pa.lat]];
  for (let k = pa.i + 1; k <= pb.i; k++) out.push(route.coords[k]);
  out.push([pb.lon, pb.lat]);
  return out;
}

function routeBounds(coords) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [lon, lat] of coords) {
    if (lon < w) w = lon; if (lon > e) e = lon;
    if (lat < s) s = lat; if (lat > n) n = lat;
  }
  return [[w, s], [e, n]];
}

export class ModernMap {
  constructor(el, route, start, opts = {}) {
    this.route = route;
    this.el = el;
    this.ready = false;
    this.follow = true;
    this.lastInteract = 0;
    this.zoom = NAV_CAM.zoom; // zoom tijdens het volgen
    this.forceZoom = true;
    this.overview = opts.overview !== false;
    this.fitPending = this.overview; // nog eens passend maken zodra alles op zijn plek staat
    this.padding = opts.padding || (() => ({ top: 40, bottom: 40, left: 40, right: 40 }));
    this.bounds = routeBounds(route.coords);
    this.map = new maplibregl.Map({
      container: el,
      style: 'https://tiles.openfreemap.org/styles/liberty', // gekleurde kaart
      ...(this.overview
        ? { bounds: this.bounds, fitBoundsOptions: { padding: this.padding() } }
        : { center: [start.lon, start.lat], zoom: this.zoom }),
      pitch: this.overview ? 0 : NAV_CAM.pitch,
      maxPitch: 70,
      dragRotate: false,
      keyboard: false,
      doubleClickZoom: false,
      pitchWithRotate: false,
      attributionControl: { compact: true },
    });
    this.setZoomAround(!this.overview);
    el.classList.toggle('overview', this.overview);
    trackPointer(this, el);
    this.map.touchPitch && this.map.touchPitch.disable();
    // onthoud alleen de zoom van het volgen, niet die van het overzicht
    this.map.on('zoomend', () => { if (!this.forceZoom && !this.overview) this.zoom = this.map.getZoom(); });
    this.map.on('dragstart', e => { if (e.originalEvent) this.setFollow(false); });
    this.map.on('movestart', e => { if (e.originalEvent) this.lastInteract = performance.now(); });
    this.map.on('error', e => console.warn('Kaartfout', e && e.error));

    this.cyclist = new Cyclist('rear');
    // rechtop op de kaart, met het wiel op je positie. De camera kijkt in je rijrichting,
    // dus je ziet het poppetje altijd van achteren en hoeft het niet te draaien.
    this.marker = new maplibregl.Marker({
      element: this.cyclist.el, anchor: 'bottom', offset: [0, 4],
      rotationAlignment: 'viewport', pitchAlignment: 'viewport',
    }).setLngLat([start.lon, start.lat]).addTo(this.map);

    this.map.on('load', () => {
      this.map.addSource('route', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: route.coords } },
      });
      this.map.addSource('done', { type: 'geojson', data: lineOf([]) });
      this.map.addSource('done-tail', { type: 'geojson', data: lineOf([]) });
      // stijl I, net als op de oude kaart: de route vooruit als zwarte stippellijn met een witte rand,
      // het gereden stuk dik en paars
      this.map.addLayer({
        id: 'route-casing', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 10] },
      });
      this.map.addLayer({
        id: 'route-line', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#121212', 'line-opacity': 0.9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 12, 2.5, 16, 4.5],
          'line-dasharray': [2.4, 2.2], // in lijndiktes; met de ronde uiteinden lijkt het op de streepjes van de oude kaart
        },
      });
      const donePaint = { 'line-color': '#5b3df5', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4, 8, 3, 16, 9] };
      for (const [id, source] of [['done-line', 'done'], ['done-tail', 'done-tail']]) {
        this.map.addLayer({ id, type: 'line', source, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: donePaint });
      }
      for (const wp of route.waypoints) {
        const m = document.createElement('div');
        m.className = 'wp-marker';
        m.innerHTML = `<span>⚑</span><b>${wp.name}</b>`;
        new maplibregl.Marker({ element: m, anchor: 'bottom' }).setLngLat([wp.lon, wp.lat]).addTo(this.map);
      }
      this.ready = true;
      this.doneBase = -1;
      this.lastTail = -1;
      // de kaart laadt soms pas na de eerste positie: teken het gereden stuk dan alsnog
      if (this.lastDist != null) this.setDone(this.lastDist);
      if (this.poiData) this.applyPois();
    });
  }

  // stipjes voor rare plekken, feitjes en bezienswaardigheden; tik erop voor het kaartje
  setPois(items, onClick) {
    this.poiData = {
      type: 'FeatureCollection',
      features: items.map((p, i) => ({ type: 'Feature', properties: { i, k: p.kind }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
    };
    this.poiClick = onClick;
    if (this.ready) this.applyPois();
  }

  applyPois() {
    const src = this.map.getSource('poi');
    if (src) { src.setData(this.poiData); return; }
    this.map.addSource('poi', { type: 'geojson', data: this.poiData });
    this.map.addLayer({
      id: 'poi', type: 'circle', source: 'poi', minzoom: 9,
      layout: { visibility: this.poiVisible() ? 'visible' : 'none' },
      paint: {
        // rare plekken en leuke feitjes paars gevuld, gewone bezienswaardigheden wit met een paarse rand
        'circle-color': ['match', ['get', 'k'], 'sight', '#ffffff', '#5b3df5'],
        'circle-stroke-color': ['match', ['get', 'k'], 'sight', '#5b3df5', '#ffffff'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 13, 4, 17, 7],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 15, 3],
        'circle-pitch-alignment': 'map',
      },
    });
    // ruim rond de stip tikken mag ook, want op een telefoon is hij klein
    this.map.on('click', e => {
      if (!this.poiClick || !this.poiVisible()) return;
      const { x, y } = e.point;
      const f = this.map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: ['poi'] });
      if (f.length) this.poiClick(f[0].properties.i);
    });
    this.map.on('mouseenter', 'poi', () => { this.map.getCanvas().style.cursor = 'pointer'; });
    this.map.on('mouseleave', 'poi', () => { this.map.getCanvas().style.cursor = ''; });
  }

  showPois(on) {
    this.poiOn = on;
    this.syncPois();
  }

  // in het overzicht van de hele route geen stipjes, alleen de route en wat je al gefietst hebt
  poiVisible() { return this.poiOn !== false && !(this.overview && this.follow); }

  syncPois() {
    if (this.ready && this.map.getLayer('poi')) this.map.setLayoutProperty('poi', 'visibility', this.poiVisible() ? 'visible' : 'none');
  }

  setDone(dist) {
    const base = doneBase(dist);
    if (base !== this.doneBase) {
      this.doneBase = base;
      this.map.getSource('done').setData(lineOf(this.route.coordsUntil(base)));
    }
    if (Math.abs(dist - this.lastTail) > 0.3) {
      this.lastTail = dist;
      this.map.getSource('done-tail').setData(lineOf(coordsBetween(this.route, base, dist)));
    }
  }

  // tijdens volgen zoom je rond de fietser, anders rond je muis/vingers
  setZoomAround(center) {
    const opt = center ? { around: 'center' } : undefined;
    this.map.scrollZoom.disable();
    this.map.scrollZoom.enable(opt);
    this.map.touchZoomRotate.disable();
    this.map.touchZoomRotate.enable(opt);
    this.map.touchZoomRotate.disableRotation();
  }

  setFollow(f) {
    if (f === this.follow) return;
    this.follow = f;
    this.lastInteract = performance.now();
    this.syncPois();
    this.setZoomAround(f && !this.overview);
    if (f && this.overview) this.fitPending = 'animate'; // terug naar de hele route
  }

  // bij het wisselen naar deze kaart: direct naar de goede plek, niet vanaf het overzicht invliegen
  snap() {
    this.flyPending = false;
    this.forceZoom = true;
    if (this.fitPending) this.fitPending = true;
  }

  // aan: de hele route recht van boven. Uit: inzoomen naar de fietser en meekijken in je rijrichting.
  setOverview(on) {
    const changed = on !== this.overview;
    this.overview = on;
    this.follow = true;
    this.el.classList.toggle('overview', on);
    this.syncPois();
    this.setZoomAround(!on);
    if (on) this.fitPending = this.fitPending || true;
    else if (changed) this.flyPending = true;
  }

  fitRoute(animate) {
    if (!this.el.clientHeight) return false; // verborgen kaart: later, bij het tonen
    if (this.map.getPitch() !== 0 || this.map.getBearing() !== 0) {
      this.map.jumpTo({ pitch: 0, bearing: 0, padding: NO_PADDING });
    }
    this.map.setPadding(NO_PADDING);
    this.map.fitBounds(this.bounds, { padding: this.padding(), duration: animate ? 900 : 0 });
    return true;
  }

  get bearing() { return this.map.getBearing(); }

  zoomBy(dz) {
    this.lastInteract = performance.now();
    if (this.overview) this.setFollow(false);
    if (this.follow) {
      this.zoom = Math.max(NAV_CAM.minZoom, Math.min(NAV_CAM.maxZoom, this.map.getZoom() + dz));
      this.forceZoom = true;
    } else {
      const min = this.overview ? 4 : 8; // in het overzicht mag je verder uitzoomen
      this.map.zoomTo(Math.max(min, Math.min(19, this.map.getZoom() + dz)), { duration: 250 });
    }
  }

  resize() {
    this.map.resize();
    if (this.overview && this.follow) this.fitPending = this.fitPending || true;
  }

  update(pos, heading, dist) {
    if (this.follow && !busy(this)) {
      const h = this.el.clientHeight;
      if (this.overview) {
        if (this.fitPending && this.fitRoute(this.fitPending === 'animate')) this.fitPending = false;
      } else {
        const cam = {
          center: [pos.lon, pos.lat],
          bearing: heading,
          pitch: NAV_CAM.pitch,
          padding: { top: Math.round(h * NAV_CAM.padTop), bottom: 0, left: 0, right: 0 },
        };
        if (this.flyPending && h) {
          // van het overzicht rustig inzoomen naar de fietser
          this.flyPending = false;
          const duration = 2400;
          this.map.flyTo({ ...cam, zoom: this.zoom, duration, essential: true });
          this.holdUntil = performance.now() + duration + 60;
        } else {
          if (this.forceZoom || this.flyPending) cam.zoom = this.zoom;
          this.flyPending = false;
          this.map.jumpTo(cam);
        }
        this.forceZoom = false;
      }
    }
    this.marker.setLngLat([pos.lon, pos.lat]);
    this.lastDist = dist;
    if (this.ready) this.setDone(dist);
  }
}

// Jaren waarvoor Topotijdreis een kaartlaag heeft
export const OLD_YEARS = ['1815', '1816_1819', '1820', '1850', '1856', '1858', '1860', '1861', '1862', '1863',
  '1864', '1865', '1867', '1868', '1869', '1870', '1871', '1875', '1877', '1878', '1880', '1882', '1883', '1885',
  '1888', '1890', '1894', '1900', '1901', '1902', '1903', '1904', '1905', '1906', '1908', '1909', '1910', '1914',
  '1915', '1916', '1917', '1918', '1919', '1920', '1922', '1923', '1924', '1925', '1927', '1929', '1930', '1931',
  '1932', '1933', '1935', '1937', '1938', '1939', '1940', '1941', '1944', '1945', '1948', '1950', '1951', '1952',
  '1955', '1956', '1960', '1965', '1970', '1975', '1977', '1978', '1980', '1981', '1987', '1990', '1995', '1997',
  '1998', '1999', '2000', '2005', '2006', '2008', '2010', '2011', '2014', '2016'];

export const yearLabel = y => y.replace('_', '–');

const RD_PROJ = '+proj=sterea +lat_0=52.15616055555555 +lon_0=5.38763888888889 +k=0.9999079 ' +
  '+x_0=155000 +y_0=463000 +ellps=bessel ' +
  '+towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs';

export class OldMap {
  constructor(el, route, start, year, opts = {}) {
    this.route = route;
    this.el = el;
    this.zoom = 9; // zoom tijdens het volgen
    this.follow = true;
    this.lastInteract = 0;
    this.overview = opts.overview !== false;
    this.fitPending = this.overview;
    this.padding = opts.padding || (() => ({ top: 40, bottom: 40, left: 40, right: 40 }));
    el.classList.toggle('overview', this.overview);
    const res = [];
    for (let i = 0; i < 14; i++) res.push(3251.206502413005 / Math.pow(2, i));
    const crs = new L.Proj.CRS('EPSG:28992', RD_PROJ, {
      origin: [-30515500, 31112399.999999993],
      resolutions: res,
    });
    this.map = L.map(el, {
      crs,
      center: [start.lat, start.lon],
      zoom: this.zoom,
      minZoom: 1, // klein genoeg om de hele route te zien
      maxZoom: 13,
      zoomSnap: 0.25,          // tussenstappen, zodat zoomen rustig gaat
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 240, // meer scrollen nodig per zoomstap (trackpad!)
      wheelDebounceTime: 80,
      scrollWheelZoom: 'center',
      touchZoom: 'center',
      dragging: true,
      inertia: true,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      fadeAnimation: false,
      zoomAnimation: false,
      zoomControl: false,
    });
    this.map.attributionControl.setPrefix(false);
    trackPointer(this, el);
    this.map.on('zoomend', () => { if (!this.overview) this.zoom = this.map.getZoom(); });
    this.map.on('dragstart', () => this.setFollow(false));
    this.map.on('zoomstart movestart', () => { this.lastInteract = performance.now(); });

    const latlngs = route.coords.map(c => [c[1], c[0]]);
    // witte rand eronder, zodat de zwarte lijn ook op de drukke oude kaarten zichtbaar blijft
    this.casing = L.polyline(latlngs, { color: '#ffffff', weight: 8, opacity: 0.85, interactive: false }).addTo(this.map);
    this.full = L.polyline(latlngs, { color: '#121212', weight: 3, opacity: 0.9, dashArray: '7 6', interactive: false }).addTo(this.map);
    const doneStyle = { color: '#5b3df5', weight: 6, opacity: 0.95, interactive: false };
    this.done = L.polyline([], doneStyle).addTo(this.map);
    this.doneTail = L.polyline([], doneStyle).addTo(this.map);
    this.cyclist = new Cyclist('top'); // van bovenaf, draait mee met je rijrichting
    this.marker = L.marker([start.lat, start.lon], {
      icon: L.divIcon({ className: 'cyclist-old', html: this.cyclist.el, iconSize: [44, 59], iconAnchor: [22, 29] }),
      interactive: false,
      zIndexOffset: 1000,
    }).addTo(this.map);
    for (const wp of route.waypoints) {
      L.marker([wp.lat, wp.lon], {
        icon: L.divIcon({ className: 'wp-old', html: `<span>⚑</span><b>${wp.name}</b>`, iconSize: null }),
        interactive: false,
      }).addTo(this.map);
    }
    if (this.overview && this.fitRoute()) this.fitPending = false;
    this.setYear(year);
    this.doneBase = -1;
    this.lastTail = -1;
  }

  setPois(items, onClick) {
    if (this.poiLayer) this.poiLayer.remove();
    this.poiLayer = L.layerGroup(items.map((p, i) => L.circleMarker([p.lat, p.lon], {
      radius: 5, weight: 2.5, fillOpacity: 1,
      ...(p.kind === 'sight' ? { color: '#5b3df5', fillColor: '#ffffff' } : { color: '#ffffff', fillColor: '#5b3df5' }),
    }).on('click', () => onClick(i))));
    if (!this.poiZoomHook) {
      this.poiZoomHook = true;
      this.map.on('zoomend', () => this.syncPois());
    }
    this.syncPois();
  }

  showPois(on) {
    this.poiOn = on;
    this.syncPois();
  }

  // alleen als je een beetje ingezoomd bent, anders wordt de kaart een stippenzee
  syncPois() {
    if (!this.poiLayer) return;
    const vis = this.poiOn !== false && this.map.getZoom() >= 8 && !(this.overview && this.follow);
    const has = this.map.hasLayer(this.poiLayer);
    if (vis && !has) this.poiLayer.addTo(this.map);
    else if (!vis && has) this.poiLayer.remove();
  }

  setYear(year) {
    if (this.layer) this.map.removeLayer(this.layer);
    this.layer = L.tileLayer(
      `https://tiles.arcgis.com/tiles/nSZVuSZjHpEZZbRo/arcgis/rest/services/Historische_tijdreis_${year}/MapServer/tile/{z}/{y}/{x}`,
      {
        maxNativeZoom: 11,
        maxZoom: 13,
        minZoom: 1,
        keepBuffer: 4,
        attribution: 'Kaart: <a href="https://www.topotijdreis.nl" target="_blank" rel="noopener">Kadaster Topotijdreis</a>',
      },
    ).addTo(this.map);
    this.layer.bringToBack();
  }

  setFollow(f) {
    if (f === this.follow) return;
    this.follow = f;
    this.lastInteract = performance.now();
    this.syncPois();
    // tijdens volgen zoom je rond de fietser, anders rond je muis/vingers
    this.setZoomAround();
    if (f && this.overview) this.fitPending = true; // terug naar de hele route
  }

  setZoomAround() {
    const c = this.follow && !this.overview;
    this.map.options.scrollWheelZoom = c ? 'center' : true;
    this.map.options.touchZoom = c ? 'center' : true;
  }

  setOverview(on) {
    this.overview = on;
    this.follow = true;
    this.el.classList.toggle('overview', on);
    this.syncPois();
    this.setZoomAround();
    if (on) this.fitPending = true;
  }

  fitRoute() {
    if (!this.el.clientHeight) return false; // verborgen kaart: later, bij het tonen
    const p = this.padding();
    this.map.fitBounds(this.full.getBounds(), {
      paddingTopLeft: [p.left, p.top], paddingBottomRight: [p.right, p.bottom], animate: false,
    });
    return true;
  }

  get bearing() { return 0; }

  zoomBy(dz) {
    this.lastInteract = performance.now();
    const z = Math.max(1, Math.min(13, this.map.getZoom() + dz * 0.5));
    if (this.overview) this.setFollow(false);
    else this.zoom = Math.max(4, z);
    this.map.setZoom(this.overview ? z : this.zoom, { animate: false });
  }

  resize() {
    this.map.invalidateSize(false);
    if (this.overview && this.follow) this.fitPending = true;
  }

  update(pos, heading, dist) {
    if (this.follow && !busy(this) && this.overview) {
      if (this.fitPending && this.fitRoute()) this.fitPending = false;
    } else if (this.follow && !busy(this)) {
      // offsetY: zoveel pixels onder het midden staat de fietser (vrij van de kaartjes bovenin)
      const z = this.zoom;
      const p = this.map.project([pos.lat, pos.lon], z).subtract([0, this.offsetY || 0]);
      this.map.setView(this.map.unproject(p, z), z, { animate: false });
    }
    this.marker.setLatLng([pos.lat, pos.lon]);
    this.cyclist.setRotation(heading);
    // net als op de moderne kaart: het lange stuk per DONE_STEP meter, het staartje elke keer
    const base = doneBase(dist);
    const toLatLng = c => [c[1], c[0]];
    if (base !== this.doneBase) {
      this.doneBase = base;
      this.done.setLatLngs(this.route.coordsUntil(base).map(toLatLng));
    }
    if (Math.abs(dist - this.lastTail) > 0.5) {
      this.lastTail = dist;
      this.doneTail.setLatLngs(coordsBetween(this.route, base, dist).map(toLatLng));
    }
  }
}
