// Live wind van Open-Meteo (gratis, zonder sleutel) op de plek waar je op de route bent.
// We sturen alleen de plek op de route mee, nooit je echte locatie.

const URL = 'https://api.open-meteo.com/v1/forecast';
const REFETCH_MS = 20 * 60 * 1000;  // elke 20 minuten opnieuw
const REFETCH_M = 5000;             // of na 5 km route
const STALE_MS = 90 * 60 * 1000;    // ouder dan anderhalf uur: niet meer gebruiken
// De voorspelling geldt op 10 m hoogte; op fietshoogte waait het ongeveer een derde minder hard.
export const HEIGHT_FACTOR = 0.65;
const MAX_HEAD = 8; // m/s: harder dan dit tellen we niet mee, anders wordt het binnen onrijdbaar

export class Wind {
  constructor() {
    this.speed = 0;      // m/s op 10 m hoogte
    this.from = 0;       // graden, waar de wind vandaan komt (0 = noord)
    this.gusts = 0;
    this.at = 0;         // tijdstip van ophalen
    this.atDist = -1e9;  // plek op de route bij het ophalen
    this.busy = false;
  }

  get ok() {
    return this.at > 0 && Date.now() - this.at < STALE_MS;
  }

  // haal nieuwe wind op als het nodig is (aanroepen zo vaak je wilt)
  maybeFetch(route, dist) {
    if (this.busy || !navigator.onLine) return;
    const old = Date.now() - this.at > REFETCH_MS;
    const moved = Math.abs(dist - this.atDist) > REFETCH_M;
    if (!old && !moved) return;
    if (this.failedAt && Date.now() - this.failedAt < 60000) return; // na een fout een minuut wachten
    this.fetch(route.at(dist), dist);
  }

  async fetch(p, dist) {
    this.busy = true;
    try {
      const q = new URLSearchParams({
        latitude: p.lat.toFixed(2),
        longitude: p.lon.toFixed(2),
        current: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
        wind_speed_unit: 'ms',
      });
      const r = await fetch(`${URL}?${q}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const c = (await r.json()).current;
      if (!c || !isFinite(c.wind_speed_10m)) throw new Error('geen winddata');
      this.speed = c.wind_speed_10m;
      this.from = c.wind_direction_10m || 0;
      this.gusts = c.wind_gusts_10m || 0;
      this.at = Date.now();
      this.atDist = dist;
      this.failedAt = 0;
    } catch (e) {
      console.warn('Wind ophalen mislukt', e);
      this.failedAt = Date.now();
    } finally {
      this.busy = false;
    }
  }

  // deel van de wind recht tegen je in (m/s, op fietshoogte); negatief = wind mee.
  // strength: 0..1 uit de instellingen
  headwind(heading, strength) {
    if (!this.ok || !(strength > 0)) return 0;
    const w = this.speed * HEIGHT_FACTOR * strength * Math.cos(((this.from - heading) * Math.PI) / 180);
    return Math.max(-MAX_HEAD, Math.min(MAX_HEAD, w));
  }

  // tegen, mee of van opzij, voor het label
  kind(heading) {
    const c = Math.cos(((this.from - heading) * Math.PI) / 180);
    return c > 0.38 ? 'Tegenwind' : c < -0.38 ? 'Wind mee' : 'Zijwind';
  }
}

// Extra helling (in %) die op de trainer net zo zwaar voelt als de wind:
// de extra luchtweerstand gedeeld door het gewicht. Zo werkt het op elke trainer en elk protocol.
export function windGrade(v, head, p) {
  if (!head) return 0;
  const m = p.riderKg + p.bikeKg;
  const va = v + head;
  const extra = 0.5 * p.rho * p.cda * (va * Math.abs(va) - v * v);
  const g = (extra / (m * 9.81)) * 100;
  return Math.max(-5, Math.min(5, g));
}
