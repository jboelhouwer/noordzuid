// Noord–Zuid Indoor: fiets de route van de Noordkaap naar het Drielandenpunt op je trainer.

import { Route } from './route.js';
import { speedStep, physParams } from './physics.js';
import { Trainer, HeartRateMonitor, bluetoothAvailable, noChooser, isBrave, BRAVE_TEXT, connectProblem } from './ble.js';
import { parseWorkoutFile, intervalsPlanned, intervalsWorkout } from './workout.js';
import { buildFit } from './fit.js';
import { ModernMap, OldMap, OLD_YEARS, yearLabel } from './maps.js';
import { Profile } from './profile.js';
import { WorkoutChart } from './wochart.js';
import { Wind, windGrade } from './wind.js';
import { Pois, shortName } from './poi.js';
import { EarthMap } from './earth.js';
import { drawCard } from './card.js';
import * as store from './storage.js';

const $ = id => document.getElementById(id);
const nf0 = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
const fmtDate = ts => new Date(ts).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });

let settings = store.getSettings();
let route, modern, old, earth, profile, woChart;
let shownMap = null; // de kaart die nu in beeld is
const trainer = new Trainer();
const hrm = new HeartRateMonitor();

const wind = new Wind();
const pois = new Pois();
const S = {
  dist: 0, v: 0, heading: 0, grade: 0, head: 0,
  riding: false, paused: false, ride: null,
  P: 0, cad: 0, hr: 0,
  tr: { power: 0, powerTs: -1e9, cad: 0, cadTs: -1e9 },
  hrVal: 0, hrTs: -1e9,
  demo: false, demoPower: 150, demoHr: 95,
  workout: null, wT: 0, workoutDone: false, intensity: 1,
  sentErg: null, sentGrade: null, sentGradeAt: 0, lastCtrl: 0,
  lastTickAt: performance.now(), lastSave: 0,
  passed: new Set(), lastFifty: 0, climbWarned: false,
  view: 'nav', mapDirty: true,
};

init().catch(err => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend',
    `<div class="warn" style="position:fixed;inset:auto 16px 16px 16px;z-index:300">Starten mislukt: ${esc(err.message)}</div>`);
});

async function init() {
  const data = await fetch('data/route.json').then(r => r.json());
  route = new Route(data);
  S.dist = route.clamp(store.getProgress().dist || 0);
  resetMilestones();
  S.heading = route.heading(S.dist);
  modern = new ModernMap($('map-modern'), route, route.at(S.dist), { overview: true, padding: overviewPadding });
  profile = new Profile($('profile'), route);
  woChart = new WorkoutChart($('wo-profile'));
  buildRouteProgress();
  setupUI();
  setView(settings.view || 'nav');
  if (settings.view3d && settings.googleKey) set3d(true);
  syncOverview();
  // komt er bovenin een kaartje bij (workout, simulatie, jaar) of gaat er een weg, maak het overzicht dan opnieuw passend
  new ResizeObserver(() => {
    for (const m of [modern, old, earth]) if (m && m.overview && m.follow) m.fitPending = m.fitPending || true;
    S.mapDirty = true;
  }).observe($('top-stack'));
  if (settings.poi) enablePois();
  checkUnfinishedRide();
  setInterval(tick, 100);
  setInterval(updateStats, 250);
  requestAnimationFrame(frame);
  window.NZ = { S, route, modern, trainer, hrm, get old() { return old; }, get earth() { return earth; } }; // handig bij foutzoeken
  window.addEventListener('resize', () => { modern.resize(); old && old.resize(); earth && earth.resize(); S.mapDirty = true; });
}

function resetMilestones() {
  S.passed = new Set(route.waypoints.filter(w => w.dist <= S.dist + 1).map(w => w.name));
  S.lastFifty = Math.floor(S.dist / 50000);
  S.climbWarned = S.dist > route.total - 3100;
}

// ---------------- weergave ----------------

function setView(v) {
  if (v !== 'old') v = 'nav';
  S.view = v;
  settings.view = v;
  store.setSettings(settings);
  document.querySelectorAll('#view-seg button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  const isOld = v === 'old';
  const is3d = !isOld && !!settings.view3d && !!earth;
  $('map-old').classList.toggle('hidden', !isOld);
  $('map-modern').classList.toggle('hidden', isOld || is3d);
  $('map-earth').classList.toggle('hidden', !is3d);
  $('year-box').classList.toggle('hidden', !isOld);
  $('btn-3d').hidden = isOld;
  $('btn-3d').setAttribute('aria-pressed', String(is3d));
  $('btn-3d').title = is3d ? 'Terug naar de gewone kaart' : '3D-weergave met luchtbeelden van Google';
  if (isOld) {
    if (!old) {
      old = new OldMap($('map-old'), route, route.at(S.dist), settings.oldYear, { overview: !S.riding, padding: overviewPadding });
      if (pois.loaded) { const marks = pois.markers; old.setPois(marks, i => showPoi(marks[i], true)); old.showPois(settings.poi); }
    }
    else old.resize();
  } else if (!is3d) {
    modern.resize();
  }
  // De app beweegt alleen de kaart die je ziet. Een kaart die net weer in beeld komt, springt meteen
  // naar het poppetje; anders zou hij vanaf het overzicht invliegen als de rit begon toen hij verborgen was.
  const shown = activeMap();
  if (shown !== shownMap) {
    if (shownMap && shown && shown.snap) shown.snap();
    shownMap = shown;
  }
  S.mapDirty = true;
}

// 3D-knopje op de Nu-kaart: wisselen tussen de gewone kaart en de 3D-beelden van Google.
// De 3D-kaart wordt één keer gemaakt (Google rekent per keer laden) en daarna alleen getoond of verborgen.
function set3d(on) {
  if (on && !settings.googleKey) {
    toast('Vul eerst je Google Maps API-sleutel in bij Instellingen');
    openSheet();
    return;
  }
  settings.view3d = on;
  store.setSettings(settings);
  // de kaart waar je naartoe wisselt neemt de zoom van het volgen over, zodat je hetzelfde blijft zien
  if (on && earth) earth.zoom = modern.zoom;
  else if (!on && earth) { modern.zoom = earth.zoom; modern.forceZoom = true; }
  if (on && !earth) {
    $('map-earth').classList.remove('hidden'); // eerst zichtbaar, dan weet de 3D-kaart hoe groot hij is
    earth = new EarthMap($('map-earth'), route, route.at(S.dist), settings.googleKey, {
      overview: !S.riding, padding: overviewPadding, heading: S.heading, zoom: modern.zoom,
      labels: settings.labels3d !== false, mapId: settings.mapId3d,
      onError: text => {
        earth = null;
        toast(text, 9000);
        set3d(false);
      },
    });
    if (pois.loaded) { const marks = pois.markers; earth.setPois(marks, i => showPoi(marks[i], true)); earth.showPois(settings.poi); }
  }
  setView(S.view);
}

const activeMap = () => (S.view === 'old' ? old : settings.view3d && earth ? earth : modern);

// Overzicht (hele route van boven) zolang je niet fietst; tijdens een rit volgt de kaart jou.
function syncOverview() {
  const on = !S.riding;
  modern.setOverview(on);
  old && old.setOverview(on);
  earth && earth.setOverview(on);
  const btn = $('btn-follow');
  btn.classList.toggle('ov', on);
  btn.setAttribute('aria-label', on ? 'Toon de hele route' : 'Volg mij');
  btn.title = on ? 'Hele route' : 'Volg mij';
  S.mapDirty = true;
}

// vrije ruimte op de kaart voor het overzicht: onder de knoppen bovenin en boven de knoppen onderin
function overviewPadding() {
  const stage = $('stage').getBoundingClientRect();
  const stack = $('top-stack').getBoundingClientRect();
  const top = Math.max($('topbar').getBoundingClientRect().bottom, stack.height ? stack.bottom : 0) - stage.top;
  const bottom = stage.bottom - $('map-bottom').getBoundingClientRect().top;
  const side = Math.max(24, Math.round(stage.width * 0.08));
  // bovenin extra ruimte voor het vlaggetje van de Noordkaap, dat boven het beginpunt staat
  return { top: Math.round(top + 40), bottom: Math.round(bottom + 18), left: side, right: side };
}

const FOLLOW_RESUME_MS = 30000; // na een halve minuut niets doen gaat de kaart je weer volgen
let lastFrame = 0, lastAnim = 0, lastDrawnD = -1;

function frame(now) {
  requestAnimationFrame(frame);
  const map = activeMap();
  if (!map) return;
  animateRider(map, now);

  if (S.riding && !map.follow && now - map.lastInteract > FOLLOW_RESUME_MS) {
    map.setFollow(true);
    S.mapDirty = true;
  }
  $('btn-follow').classList.toggle('hidden', map.follow);

  const minGap = S.view === 'old' ? 90 : 33;
  if (now - lastFrame < minGap) return;
  lastFrame = now;
  let d = S.dist;
  if (S.riding && !S.paused) d = route.clamp(S.dist + S.v * Math.min(0.2, (now - S.lastTickAt) / 1000));
  const target = route.heading(d);
  let diff = ((target - S.heading + 540) % 360) - 180;
  S.heading = (S.heading + diff * 0.08 + 360) % 360;
  if (!S.mapDirty && Math.abs(d - lastDrawnD) < 0.02 && Math.abs(diff) < 0.05) return;
  S.mapDirty = false;
  lastDrawnD = d;
  map.update(route.at(d), S.heading, d);
}

// de fietser: knieën op je cadans, banden op je snelheid, stil als jij stilstaat
function animateRider(map, now) {
  const dt = Math.min(0.1, Math.max(0, (now - lastAnim) / 1000));
  lastAnim = now;
  const moving = S.riding && !S.paused && S.v > 0.3;
  const rpm = moving ? (S.cad > 0 ? S.cad : S.P > 0 ? 85 : 0) : 0;
  S.crank = ((S.crank || 0.6) + (rpm / 60) * 2 * Math.PI * dt) % (2 * Math.PI);
  S.roll = ((S.roll || 0) + (moving ? Math.min(12, S.v * 1.5) : 0) * dt) % 400;
  map.cyclist.draw(S.crank, S.roll);
}

// ---------------- simulatie ----------------

function readInputs(now) {
  if (S.demo && !trainer.connected) {
    // simulatie zonder trainer
    const tgt = workoutTarget();
    const base = tgt != null ? tgt : S.demoPower;
    const active = S.riding && !S.paused;
    S.P = active ? Math.max(0, Math.round(base + (Math.random() - 0.5) * 8)) : 0;
    S.cad = S.P > 0 ? 86 + Math.round(Math.random() * 5) : 0;
  } else {
    S.P = now - S.tr.powerTs < 3000 ? Math.max(0, S.tr.power) : 0;
    S.cad = now - S.tr.cadTs < 3000 ? S.tr.cad : 0;
  }
  if (now - S.hrTs < 5000) {
    S.hr = S.hrVal;
  } else if (S.demo) {
    S.demoHr += (95 + S.P * 0.32 - S.demoHr) * 0.004;
    S.hr = Math.round(S.demoHr);
  } else {
    S.hr = 0;
  }
}

function tick() {
  const now = performance.now();
  let dt = (now - S.lastTickAt) / 1000;
  S.lastTickAt = now;
  if (dt > 5) dt = 5;
  if (dt < 0) dt = 0;
  readInputs(now);

  if (S.riding && !S.paused) {
    const pp = physParams(settings);
    let rem = dt;
    while (rem > 1e-6) {
      const h = Math.min(0.1, rem);
      rem -= h;
      S.v = speedStep(S.v, S.P, route.grade(S.dist), h, pp, S.head);
      const e0 = route.eleAt(S.dist);
      S.dist = route.clamp(S.dist + S.v * h);
      const e1 = route.eleAt(S.dist);
      if (e1 > e0) S.ride.ascent += e1 - e0;
      if (S.v > 0.3 || S.P > 0) {
        S.ride.active += h;
        if (S.workout && !S.workoutDone) S.wT += h;
      }
    }
    if (S.workout && !S.workoutDone && S.wT >= S.workout.duration) {
      S.workoutDone = true;
      toast('💪 Workout klaar! Je fietst vrij verder over de route.');
    }
    recordSample();
    checkMilestones();
    if (S.dist >= route.total - 0.5) finishRoute();
  }
  S.grade = route.grade(S.dist);
  S.head = wind.headwind(route.heading(S.dist), settings.wind / 100);
  controlTrainer(now);
  if (S.riding && now - S.lastSave > 30000) persist();
}

function recordSample() {
  const sec = Math.floor(Date.now() / 1000);
  if (sec === S.ride.lastSec) return;
  if (!(S.v > 0.3 || S.P > 0)) return;
  S.ride.lastSec = sec;
  const p = route.at(S.dist);
  S.ride.samples.push([
    sec, +p.lat.toFixed(6), +p.lon.toFixed(6), +p.ele.toFixed(1),
    +(S.dist - S.ride.startDist).toFixed(1), +S.v.toFixed(2), Math.round(S.P), S.hr || 0, Math.round(S.cad) || 0,
  ]);
}

function workoutTarget() {
  if (!S.workout || S.workoutDone || !S.riding) return null;
  const a = S.workout.at(S.wT);
  if (!a || a.free) return null;
  return Math.round(a.watts(settings.ftp) * S.intensity);
}

function controlTrainer(now) {
  if (!trainer.connected || now - S.lastCtrl < 1000) return;
  S.lastCtrl = now;
  const tgt = workoutTarget();
  if (tgt != null) {
    if (S.sentErg == null || Math.abs(tgt - S.sentErg) >= 1) {
      trainer.setErg(tgt);
      S.sentErg = tgt;
      S.sentGrade = null;
    }
  } else {
    // helling van de route plus de wind, omgerekend naar een extra helling
    const wg = windGrade(Math.max(S.v, 3), S.head, physParams(settings));
    const g = Math.round((route.grade(S.dist + 5) * (settings.difficulty / 100) + wg) * 10) / 10;
    if (S.sentGrade == null || Math.abs(g - S.sentGrade) >= 0.1 || now - S.sentGradeAt > 15000) {
      trainer.setGrade(g);
      S.sentGrade = g;
      S.sentGradeAt = now;
      S.sentErg = null;
    }
  }
}

function checkMilestones() {
  for (const wp of route.waypoints) {
    if (wp.dist > 0 && wp.dist < route.total - 1 && !S.passed.has(wp.name) && S.dist >= wp.dist) {
      S.passed.add(wp.name);
      toast(`🎉 ${wp.name} bereikt!`, 6000);
    }
  }
  const k = Math.floor(S.dist / 50000);
  if (k > S.lastFifty) {
    S.lastFifty = k;
    toast(`${k * 50} km gefietst! Nog ${nf0.format((route.total - S.dist) / 1000)} km naar het Drielandenpunt`, 6000);
  }
  if (!S.climbWarned && S.dist > route.total - 3100) {
    S.climbWarned = true;
    toast('⛰️ De slotklim begint: nog 3 km en 130 hoogtemeters naar het Drielandenpunt!', 7000);
  }
}

// ---------------- rit ----------------

function canRide() {
  return trainer.connected || S.demo;
}

function startRide() {
  if (!canRide()) {
    toast('Verbind eerst je trainer, of zet de simulatie aan in het menu');
    openSheet();
    return;
  }
  if (S.dist >= route.total - 1) {
    toast('Je hebt de route al uitgereden! Zet je positie terug in het menu.');
    return;
  }
  S.ride = {
    id: Date.now(), startTs: Date.now(), startDist: S.dist, endDist: S.dist,
    active: 0, ascent: 0, samples: [], lastSec: 0,
  };
  S.riding = true;
  S.paused = false;
  S.v = 0;
  S.wT = 0;
  S.workoutDone = false;
  S.sentErg = S.sentGrade = null;
  S.lastTickAt = performance.now();
  resetMilestones();
  requestWakeLock();
  updateControls();
  syncOverview();
  persist();
  toast(S.workout ? `Workout "${S.workout.name}" gestart` : 'Goede rit! 🚴');
}

function togglePause() {
  S.paused = !S.paused;
  if (S.paused) S.v = 0;
  S.lastTickAt = performance.now();
  updateControls();
  persist();
}

function stopRide() {
  showModal('Rit stoppen?', '<p class="muted">Je voortgang op de route blijft bewaard. Volgende keer ga je verder waar je nu bent.</p>', [
    { label: 'Doorfietsen', onClick: closeModal },
    { label: 'Stoppen en opslaan', cls: 'danger', onClick: () => { closeModal(); endRide(false); } },
  ]);
}

function finishRoute() {
  S.dist = route.total;
  endRide(true);
}

function summarize(r) {
  const smp = r.samples;
  const n = smp.length || 1;
  const sumP = smp.reduce((a, s) => a + s[6], 0);
  const hrs = smp.filter(s => s[7] > 0);
  return {
    id: r.id,
    date: r.startTs,
    startDist: r.startDist,
    endDist: r.endDist,
    distance: r.endDist - r.startDist,
    time: r.active,
    ascent: r.ascent,
    avgP: sumP / n,
    avgHr: hrs.length ? hrs.reduce((a, s) => a + s[7], 0) / hrs.length : 0,
    workout: r.workout || null,
  };
}

function endRide(finished) {
  const r = S.ride;
  if (!r) return;
  r.endDist = S.dist;
  r.workout = S.workout ? S.workout.name : null;
  S.riding = false;
  S.paused = false;
  S.ride = null;
  S.v = 0;
  releaseWakeLock();
  hidePoi();
  store.setProgress(S.dist);
  updateControls();
  syncOverview();
  if (r.samples.length < 10) {
    store.setCurrentRide(null);
    showModal('Rit gestopt', '<p class="muted">Deze rit was te kort om op te slaan.</p>', [{ label: 'Oké', cls: 'primary', onClick: closeModal }]);
    return;
  }
  const ride = { ...summarize(r), samples: r.samples };
  store.addRide(ride);
  renderRides();
  showSummary(ride, finished);
}

function persist() {
  S.lastSave = performance.now();
  store.setProgress(S.dist);
  if (S.ride) {
    S.ride.endDist = S.dist;
    S.ride.paused = S.paused;
    store.setCurrentRide(S.ride);
  }
}

function checkUnfinishedRide() {
  const cur = store.getCurrentRide();
  if (!cur || !cur.samples || !cur.samples.length) { store.setCurrentRide(null); return; }
  const km = (cur.endDist - cur.startDist) / 1000;
  showModal('Onafgemaakte rit gevonden',
    `<p class="muted">Je rit van ${fmtDate(cur.startTs)} (${nf1.format(km)} km, ${fmtTime(cur.active)}) is niet afgesloten. Wil je verder fietsen of de rit opslaan?</p>`,
    [
      { label: 'Opslaan en afsluiten', onClick: () => { closeModal(); S.ride = cur; S.dist = cur.endDist; S.riding = true; endRide(false); } },
      {
        label: 'Verder fietsen', cls: 'primary', onClick: () => {
          closeModal();
          S.ride = cur; S.dist = cur.endDist; S.riding = true; S.paused = true;
          resetMilestones();
          updateControls();
          syncOverview();
          toast('Druk op Hervat als je trainer verbonden is');
        },
      },
    ]);
}

// again: later nog eens bekeken vanuit de lijst met ritten
function showSummary(ride, finished, again = false) {
  const title = again ? `Rit van ${fmtDate(ride.date)}` : finished ? '🏁 Je bent bij het Drielandenpunt!' : 'Rit opgeslagen';
  const togo = (route.total - ride.endDist) / 1000;
  const body = `
    ${finished ? '<p>Gefeliciteerd! Je hebt Nederland van noord naar zuid doorkruist. 🇳🇱</p>' : ''}
    <div class="summary">
      <div><small>Afstand</small><b>${nf2.format(ride.distance / 1000)} km</b></div>
      <div><small>Tijd</small><b>${fmtTime(ride.time)}</b></div>
      <div><small>Gem. vermogen</small><b>${nf0.format(ride.avgP)} W</b></div>
      <div><small>Gem. hartslag</small><b>${ride.avgHr ? nf0.format(ride.avgHr) + ' bpm' : '–'}</b></div>
      <div><small>Hoogtemeters</small><b>${nf0.format(ride.ascent)} m</b></div>
      <div><small>Nog te gaan</small><b>${nf1.format(togo)} km</b></div>
    </div>
    <div class="card-row">
      <a id="card-link" class="card-thumb" target="_blank" rel="noopener" aria-label="Plaatje groot bekijken"><span class="muted small">Plaatje maken…</span></a>
      <div>
        <small class="muted">Titel en foto voor Strava</small>
        <b id="card-title">${esc(rideName(ride)).replace('km ', 'km&nbsp;').replace(' → ', '&nbsp;→&nbsp;')}</b>
        <div class="row wrap">
          <button class="btn" id="card-copy">Titel kopiëren</button>
          <button class="btn" id="card-save" disabled>Plaatje opslaan</button>
          <button class="btn hidden" id="card-share">Delen</button>
        </div>
      </div>
    </div>
    ${ride.samples ? '<p class="muted small">Download het FIT-bestand en upload het op strava.com via Uploaden → Bestand. Zet daarna bij je rit de titel en het plaatje erbij.</p>'
    : '<p class="muted small">Van deze rit is geen FIT-bestand meer: de app bewaart dat alleen van je laatste drie ritten.</p>'}`;
  const actions = [{ label: 'Sluiten', onClick: closeModal }];
  if (ride.samples) {
    if (settings.intervalsKey) actions.unshift({ label: 'Naar Intervals.icu', onClick: () => uploadIntervals(ride) });
    actions.push({ label: 'FIT downloaden', cls: 'primary', onClick: () => downloadFit(ride) });
  }
  showModal(title, body, actions);
  fillCard(ride);
}

// ---------------- voortgangsplaatje ----------------

// De hoeveelste etappe is dit? Tellen vanaf de laatste rit die bij km 0 begon, zodat proefritten van
// vóór een nieuwe start niet meetellen.
function stageNr(ride) {
  let n = 0;
  for (const r of store.getRides()) { // nieuwste eerst
    if (r.date > ride.date) continue;
    n++;
    if (r.startDist < 1) break;
  }
  return Math.max(1, n);
}

let cardUrl = null;
async function fillCard(ride) {
  const link = $('card-link'), title = rideName(ride);
  $('card-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(title);
      toast('Titel gekopieerd');
    } catch {
      getSelection().selectAllChildren($('card-title')); // dan kun je hem zelf kopiëren
      toast('Kopiëren mag niet van de browser. De titel is nu geselecteerd.');
    }
  });
  let blob;
  try {
    blob = await drawCard(route, { ...ride, stage: stageNr(ride), time: fmtTime(ride.time) });
  } catch (e) {
    console.warn('Plaatje maken mislukt', e);
    if (link.isConnected) link.firstElementChild.textContent = 'Plaatje maken is niet gelukt';
    return;
  }
  if (!link.isConnected) return; // venster is intussen dicht of van een andere rit
  if (cardUrl) URL.revokeObjectURL(cardUrl);
  cardUrl = URL.createObjectURL(blob);
  const file = new File([blob], rideFileName(ride).replace(/\.fit$/, '.png'), { type: 'image/png' });
  const img = new Image();
  img.src = cardUrl;
  img.alt = `Voortgang na deze rit: ${nf1.format(ride.endDist / 1000)} van ${nf1.format(route.total / 1000)} km`;
  link.replaceChildren(img);
  link.href = cardUrl;
  $('card-save').disabled = false;
  $('card-save').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = cardUrl;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    $('card-share').classList.remove('hidden');
    $('card-share').addEventListener('click', () => navigator.share({ files: [file], title }).catch(e => {
      if (e.name !== 'AbortError') toast('Delen lukt hier niet. Sla het plaatje op.');
    }));
  }
}

function rideFitBytes(ride) {
  const samples = ride.samples.map(s => ({ t: s[0], lat: s[1], lon: s[2], ele: s[3], d: s[4], v: s[5], p: s[6], hr: s[7], cad: s[8] }));
  return buildFit(samples, { map: !!settings.fitMap });
}

function rideFileName(ride) {
  const d = new Date(ride.date);
  const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `NoordZuid_${ds}_km${Math.round(ride.startDist / 1000)}-${Math.round(ride.endDist / 1000)}.fit`;
}

function rideName(ride) {
  return `Noord–Zuid etappe ${stageNr(ride)}: km ${nf1.format(ride.startDist / 1000)} → ${nf1.format(ride.endDist / 1000)}`;
}

function downloadFit(ride) {
  try {
    const bytes = rideFitBytes(ride);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = rideFileName(ride);
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  } catch (e) {
    toast('FIT maken mislukt: ' + e.message);
  }
}

async function uploadIntervals(ride) {
  try {
    const bytes = rideFitBytes(ride);
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: 'application/octet-stream' }), rideFileName(ride));
    const id = encodeURIComponent(settings.intervalsAthlete || '0');
    const res = await fetch(`https://intervals.icu/api/v1/athlete/${id}/activities?name=${encodeURIComponent(rideName(ride))}`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + btoa('API_KEY:' + settings.intervalsKey.trim()) },
      body: fd,
    });
    if (!res.ok) throw new Error('fout ' + res.status);
    toast('✅ Rit staat in Intervals.icu');
  } catch (e) {
    toast('Uploaden naar Intervals.icu mislukt: ' + e.message);
  }
}

// ---------------- wake lock ----------------

let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) { console.warn('Wake lock niet gelukt', e); }
}
function releaseWakeLock() {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (S.riding) requestWakeLock(); }
  else if (route) persist();
});
window.addEventListener('pagehide', () => route && persist());

// ---------------- scherm bijwerken ----------------

let statCount = 0;
// ---------------- rare plekken, leuke feitjes en bezienswaardigheden ----------------

async function enablePois() {
  try {
    await pois.load();
  } catch (e) {
    console.warn('Bezienswaardigheden laden mislukt', e);
    return;
  }
  pois.seek(S.dist);
  const marks = pois.markers;
  const onClick = i => showPoi(marks[i], true);
  modern.setPois(marks, onClick);
  modern.showPois(settings.poi);
  if (earth) { earth.setPois(marks, onClick); earth.showPois(settings.poi); }
  if (old) { old.setPois(marks, onClick); old.showPois(settings.poi); }
}

// elke kwart seconde: is er iets nieuws gepasseerd, en moet het huidige kaartje weg?
function updatePois() {
  if (!settings.poi || !pois.loaded) return;
  if (!S.riding || S.paused) {
    pois.seek(S.dist); // stilstaan, positie zetten: pas na het starten tellen we weer
    return;
  }
  S.poiQueue = S.poiQueue || [];
  pois.prefetch(S.dist);
  for (const it of pois.due(S.dist)) S.poiQueue.push(it);
  // wat je al ver voorbij bent, slaan we over
  S.poiQueue = S.poiQueue.filter(it => S.dist < it.d + 1000);
  const cur = S.poiShown, now = Date.now();
  if (cur && cur.manual && now - cur.at > 60000) hidePoi();
  else if (cur && !cur.manual && (now - cur.at > 45000 || S.dist > Math.max(cur.item.d, cur.from) + 800)) hidePoi();
  const free = !S.poiShown || (!S.poiShown.manual && now - S.poiShown.at > 15000);
  if (S.poiQueue.length && free) showPoi(S.poiQueue.shift());
}

const POI_LABEL = { odd: 'Rare plek', fact: 'Leuk feitje', sight: 'Bezienswaardigheid', country: 'Even over de grens' };

function poiKicker(it, manual) {
  const label = POI_LABEL[it.kind] || 'Onderweg';
  if (it.off == null) return label;
  const ahead = it.d - S.dist;
  const km = m => `${nf1.format(m / 1000)} km`;
  if (manual && Math.abs(ahead) > 500) return `${label} · ${ahead > 0 ? `over ${km(ahead)}` : `${km(-ahead)} terug`}`;
  if (it.off < 40) return `${label} · aan de route`;
  return `${label} · ${it.off < 1000 ? `${it.off} m` : km(it.off)} ${it.side}`;
}

async function showPoi(it, manual = false) {
  const token = {};
  S.poiShown = { item: it, at: Date.now(), from: S.dist, manual, token };
  const card = $('poi-card');
  card.classList.remove('open', 'has-img');
  $('poi-kicker').textContent = poiKicker(it, manual);
  $('poi-title').textContent = shortName(it.name);
  $('poi-sub').textContent = it.desc || '';
  $('poi-text').textContent = '';
  $('poi-src').hidden = it.kind === 'country';
  $('poi-img').hidden = true;
  card.classList.remove('hidden');
  const sum = await pois.summary(it);
  if (S.poiShown?.token !== token) return; // intussen al een ander kaartje
  if (!sum) return;
  $('poi-text').textContent = sum.text;
  if (sum.thumb) {
    $('poi-img').src = sum.thumb;
    $('poi-img').hidden = false;
    card.classList.add('has-img');
  }
}

function hidePoi() {
  S.poiShown = null;
  $('poi-card').classList.add('hidden');
}

// windchip onderin de kaart: pijltje in de richting waar de wind heen waait, en of hij tegen of mee staat
function updateWind() {
  wind.maybeFetch(route, S.dist);
  const chip = $('wind-chip');
  const show = settings.wind > 0 && wind.ok;
  chip.hidden = !show;
  if (!show) return;
  const heading = route.heading(S.dist);
  const bearing = S.view === 'nav' ? activeMap().bearing || 0 : 0;
  // draai de kortste kant op, zodat het pijltje niet een rondje maakt als het over noord gaat
  const want = wind.from + 180 - bearing;
  const prev = S.windRot ?? want;
  S.windRot = prev + ((((want - prev) % 360) + 540) % 360) - 180;
  $('wind-arrow').style.transform = `rotate(${Math.round(S.windRot)}deg)`;
  const kmh = Math.round(wind.speed * 3.6);
  $('wind-text').textContent = kmh < 2 ? 'Windstil' : `${wind.kind(heading)} ${kmh} km/u`;
  chip.title = `Wind uit ${Math.round(wind.from)}°, ${kmh} km/u (vlagen ${Math.round(wind.gusts * 3.6)} km/u)`;
}

function updateStats() {
  updateWind();
  updatePois();
  if (!route) return;
  statCount++;
  const r = S.ride;
  const hasCad = trainer.connected || S.demo;
  $('s-power').textContent = nf0.format(S.P);
  $('s-speed').textContent = nf1.format(S.v * 3.6);
  $('s-hr').textContent = S.hr > 0 ? S.hr : '–';
  $('s-cad').textContent = hasCad ? nf0.format(S.cad) : '–';
  $('s-time').textContent = fmtTime(r ? r.active : 0);
  $('s-dist').textContent = `${nf1.format(r ? (S.dist - r.startDist) / 1000 : 0)} km`;
  $('s-asc').textContent = `${nf0.format(r ? r.ascent : 0)} m`;

  const grade = `${nf1.format(Math.abs(S.grade) < 0.05 ? 0 : S.grade)}%`;
  $('grade-badge').textContent = grade;
  $('s-grade').textContent = grade;
  const next = route.waypoints.find(w => w.dist > S.dist + 1);
  $('next-wp').textContent = next ? `${next.name.split(' ')[0]} · ${nf1.format((next.dist - S.dist) / 1000)} km` : '';
  if (S.riding && !$('sheet').classList.contains('hidden')) updateRideStatus();

  updateWorkoutUI();
  updateRouteProgress();
  if (S.view === 'old' && old) placeOldCyclist();
  // het hoogteprofiel staat altijd onderin; de intervallen van de workout staan in het workoutkaartje
  if (S.workout) woChart.draw(S.workout, S.workoutDone ? S.workout.duration : S.wT, settings.ftp);
  if (statCount % 2 === 0) profile.draw(S.dist);
}

// Voortgangsbalk over de hele route; een streepje markeert elk tussenpunt (het Middelpunt van Nederland).
function buildRouteProgress() {
  const track = $('rp-track');
  for (const w of route.waypoints.slice(1, -1)) {
    const tick = document.createElement('div');
    tick.className = 'rp-tick';
    tick.title = w.name;
    tick.style.left = `${(w.dist / route.total) * 100}%`;
    track.insertBefore(tick, $('rp-dot'));
  }
}

function updateRouteProgress() {
  const pct = Math.min(100, Math.max(0, (S.dist / route.total) * 100));
  $('rp-pct').textContent = `${nf1.format(pct)}%`;
  $('rp-km').textContent = nf1.format(S.dist / 1000);
  $('rp-togo').textContent = nf1.format((route.total - S.dist) / 1000);
  $('rp-fill').style.width = `${pct}%`;
  $('rp-dot').style.left = `${pct}%`;
  $('rp-track').setAttribute('aria-valuenow', pct.toFixed(1));
}

// Op de oude kaart (altijd noord boven) zetten we de fietser midden in het vrije stuk
// tussen de kaartjes bovenin (jaar, workout) en de knoppen onderin.
function placeOldCyclist() {
  const stage = $('stage').getBoundingClientRect();
  if (!stage.height) return;
  const stack = $('top-stack').getBoundingClientRect();
  const top = Math.max($('topbar').getBoundingClientRect().bottom, stack.height ? stack.bottom : 0) - stage.top;
  const bottom = $('map-bottom').getBoundingClientRect().top - stage.top;
  const offset = Math.max(0, Math.round((top + bottom) / 2 - stage.height / 2));
  if (offset !== old.offsetY) { old.offsetY = offset; S.mapDirty = true; }
}

// Onderin de kaart staat de startknop (of Hervat) zolang je niet fietst; tijdens het rijden staan daar
// de helling en het volgende punt. Pauze en Stop zitten in het menu.
function updateControls() {
  const startLabel = S.dist > 1 ? `Verder vanaf km ${nf1.format(S.dist / 1000)}` : 'Start rit';
  const showCta = !S.riding || S.paused;
  $('ride-cta').hidden = !showCta;
  $('map-info').hidden = showCta;
  $('btn-start').hidden = S.riding;
  $('btn-start').textContent = startLabel;
  $('btn-resume').hidden = !(S.riding && S.paused);
  $('btn-start2').hidden = S.riding;
  $('btn-start2').textContent = startLabel;
  $('btn-pause').hidden = !S.riding;
  $('btn-stop').hidden = !S.riding;
  $('btn-pause').textContent = S.paused ? 'Hervat' : 'Pauze';
  $('btn-pause').classList.toggle('primary', S.paused);
  $('demo-box').classList.toggle('hidden', !S.demo);
  updateRideStatus();
}

function updateRideStatus() {
  const km = nf1.format(S.dist / 1000);
  const togo = nf1.format((route.total - S.dist) / 1000);
  $('ride-status').textContent = !S.riding ? `Je staat bij km ${km}. Nog ${togo} km naar het Drielandenpunt.`
    : S.paused ? `Gepauzeerd bij km ${km}.`
      : `Je rijdt · ${fmtTime(S.ride ? S.ride.active : 0)} · km ${km}`;
}

function updateWorkoutUI() {
  const box = $('workout-box');
  if (!S.workout) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const w = S.workout, ftp = settings.ftp;
  $('wo-name').textContent = w.name;
  $('wo-intensity').textContent = `${Math.round(S.intensity * 100)}%`;
  if (S.workoutDone) {
    box.classList.add('free');
    $('wo-target').textContent = 'Klaar ✓';
    $('wo-remain').textContent = fmtTime(w.duration);
    $('wo-next').textContent = 'Vrij rijden over de route';
  } else {
    const a = w.at(S.wT);
    box.classList.toggle('free', a.free);
    $('wo-target').textContent = a.free ? 'Vrij' : nf0.format(a.watts(ftp) * S.intensity);
    $('wo-remain').textContent = fmtTime(a.remaining);
    const nx = a.next, seg = a.seg;
    const W = (s, k) => nf0.format(w.segWatts(s, ftp, k) * S.intensity);
    const isRamp = s => !s.free && Math.abs(w.segWatts(s, ftp, 'to') - w.segWatts(s, ftp, 'from')) >= 1;
    // tijdens een ramp: waar hij naartoe loopt; de laatste 15 seconden wat er hierna komt
    $('wo-next').textContent = !S.riding ? 'Start de rit om te beginnen'
      : isRamp(seg) && a.remaining > 15 ? `${seg.to > seg.from ? 'Loopt op' : 'Loopt af'} naar ${W(seg, 'to')} W`
        : nx ? `Hierna: ${nx.free ? 'vrij' : isRamp(nx) ? `${W(nx, 'from')} → ${W(nx, 'to')} W` : W(nx, 'from') + ' W'} · ${fmtTime(nx.dur)}`
          : 'Laatste blok';
  }
}

let toastTimer = null;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function showModal(title, html, actions) {
  $('modal-title').textContent = title;
  $('modal-body').innerHTML = html;
  const box = $('modal-actions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.cls || '');
    b.textContent = a.label;
    b.addEventListener('click', a.onClick);
    box.appendChild(b);
  }
  $('modal').classList.remove('hidden');
}
function closeModal() { $('modal').classList.add('hidden'); }

// ---------------- menu ----------------

// Volledig scherm via de pagina zelf: dan verdwijnt ook de titelbalk van een geïnstalleerde app.
function setupFullscreen() {
  const b = $('btn-full');
  // op de telefoon opent de geïnstalleerde app al schermvullend
  const already = matchMedia('(display-mode: fullscreen) and (pointer: coarse)').matches;
  if (!document.fullscreenEnabled || already) return;
  b.hidden = false;
  const sync = () => {
    const on = !!document.fullscreenElement, label = on ? 'Volledig scherm sluiten' : 'Volledig scherm';
    b.classList.toggle('on', on);
    b.setAttribute('aria-label', label);
    b.title = label;
  };
  b.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch (e) {
      console.warn('Volledig scherm mislukt', e);
      toast('Volledig scherm lukt niet in deze browser');
    }
  });
  document.addEventListener('fullscreenchange', sync);
  sync();
}

function openSheet() {
  updateControls();
  fillSettings();
  renderProgress();
  renderRides();
  renderWorkoutInfo();
  $('sheet').classList.remove('hidden');
}
function closeSheet() { $('sheet').classList.add('hidden'); }

function fillSettings() {
  $('set-rider').value = settings.riderKg;
  $('set-bike').value = settings.bikeKg;
  $('set-ftp').value = settings.ftp;
  $('set-diff').value = settings.difficulty;
  $('set-poi').checked = !!settings.poi;
  $('set-fitmap').checked = !!settings.fitMap;
  $('set-wind').value = String(settings.wind);
  $('set-cda').value = settings.cda.toFixed(2);
  $('set-crr').value = String(settings.crr);
  $('set-key').value = settings.intervalsKey;
  $('set-athlete').value = settings.intervalsAthlete;
  $('set-gkey').value = settings.googleKey || '';
  $('set-labels3d').checked = settings.labels3d !== false;
  $('set-mapid').value = settings.mapId3d || '';
}

function saveSettings() {
  const num = (id, min, max, fallback) => {
    const v = parseFloat(String($(id).value).replace(',', '.'));
    return isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  settings = {
    ...settings,
    riderKg: num('set-rider', 30, 200, settings.riderKg),
    bikeKg: num('set-bike', 3, 30, settings.bikeKg),
    ftp: Math.round(num('set-ftp', 50, 600, settings.ftp)),
    difficulty: Math.round(num('set-diff', 0, 150, settings.difficulty)),
    wind: parseInt($('set-wind').value, 10) || 0,
    cda: parseFloat($('set-cda').value),
    crr: parseFloat($('set-crr').value),
    intervalsKey: $('set-key').value.trim(),
    intervalsAthlete: $('set-athlete').value.trim() || '0',
    googleKey: $('set-gkey').value.trim(),
    mapId3d: $('set-mapid').value.trim(),
  };
  store.setSettings(settings);
  if (earth) earth.setMapId(settings.mapId3d);
  applyTrainerSim();
  S.sentGrade = null;
  toast('Instellingen opgeslagen');
}

function applyTrainerSim() {
  trainer.sim.riderKg = settings.riderKg + settings.bikeKg;
  trainer.sim.crr = settings.crr;
}

function renderProgress() {
  const pct = (S.dist / route.total) * 100;
  $('prog-text').textContent =
    `Je staat op km ${nf1.format(S.dist / 1000)} van ${nf1.format(route.total / 1000)} (${nf1.format(pct)}%). Nog ${nf1.format((route.total - S.dist) / 1000)} km naar het Drielandenpunt.`;
  $('prog-km').value = (S.dist / 1000).toFixed(1);
}

function renderRides() {
  const ul = $('ride-list');
  const rides = store.getRides();
  if (!rides.length) { ul.innerHTML = '<li class="muted">Nog geen ritten opgeslagen.</li>'; return; }
  ul.innerHTML = '';
  for (const r of rides) {
    const li = document.createElement('li');
    li.innerHTML = `<div><b>${fmtDate(r.date)} · ${nf1.format(r.distance / 1000)} km</b>
      <small>km ${nf1.format(r.startDist / 1000)} → ${nf1.format(r.endDist / 1000)} · ${fmtTime(r.time)} · ${nf0.format(r.avgP)} W${r.workout ? ' · ' + esc(r.workout) : ''}</small></div>`;
    const wrap = document.createElement('div');
    wrap.className = 'row';
    const view = document.createElement('button');
    view.className = 'btn';
    view.textContent = 'Bekijk';
    view.addEventListener('click', () => showSummary(r, r.endDist >= route.total - 1, true));
    wrap.appendChild(view);
    if (r.samples) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = 'FIT';
      b.addEventListener('click', () => downloadFit(r));
      wrap.appendChild(b);
    }
    const del = document.createElement('button');
    del.className = 'btn';
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Rit verwijderen');
    del.addEventListener('click', () => {
      if (confirm('Deze rit uit de lijst verwijderen? Je voortgang op de route verandert niet.')) {
        store.deleteRide(r.id);
        renderRides();
      }
    });
    wrap.appendChild(del);
    li.appendChild(wrap);
    ul.appendChild(li);
  }
}

function renderWorkoutInfo() {
  const w = S.workout;
  $('wo-current').textContent = w
    ? `Geladen: ${w.name} (${fmtTime(w.duration)}). De trainer volgt de wattages in ERG-modus, en je fietst intussen verder over de route.`
    : 'Geen workout geladen, je fietst vrij over de route.';
  $('wo-clear').hidden = !w;
}

function loadWorkout(w) {
  S.workout = w;
  S.wT = 0;
  S.workoutDone = false;
  S.intensity = 1;
  S.sentErg = null;
  renderWorkoutInfo();
  closeSheet();
  toast(`Workout geladen: ${w.name} (${fmtTime(w.duration)})`);
}

function setDeviceStatus(dev, textId, btnId) {
  const s = dev.status;
  $(textId).textContent = dev.connected ? `${s} · ${dev.name}` : s;
  $(btnId).textContent = dev.connected || dev.wanted ? 'Ontkoppelen' : 'Verbinden';
}

// wat je kunt proberen als het apparaat niet in de lijst staat of niet wil verbinden
const CONNECT_TIP = {
  trainer: 'Trap even rond zodat hij wakker wordt, en sluit de Wahoo-app en je ELEMNT: de trainer kan daar nog aan vastzitten.',
  hr: 'Doe hem om en maak de elektroden vochtig, want anders staat hij uit. Sluit ook andere apps die de band gebruiken.',
};

function showConnectHelp(text) {
  $('bt-help').textContent = text;
  $('bt-help').classList.toggle('hidden', !text);
}

async function connectDevice(dev) {
  showConnectHelp('');
  if (dev.connected || dev.wanted) { dev.disconnect(); return; }
  try {
    await dev.connect();
  } catch (e) {
    console.warn('Verbinden mislukt', e);
    dev.wanted = false;
    dev.setStatus('Niet verbonden');
    // altijd zeggen wat er is: ook bij NotFoundError hoeft het niet te zijn dat je zelf annuleerde
    showConnectHelp(await (dev === hrm ? connectProblem(e, 'je hartslagband', CONNECT_TIP.hr) : connectProblem(e, 'je trainer', CONNECT_TIP.trainer)));
    if (!e || e.name !== 'NotFoundError') toast('Verbinden mislukt');
  }
}

function setupUI() {
  document.querySelectorAll('#view-seg button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  $('zoom-in').addEventListener('click', () => { activeMap().zoomBy(1); S.mapDirty = true; });
  $('zoom-out').addEventListener('click', () => { activeMap().zoomBy(-1); S.mapDirty = true; });
  $('btn-follow').addEventListener('click', () => { activeMap().setFollow(true); S.mapDirty = true; });
  $('btn-3d').addEventListener('click', () => set3d(!(settings.view3d && earth)));

  // oude kaarten: jaar kiezen
  const slider = $('year-slider');
  slider.max = OLD_YEARS.length - 1;
  slider.value = Math.max(0, OLD_YEARS.indexOf(settings.oldYear));
  $('year-label').textContent = yearLabel(OLD_YEARS[slider.value]);
  let yearTimer = null;
  const setYearIdx = i => {
    i = Math.max(0, Math.min(OLD_YEARS.length - 1, i));
    slider.value = i;
    const y = OLD_YEARS[i];
    $('year-label').textContent = yearLabel(y);
    clearTimeout(yearTimer);
    yearTimer = setTimeout(() => {
      settings.oldYear = y;
      store.setSettings(settings);
      old && old.setYear(y);
    }, 250);
  };
  slider.addEventListener('input', () => setYearIdx(+slider.value));
  $('year-prev').addEventListener('click', () => setYearIdx(+slider.value - 1));
  $('year-next').addEventListener('click', () => setYearIdx(+slider.value + 1));

  $('btn-start').addEventListener('click', startRide);
  $('btn-resume').addEventListener('click', togglePause);
  $('btn-start2').addEventListener('click', () => { closeSheet(); startRide(); });
  $('btn-pause').addEventListener('click', () => { togglePause(); closeSheet(); });
  $('btn-stop').addEventListener('click', () => { closeSheet(); stopRide(); });
  $('btn-menu').addEventListener('click', openSheet);
  setupFullscreen();
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });

  // bluetooth
  if (!bluetoothAvailable() || noChooser()) {
    if (!window.isSecureContext) $('bt-warning').textContent = 'Bluetooth werkt alleen via een beveiligd adres (https). Open de app via je GitHub Pages-link.';
    else if (noChooser()) $('bt-warning').textContent = 'In dit venster kun je geen Bluetooth-apparaat kiezen. Open de app in Chrome op je Pixel of Mac om je trainer en hartslagband te verbinden.';
    else if (isBrave()) $('bt-warning').textContent = BRAVE_TEXT;
    $('bt-warning').classList.remove('hidden');
    $('btn-trainer').disabled = true;
    $('btn-hr').disabled = true;
  }
  applyTrainerSim();
  const upTrainer = () => setDeviceStatus(trainer, 'st-trainer', 'btn-trainer');
  const upHr = () => setDeviceStatus(hrm, 'st-hr', 'btn-hr');
  trainer.addEventListener('status', () => {
    upTrainer();
    S.sentErg = S.sentGrade = null;
    if (trainer.status === 'Verbonden') toast('Trainer verbonden');
  });
  hrm.addEventListener('status', () => { upHr(); if (hrm.status === 'Verbonden') toast('Hartslagband verbonden'); });
  trainer.addEventListener('data', e => {
    const d = e.detail, now = performance.now();
    if (d.power != null) { S.tr.power = d.power; S.tr.powerTs = now; }
    if (d.cadence != null) { S.tr.cad = d.cadence; S.tr.cadTs = now; }
  });
  hrm.addEventListener('data', e => { S.hrVal = e.detail.hr; S.hrTs = performance.now(); });
  $('btn-trainer').addEventListener('click', () => connectDevice(trainer));
  $('btn-hr').addEventListener('click', () => connectDevice(hrm));
  upTrainer();
  upHr();

  // simulatie
  $('demo-toggle').addEventListener('change', e => { S.demo = e.target.checked; updateControls(); });
  // bezienswaardigheden aan/uit: meteen, zonder op opslaan te hoeven drukken
  $('set-poi').addEventListener('change', e => {
    settings.poi = e.target.checked;
    store.setSettings(settings);
    if (settings.poi) enablePois();
    modern.showPois(settings.poi);
    old && old.showPois(settings.poi);
    if (!settings.poi) hidePoi();
  });
  // namen in 3D aan/uit: ook meteen
  $('set-fitmap').addEventListener('change', e => {
    settings.fitMap = e.target.checked;
    store.setSettings(settings);
  });
  $('set-labels3d').addEventListener('change', e => {
    settings.labels3d = e.target.checked;
    store.setSettings(settings);
    if (earth) earth.setLabels(settings.labels3d);
  });
  $('poi-close').addEventListener('click', () => hidePoi());
  $('demo-power').addEventListener('input', e => {
    S.demoPower = +e.target.value;
    $('demo-val').textContent = `${S.demoPower} W`;
  });

  // workouts
  $('wo-file').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      loadWorkout(parseWorkoutFile(await f.text(), f.name));
    } catch (err) {
      toast('Workout laden mislukt: ' + err.message);
    }
  });
  $('wo-clear').addEventListener('click', () => {
    S.workout = null;
    S.sentErg = S.sentGrade = null;
    renderWorkoutInfo();
    toast('Workout verwijderd, je fietst vrij verder');
  });
  $('wo-intervals').addEventListener('click', async () => {
    const ul = $('wo-list');
    if (!settings.intervalsKey) {
      toast('Vul eerst je Intervals.icu API-sleutel in bij Instellingen');
      $('set-key').focus();
      return;
    }
    ul.innerHTML = '<li class="muted">Ophalen…</li>';
    try {
      const list = await intervalsPlanned(settings.intervalsKey, settings.intervalsAthlete);
      if (!list.length) { ul.innerHTML = '<li class="muted">Geen geplande fietsworkouts gevonden (2 dagen terug t/m 7 dagen vooruit).</li>'; return; }
      ul.innerHTML = '';
      for (const it of list) {
        const li = document.createElement('li');
        li.innerHTML = `<div><b>${esc(it.name)}</b><small>${esc(it.date)}${it.duration ? ' · ' + fmtTime(it.duration) : ''}</small></div>`;
        const b = document.createElement('button');
        b.className = 'btn primary';
        b.textContent = 'Selecteer';
        b.addEventListener('click', async () => {
          b.disabled = true;
          try { loadWorkout(await intervalsWorkout(settings.intervalsKey, settings.intervalsAthlete, it.id)); }
          catch (err) { toast(err.message); }
          b.disabled = false;
        });
        li.appendChild(b);
        ul.appendChild(li);
      }
    } catch (err) {
      ul.innerHTML = `<li class="muted">${esc(err.message)}</li>`;
    }
  });
  $('wo-minus').addEventListener('click', () => { S.intensity = Math.max(0.5, Math.round((S.intensity - 0.05) * 100) / 100); });
  $('wo-plus').addEventListener('click', () => { S.intensity = Math.min(1.5, Math.round((S.intensity + 0.05) * 100) / 100); });

  // voortgang
  $('prog-set').addEventListener('click', () => {
    if (S.riding) { toast('Stop eerst je rit'); return; }
    const km = parseFloat(String($('prog-km').value).replace(',', '.'));
    if (!isFinite(km)) return;
    S.dist = route.clamp(km * 1000);
    store.setProgress(S.dist);
    resetMilestones();
    S.heading = route.heading(S.dist);
    S.mapDirty = true;
    renderProgress();
    updateControls();
    toast(`Positie gezet op km ${nf1.format(S.dist / 1000)}`);
  });

  $('set-save').addEventListener('click', saveSettings);
  updateControls();
}
