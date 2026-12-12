// Hoogteprofiel (stijl I): een dunne lijn van 1 km achter tot 6 km voor je, het gereden stuk in paars
// en een paarse stip op je positie. De voortgang over de hele route staat erboven, in de HTML.

const ACCENT = '#5b3df5';
const TEXT = '#121212';
const LINE = '#e3e3e3';

export class Profile {
  constructor(canvas, route) {
    this.c = canvas;
    this.route = route;
    this.back = 1000;
    this.ahead = 6000;
  }

  draw(dist) {
    const c = this.c;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const r = this.route;

    const top = 6, bottom = H - 4;
    const ph = bottom - top;
    if (ph < 12) return;
    let d0 = dist - this.back, d1 = dist + this.ahead;
    if (d0 < 0) { d1 -= d0; d0 = 0; }
    if (d1 > r.total) { d0 = Math.max(0, d0 - (d1 - r.total)); d1 = r.total; }
    const cols = Math.max(20, Math.ceil(W / 3));
    const pts = [];
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k <= cols; k++) {
      const e = r.eleAt(d0 + (d1 - d0) * k / cols);
      pts.push(e);
      lo = Math.min(lo, e); hi = Math.max(hi, e);
    }
    const range = Math.max(30, hi - lo);
    const y = e => bottom - ((e - lo) / range) * ph;
    const x = k => (k / cols) * W;
    const xCur = W * (dist - d0) / (d1 - d0);
    const kCur = Math.max(0, Math.min(cols, Math.round(cols * (dist - d0) / (d1 - d0))));

    // basislijn
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, H - 0.5); ctx.lineTo(W, H - 0.5); ctx.stroke();

    // nog te rijden: dunne zwarte lijn
    ctx.lineJoin = 'round';
    ctx.strokeStyle = TEXT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(xCur, y(r.eleAt(dist)));
    for (let k = kCur + 1; k <= cols; k++) ctx.lineTo(x(k), y(pts[k]));
    ctx.stroke();

    // gereden: paars
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y(pts[0]));
    for (let k = 1; k <= kCur; k++) ctx.lineTo(x(k), y(pts[k]));
    ctx.lineTo(xCur, y(r.eleAt(dist)));
    ctx.stroke();

    // huidige positie
    ctx.fillStyle = ACCENT;
    ctx.beginPath(); ctx.arc(xCur, y(r.eleAt(dist)), 4.5, 0, Math.PI * 2); ctx.fill();
  }
}
