// Workoutgrafiek (stijl I): staat op de plek van het hoogteprofiel zolang je een workout rijdt.
// Elk blok is een interval; hoe hoger, hoe zwaarder (procent van je FTP). Wat je al gedaan hebt is paars,
// wat nog komt zwart, vrije blokken grijs. De gestippelde lijn is je FTP, de paarse stip is waar je nu bent.

const ACCENT = '#5b3df5';
const ACCENT_SOFT = '#cdc4fd';
const TEXT = '#121212';
const FREE = '#d9d9d9';
const LINE = '#e3e3e3';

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
    const top = 6, bottom = H - 1;
    const ph = bottom - top;
    if (ph < 10) return;
    const x = s => (s / w.duration) * W;
    const y = f => bottom - (f / maxF) * ph;
    const now = Math.max(0, Math.min(t, w.duration));
    const px = x(now);

    // FTP-lijn
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y(1)) + 0.5); ctx.lineTo(W, Math.round(y(1)) + 0.5); ctx.stroke();
    ctx.setLineDash([]);

    // blokken: eerst alles in de kleur van "nog te doen", daarna het gedane stuk er paars overheen
    const blocks = (fill, freeFill) => {
      for (const s of w.segments) {
        let x0 = x(s.start), x1 = x(s.start + s.dur);
        if (x1 - x0 > 3) { x0 += 0.5; x1 -= 0.5; } // een haarlijn ruimte tussen de blokken
        ctx.fillStyle = s.free ? freeFill : fill;
        ctx.beginPath();
        ctx.moveTo(x0, bottom);
        ctx.lineTo(x0, y(frac(s, 'from')));
        ctx.lineTo(x1, y(frac(s, 'to')));
        ctx.lineTo(x1, bottom);
        ctx.closePath();
        ctx.fill();
      }
    };
    blocks(TEXT, FREE);
    if (px > 0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, px, H); ctx.clip();
      blocks(ACCENT, ACCENT_SOFT);
      ctx.restore();
    }

    // waar je nu bent: stip boven op het blok, met een witte rand
    const a = w.at(Math.min(now, w.duration - 0.001));
    let f = 0.5;
    if (a && !a.free) {
      const s = a.seg;
      const p = (now - s.start) / s.dur;
      f = frac(s, 'from') + (frac(s, 'to') - frac(s, 'from')) * p;
    }
    const cx = Math.max(5, Math.min(W - 5, px)), cy = Math.max(5, y(f));
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(cx, cy, 6.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill();
  }
}
