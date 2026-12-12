// Hoogteprofiel: voortgang over de hele route plus een gekleurd profiel van het stuk rond je positie.

const gradeColor = g =>
  g < -1 ? '#5aa7ff' : g < 2 ? '#3fbf6f' : g < 4 ? '#d7c93a' : g < 6 ? '#f39a2b' : g < 8 ? '#e8542f' : '#b5179e';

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

    // 1. voortgangsbalk hele route
    const barY = 6, barH = 6, pad = 8;
    const bw = W - pad * 2;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(ctx, pad, barY, bw, barH, 3); ctx.fill();
    ctx.fillStyle = '#ff7a1a';
    roundRect(ctx, pad, barY, Math.max(barH, bw * dist / r.total), barH, 3); ctx.fill();
    for (const wp of r.waypoints) {
      const x = pad + bw * wp.dist / r.total;
      ctx.fillStyle = dist >= wp.dist ? '#ff7a1a' : '#fff';
      ctx.beginPath(); ctx.arc(x, barY + barH / 2, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#161a20'; ctx.lineWidth = 1.5; ctx.stroke();
    }

    // 2. lokaal profiel
    const top = barY + barH + 10, bottom = H - 14;
    const ph = bottom - top;
    if (ph < 20) return;
    let d0 = dist - this.back, d1 = dist + this.ahead;
    if (d0 < 0) { d1 -= d0; d0 = 0; }
    if (d1 > r.total) { d0 = Math.max(0, d0 - (d1 - r.total)); d1 = r.total; }
    const step = 3;
    const cols = Math.ceil(W / step);
    const eles = [];
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k <= cols; k++) {
      const e = r.eleAt(d0 + (d1 - d0) * k / cols);
      eles.push(e);
      lo = Math.min(lo, e); hi = Math.max(hi, e);
    }
    const range = Math.max(30, hi - lo);
    const base = lo - range * 0.1;
    const scale = ph / (range * 1.25);
    const y = e => bottom - (e - base) * scale;
    const xCur = W * (dist - d0) / (d1 - d0);

    for (let k = 0; k < cols; k++) {
      const da = d0 + (d1 - d0) * k / cols;
      const db = d0 + (d1 - d0) * (k + 1) / cols;
      const g = ((eles[k + 1] - eles[k]) / (db - da)) * 100;
      const x = k * step;
      ctx.globalAlpha = x < xCur ? 0.35 : 0.9;
      ctx.fillStyle = gradeColor(g);
      ctx.beginPath();
      ctx.moveTo(x, bottom);
      ctx.lineTo(x, y(eles[k]));
      ctx.lineTo(x + step + 0.5, y(eles[k + 1]));
      ctx.lineTo(x + step + 0.5, bottom);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // huidige positie
    const eCur = r.eleAt(dist);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(xCur, top); ctx.lineTo(xCur, bottom); ctx.stroke();
    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath(); ctx.arc(xCur, y(eCur), 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();

    // labels
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(`${Math.round(eCur)} m`, Math.min(xCur + 8, W - 50), top + 10);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '500 10px system-ui, sans-serif';
    ctx.fillText(`km ${(d0 / 1000).toFixed(0)}`, 4, H - 3);
    ctx.textAlign = 'right';
    ctx.fillText(`km ${(d1 / 1000).toFixed(0)}`, W - 4, H - 3);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
