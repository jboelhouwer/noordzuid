// Kaarten: moderne kaart (MapLibre, navigatie- en noord-boven-weergave)
// en historische kaarten van Topotijdreis (Kadaster, Leaflet in Rijksdriehoekstelsel).

/* global maplibregl, L */

const RIDER_SVG = `<svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
  <circle cx="22" cy="22" r="20" fill="#ff7a1a" fill-opacity="0.22"/>
  <path d="M22 6 L34 35 L22 28 L10 35 Z" fill="#ff7a1a" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
</svg>`;

export class ModernMap {
  constructor(el, route, start) {
    this.route = route;
    this.mode = 'nav';
    this.ready = false;
    this.zoom = { nav: 16.8, north: 14.5 };
    this.el = el;
    this.map = new maplibregl.Map({
      container: el,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [start.lon, start.lat],
      zoom: this.zoom.nav,
      pitch: 60,
      maxPitch: 70,
      dragPan: false,
      dragRotate: false,
      keyboard: false,
      doubleClickZoom: false,
      pitchWithRotate: false,
      attributionControl: { compact: true },
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.touchPitch && this.map.touchPitch.disable();
    this.forceZoom = true;
    this.map.on('zoomend', () => { if (!this.forceZoom) this.zoom[this.mode] = this.map.getZoom(); });
    this.map.on('error', e => console.warn('Kaartfout', e && e.error));

    const elm = document.createElement('div');
    elm.className = 'rider';
    elm.innerHTML = RIDER_SVG;
    this.marker = new maplibregl.Marker({ element: elm, rotationAlignment: 'map', pitchAlignment: 'map' })
      .setLngLat([start.lon, start.lat])
      .addTo(this.map);

    this.map.on('load', () => {
      this.map.addSource('route', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: route.coords } },
      });
      this.map.addSource('done', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } },
      });
      this.map.addLayer({
        id: 'route-casing', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 12] },
      });
      this.map.addLayer({
        id: 'route-line', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#2f6fed', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 16, 8] },
      });
      this.map.addLayer({
        id: 'done-line', type: 'line', source: 'done',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ff7a1a', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 16, 8] },
      });
      for (const wp of route.waypoints) {
        const m = document.createElement('div');
        m.className = 'wp-marker';
        m.innerHTML = `<span>⚑</span><b>${wp.name}</b>`;
        new maplibregl.Marker({ element: m, anchor: 'bottom' }).setLngLat([wp.lon, wp.lat]).addTo(this.map);
      }
      this.ready = true;
      this.lastDone = -1;
    });
  }

  setMode(mode) {
    this.mode = mode;
    this.forceZoom = true;
  }

  zoomBy(dz) {
    this.zoom[this.mode] = Math.max(8, Math.min(19, this.map.getZoom() + dz));
    this.forceZoom = true;
  }

  resize() { this.map.resize(); }

  update(pos, heading, dist) {
    const nav = this.mode === 'nav';
    const h = this.el.clientHeight;
    const cam = {
      center: [pos.lon, pos.lat],
      bearing: nav ? heading : 0,
      pitch: nav ? 60 : 0,
      padding: nav ? { top: Math.round(h * 0.42), bottom: 0, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 },
    };
    if (this.forceZoom) cam.zoom = this.zoom[this.mode];
    this.map.jumpTo(cam);
    this.forceZoom = false;
    this.marker.setLngLat([pos.lon, pos.lat]);
    this.marker.setRotation(heading);
    if (this.ready && Math.abs(dist - this.lastDone) > 15) {
      this.lastDone = dist;
      this.map.getSource('done').setData({
        type: 'Feature', geometry: { type: 'LineString', coordinates: this.route.coordsUntil(dist) },
      });
    }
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
  constructor(el, route, start, year) {
    this.route = route;
    this.el = el;
    this.zoom = 9;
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
      minZoom: 3,
      maxZoom: 13,
      zoomControl: false,
      dragging: false,
      touchZoom: false,
      scrollWheelZoom: 'center',
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      fadeAnimation: false,
      zoomAnimation: false,
    });
    this.map.attributionControl.setPrefix(false);
    this.map.on('zoomend', () => { this.zoom = this.map.getZoom(); });

    const latlngs = route.coords.map(c => [c[1], c[0]]);
    this.full = L.polyline(latlngs, { color: '#8b1e1e', weight: 4, opacity: 0.55, dashArray: '8 6' }).addTo(this.map);
    this.done = L.polyline([], { color: '#c0392b', weight: 5, opacity: 0.95 }).addTo(this.map);
    this.marker = L.marker([start.lat, start.lon], {
      icon: L.divIcon({ className: 'rider-old', html: `<div class="rot">${RIDER_SVG}</div>`, iconSize: [44, 44], iconAnchor: [22, 22] }),
      interactive: false,
    }).addTo(this.map);
    for (const wp of route.waypoints) {
      L.marker([wp.lat, wp.lon], {
        icon: L.divIcon({ className: 'wp-old', html: `<span>⚑</span><b>${wp.name}</b>`, iconSize: null }),
        interactive: false,
      }).addTo(this.map);
    }
    this.setYear(year);
    this.lastDone = -1;
  }

  setYear(year) {
    if (this.layer) this.map.removeLayer(this.layer);
    this.layer = L.tileLayer(
      `https://tiles.arcgis.com/tiles/nSZVuSZjHpEZZbRo/arcgis/rest/services/Historische_tijdreis_${year}/MapServer/tile/{z}/{y}/{x}`,
      {
        maxNativeZoom: 11,
        maxZoom: 13,
        minZoom: 3,
        keepBuffer: 4,
        attribution: 'Kaart: <a href="https://www.topotijdreis.nl" target="_blank" rel="noopener">Kadaster Topotijdreis</a>',
      },
    ).addTo(this.map);
    this.layer.bringToBack();
  }

  zoomBy(dz) {
    this.zoom = Math.max(3, Math.min(13, Math.round(this.zoom + dz)));
    this.map.setZoom(this.zoom, { animate: false });
  }

  resize() { this.map.invalidateSize(false); }

  update(pos, heading, dist) {
    this.map.setView([pos.lat, pos.lon], this.zoom, { animate: false });
    this.marker.setLatLng([pos.lat, pos.lon]);
    const rot = this.marker.getElement() && this.marker.getElement().querySelector('.rot');
    if (rot) rot.style.transform = `rotate(${heading}deg)`;
    if (Math.abs(dist - this.lastDone) > 25) {
      this.lastDone = dist;
      this.done.setLatLngs(this.route.coordsUntil(dist).map(c => [c[1], c[0]]));
    }
  }
}
