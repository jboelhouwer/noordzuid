// Workoutgrafiek onderin het workoutkaartje. Elk blok is een interval: hoe hoger, hoe zwaarder (procent
// van je FTP), en hoe donkerder paars, hoe zwaarder de zone. Rond je FTP is het blok precies de paarse
// accentkleur, herstel is heel licht, alles boven je VO2max bijna zwart. Een ramp loopt in kleur mee.
// Wat je al gedaan hebt wordt lichter; het zwarte streepje met de stip is waar je nu bent.
// Vrije blokken zijn grijs, de gestippelde lijn is je FTP.

const TEXT = '#121212';
const FREE = '#e3e3e3';
const LINE = '#d6d6d6';

// zones naar Coggan, in procent van je FTP, van licht naar donker paars
const ZONES = [
  [0.55, '#e2ddfd'], // 1 herstel
  [0.76, '#beb3fb'], // 2 duur
  [0.91, '#937ff8'], // 3 tempo
  [1.06, '#5b3df5'], // 4 rond je FTP
  [1.21, '#4224d2'], // 5 VO2max
  [1.51, '#2c1696'], // 6 anaeroob
  [Infinity, '#1b0d5e'], // 7 sprint
];
export const zoneColor = f => ZONES.find(([max]) => f < max)[1];

export class WorkoutChart {
  constructor(canvas) {
    this.c = canvas;
  }

  // w: Workout, t: seconden in de workout, ftp in watt
  draw(w, t, ftp) {
    const c = this.c;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H || !w || !(w.duration > 0)) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const frac = (s, k) => (s.free ? 0.5 : s.abs ? s[k] / ftp : s[k]);
    let maxF = 1.2;
    for (const s of w.segments) maxF = Math.max(maxF, frac(s, 'from'), frac(s, 'to'));
    const top = 3, bottom = H;
    const ph = bottom - top;
    if (ph < 10) return;
    const x = s => (s / w.duration) * W;
    const y = f => bottom - (f / maxF) * ph;
    const now = Math.max(0, Math.min(t, w.duration));
    const px = x(now);

    // blokken in de tint van hun zone; een ramp krijgt een verloop van de begin- naar de eindzone
    for (const s of w.segments) {
      let x0 = x(s.start), x1 = x(s.start + s.dur);
      if (x1 - x0 > 3) { x0 += 0.5; x1 -= 0.5; } // een haarlijn ruimte tussen de blokken
      const f0 = frac(s, 'from'), f1 = frac(s, 'to');
      if (s.free) ctx.fillStyle = FREE;
      else if (zoneColor(f0) === zoneColor(f1)) ctx.fillStyle = zoneColor(f0);
      else {
        const g = ctx.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0, zoneColor(f0));
        g.addColorStop(1, zoneColor(f1));
        ctx.fillStyle = g;
      }
      ctx.beginPath();
      ctx.moveTo(x0, bottom);
      ctx.lineTo(x0, y(f0));
      ctx.lineTo(x1, y(f1));
      ctx.lineTo(x1, bottom);
      ctx.closePath();
      ctx.fill();
    }

    // wat je al gedaan hebt lichter
    if (px > 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.fillRect(0, 0, px, H);
    }

    // FTP-lijn over de blokken heen
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y(1)) + 0.5); ctx.lineTo(W, Math.round(y(1)) + 0.5); ctx.stroke();
    ctx.setLineDash([]);

    // waar je nu bent: een zwart streepje over de hele hoogte, met een stip op het blok
    const a = w.at(Math.min(now, w.duration - 0.001));
    let f = 0.5;
    if (a && !a.free) {
      const s = a.seg;
      const p = (now - s.start) / s.dur;
      f = frac(s, 'from') + (frac(s, 'to') - frac(s, 'from')) * p;
    }
    const cx = Math.max(4, Math.min(W - 4, px)), cy = Math.max(4, y(f));
    ctx.fillStyle = TEXT;
    ctx.fillRect(Math.round(cx) - 1, 0, 2, H);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = TEXT;
    ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();
  }
}
