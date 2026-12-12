// Route: interpolatie van positie, hoogte, helling en richting langs de GPX-route.

export class Route {
  constructor(data) {
    const pts = data.points;
    const n = pts.length;
    this.name = data.name;
    this.n = n;
    this.lat = new Float64Array(n);
    this.lon = new Float64Array(n);
    this.ele = new Float64Array(n);
    this.dist = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.lat[i] = pts[i][0];
      this.lon[i] = pts[i][1];
      this.ele[i] = pts[i][2];
      this.dist[i] = pts[i][3];
    }
    this.total = this.dist[n - 1];
    this.totalAscent = data.totalAscent;
    this.waypoints = data.waypoints || [];
    this.coords = pts.map(p => [p[1], p[0]]); // [lon, lat]
  }

  clamp(d) {
    return d < 0 ? 0 : d > this.total ? this.total : d;
  }

  // grootste index i met dist[i] <= d
  index(d) {
    d = this.clamp(d);
    let lo = 0, hi = this.n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.dist[mid] <= d) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  at(d) {
    d = this.clamp(d);
    const i = this.index(d);
    const j = Math.min(i + 1, this.n - 1);
    const span = this.dist[j] - this.dist[i];
    const t = span > 0 ? (d - this.dist[i]) / span : 0;
    return {
      lat: this.lat[i] + (this.lat[j] - this.lat[i]) * t,
      lon: this.lon[i] + (this.lon[j] - this.lon[i]) * t,
      ele: this.ele[i] + (this.ele[j] - this.ele[i]) * t,
      i,
    };
  }

  eleAt(d) {
    return this.at(d).ele;
  }

  // helling in procenten, gemeten over ~40 m
  grade(d) {
    const a = this.clamp(d - 20);
    const b = this.clamp(d + 20);
    if (b - a < 1) return 0;
    return ((this.eleAt(b) - this.eleAt(a)) / (b - a)) * 100;
  }

  // rijrichting in graden (0 = noord), gemeten over een stuk route
  heading(d) {
    const p1 = this.at(d - 25);
    const p2 = this.at(d + 45);
    return bearing(p1.lat, p1.lon, p2.lat, p2.lon);
  }

  coordsUntil(d) {
    const i = this.index(d);
    const out = this.coords.slice(0, i + 1);
    const p = this.at(d);
    out.push([p.lon, p.lat]);
    return out;
  }

  coordsFrom(d) {
    const i = this.index(d);
    const p = this.at(d);
    const out = [[p.lon, p.lat]];
    for (let k = i + 1; k < this.n; k++) out.push(this.coords[k]);
    return out;
  }
}

export function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) -
    Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
