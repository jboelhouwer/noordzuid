// Opslag op dit apparaat (localStorage): instellingen, voortgang en ritten.

const KEY = 'noordzuid.v1';

export const DEFAULT_SETTINGS = {
  riderKg: 71,
  bikeKg: 9,
  ftp: 221,
  difficulty: 100, // % van de echte helling op de trainer
  wind: 100,       // % van de live wind (0 = uit)
  poi: true,       // bezienswaardigheden en weetjes onderweg
  fitMap: false,   // je plek op de route in het FIT-bestand, zodat Strava er een kaart van tekent
  cda: 0.36,
  crr: 0.005,
  intervalsKey: '',
  intervalsAthlete: '0',
  googleKey: '',   // eigen Google Maps-sleutel voor de 3D-weergave; blijft op dit apparaat
  view3d: false,   // Nu-kaart in 3D (Google) of gewoon
  labels3d: true,  // namen van straten, plaatsen en winkels (van Google) in de 3D-weergave
  mapId3d: '',     // eigen kaartstijl uit Google Cloud voor de 3D-weergave (Map ID); bepaalt welke namen je ziet
  view: 'nav',
  oldYear: '1900',
};

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

let db = load();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch (e) {
    // opslag vol: oudste ritgegevens weggooien en nog eens proberen
    const withSamples = (db.rides || []).filter(r => r.samples);
    if (withSamples.length) {
      delete withSamples[withSamples.length - 1].samples;
      return save();
    }
    console.error('Opslaan mislukt', e);
    return false;
  }
}

export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(db.settings || {}) };
}

export function setSettings(s) {
  db.settings = s;
  save();
}

export function getProgress() {
  return db.progress || { dist: 0 };
}

export function setProgress(dist) {
  db.progress = { dist, updated: Date.now() };
  save();
}

export function getCurrentRide() {
  return db.current || null;
}

export function setCurrentRide(ride) {
  db.current = ride;
  save();
}

export function getRides() {
  return db.rides || [];
}

// nieuwste eerst; alleen van de laatste 3 ritten bewaren we alle seconde-gegevens
export function addRide(ride) {
  db.rides = [ride, ...(db.rides || [])];
  db.rides.forEach((r, i) => { if (i >= 3) delete r.samples; });
  db.current = null;
  save();
}

export function deleteRide(id) {
  db.rides = (db.rides || []).filter(r => r.id !== id);
  save();
}
