// Workouts: .zwo / .mrc / .erg inlezen en geplande workouts ophalen uit Intervals.icu.

// Een workout is een lijst segmenten: {dur, from, to, free, abs}
// from/to zijn fracties van FTP (abs=false) of watts (abs=true).

export class Workout {
  constructor(name, segments) {
    this.name = name || 'Workout';
    this.segments = [];
    let t = 0;
    for (const s of segments) {
      if (!(s.dur > 0)) continue;
      this.segments.push({ ...s, start: t });
      t += s.dur;
    }
    this.duration = t;
  }

  // doel op tijdstip t (seconden)
  at(t) {
    if (t >= this.duration) return null;
    let i = 0;
    while (i < this.segments.length - 1 && this.segments[i].start + this.segments[i].dur <= t) i++;
    const s = this.segments[i];
    const f = (t - s.start) / s.dur;
    const val = s.from + (s.to - s.from) * f;
    return {
      index: i,
      seg: s,
      free: !!s.free,
      remaining: s.start + s.dur - t,
      watts: ftp => (s.abs ? val : val * ftp),
      next: this.segments[i + 1] || null,
    };
  }

  segWatts(s, ftp, which = 'from') {
    const v = s[which];
    return s.abs ? v : v * ftp;
  }
}

const num = (el, ...names) => {
  for (const n of names) {
    const v = el.getAttribute(n) ?? el.getAttribute(n.toLowerCase());
    if (v != null && v !== '') return parseFloat(v);
  }
  return NaN;
};

export function parseZwo(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Kon het .zwo-bestand niet lezen');
  const nameEl = doc.getElementsByTagName('name')[0];
  const wEl = doc.getElementsByTagName('workout')[0];
  if (!wEl) throw new Error('Geen <workout> gevonden in het bestand');
  const segs = [];
  for (const el of Array.from(wEl.children)) {
    const tag = el.tagName.toLowerCase();
    const dur = num(el, 'Duration');
    if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
      // Een ramp: de trainer krijgt elke seconde een nieuw doel, dus hij loopt geleidelijk op of af.
      // PowerLow is het begin, PowerHigh het eind (ook als PowerLow hoger is: dan loopt hij af).
      let lo = num(el, 'PowerLow'), hi = num(el, 'PowerHigh');
      if (isNaN(lo)) lo = num(el, 'Power');
      if (isNaN(hi)) hi = lo;
      // Niet elk programma schrijft een cooldown in die volgorde (Intervals.icu had er ook een fout in);
      // een cooldown loopt altijd af
      if (tag === 'cooldown' && lo < hi) [lo, hi] = [hi, lo];
      segs.push({ dur, from: lo, to: hi });
    } else if (tag === 'steadystate') {
      let p = num(el, 'Power');
      if (isNaN(p)) p = (num(el, 'PowerLow') + num(el, 'PowerHigh')) / 2;
      segs.push({ dur, from: p, to: p });
    } else if (tag === 'intervalst') {
      const rep = num(el, 'Repeat') || 1;
      const onD = num(el, 'OnDuration'), offD = num(el, 'OffDuration');
      // een bereik (PowerOnLow-PowerOnHigh) wordt het midden ervan, net als bij SteadyState
      const mid = (a, b) => (isNaN(a) ? b : isNaN(b) ? a : (a + b) / 2);
      let onP = num(el, 'OnPower');
      if (isNaN(onP)) onP = mid(num(el, 'PowerOnLow'), num(el, 'PowerOnHigh'));
      let offP = num(el, 'OffPower');
      if (isNaN(offP)) offP = mid(num(el, 'PowerOffLow'), num(el, 'PowerOffHigh'));
      for (let i = 0; i < rep; i++) {
        segs.push({ dur: onD, from: onP, to: onP });
        segs.push({ dur: offD, from: offP, to: offP });
      }
    } else if (tag === 'freeride' || tag === 'maxeffort') {
      segs.push({ dur, from: 0, to: 0, free: true });
    }
  }
  if (!segs.length) throw new Error('Geen intervallen gevonden in de workout');
  return new Workout(nameEl ? nameEl.textContent.trim() : 'Workout', segs);
}

// .mrc (procent van FTP) en .erg (watts)
export function parseErgMrc(text, fileName = '') {
  const lines = text.split(/\r?\n/);
  let inData = false, abs = null, name = '';
  const pts = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const up = line.toUpperCase();
    if (up.startsWith('[COURSE DATA]')) { inData = true; continue; }
    if (up.startsWith('[END COURSE DATA]')) { inData = false; continue; }
    if (up.startsWith('[')) { inData = false; continue; }
    if (!inData) {
      if (up.startsWith('DESCRIPTION') || up.startsWith('FILE NAME')) name = name || line.split('=').slice(1).join('=').trim();
      if (/MINUTES\s+PERCENT/.test(up)) abs = false;
      if (/MINUTES\s+WATTS/.test(up)) abs = true;
      continue;
    }
    const parts = line.split(/\s+/).map(parseFloat);
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) pts.push([parts[0] * 60, parts[1]]);
  }
  if (abs == null) abs = /\.erg$/i.test(fileName);
  if (pts.length < 2) throw new Error('Geen workoutgegevens gevonden');
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i];
    const [t1, v1] = pts[i + 1];
    const dur = t1 - t0;
    if (dur <= 0) continue;
    segs.push({ dur, from: abs ? v0 : v0 / 100, to: abs ? v1 : v1 / 100, abs });
  }
  return new Workout(name || fileName.replace(/\.[^.]+$/, ''), segs);
}

export function parseWorkoutFile(text, fileName) {
  if (/\.zwo$/i.test(fileName) || /<workout_file/i.test(text)) return parseZwo(text);
  return parseErgMrc(text, fileName);
}

// ---------- Intervals.icu ----------

const API = 'https://intervals.icu/api/v1';

function authHeader(key) {
  return { Authorization: 'Basic ' + btoa('API_KEY:' + key.trim()) };
}

const isoDate = d => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

export async function intervalsPlanned(key, athleteId) {
  const from = new Date(); from.setDate(from.getDate() - 2);
  const to = new Date(); to.setDate(to.getDate() + 7);
  const url = `${API}/athlete/${encodeURIComponent(athleteId || '0')}/events?oldest=${isoDate(from)}&newest=${isoDate(to)}&category=WORKOUT`;
  const res = await fetch(url, { headers: authHeader(key) });
  if (res.status === 401 || res.status === 403) throw new Error('Intervals.icu weigert de API-sleutel of het atleet-ID');
  if (!res.ok) throw new Error('Intervals.icu gaf fout ' + res.status);
  const list = await res.json();
  return list
    .filter(e => !e.type || /ride/i.test(e.type))
    .map(e => ({ id: e.id, name: e.name || 'Workout', date: (e.start_date_local || '').slice(0, 10), duration: e.moving_time || 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function intervalsWorkout(key, athleteId, eventId) {
  const url = `${API}/athlete/${encodeURIComponent(athleteId || '0')}/events/${eventId}/download.zwo`;
  const res = await fetch(url, { headers: authHeader(key) });
  if (!res.ok) throw new Error('Workout downloaden mislukt (' + res.status + ')');
  return parseZwo(await res.text());
}
