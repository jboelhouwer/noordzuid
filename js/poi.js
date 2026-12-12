// Bezienswaardigheden en weetjes langs de route.
// data/poi.json (gemaakt met tools/build_poi.py) zegt wát er waar langs de route ligt:
// provincies en woonplaatsen die je binnenrijdt, en bezienswaardigheden vlak naast de weg.
// De tekst en foto haalt de app pas onderweg op bij Wikipedia; daarvoor gaat alleen de artikelnaam mee.

const SUMMARY = 'https://nl.wikipedia.org/api/rest_v1/page/summary/';
const LEAD = 250; // een bezienswaardigheid laten we zien zo'n 250 m voordat je erlangs komt

export const wikiUrl = title => `https://nl.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

// "Concordia (Ede)" -> "Concordia"
export const shortName = title => title.replace(/\s*\([^)]*\)\s*$/, '');

export class Pois {
  constructor() {
    this.items = [];
    this.loaded = false;
    this.next = 0;          // index van het eerstvolgende punt dat nog moet komen
    this.cache = new Map(); // titel -> Promise van {text, thumb, url}
  }

  async load() {
    if (this.loaded) return;
    const data = await fetch('data/poi.json').then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    this.items = data.items.map(it => ({ ...it, at: it.kind === 'sight' ? it.d - LEAD : it.d }));
    this.items.sort((a, b) => a.at - b.at);
    this.loaded = true;
  }

  get sights() {
    return this.items.filter(it => it.kind === 'sight');
  }

  // na een sprong (rit starten, positie zetten): alles achter je telt als gezien
  seek(dist) {
    let i = 0;
    while (i < this.items.length && this.items[i].at <= dist) i++;
    this.next = i;
  }

  // de punten die je sinds de vorige keer bent gepasseerd (niet als het al ver achter je ligt)
  due(dist) {
    const out = [];
    while (this.next < this.items.length && this.items[this.next].at <= dist) {
      const it = this.items[this.next++];
      if (dist - it.at < 600) out.push(it);
    }
    return out;
  }

  // de woonplaats (en provincie) waar je nu bent
  placeAt(dist) {
    let place = null;
    for (const it of this.items) {
      if (it.d > dist) break;
      if (it.kind === 'place') place = it;
    }
    return place;
  }

  // alvast ophalen wat binnen 2 km komt, zodat het kaartje meteen compleet is
  prefetch(dist) {
    for (let i = this.next; i < this.items.length && this.items[i].at < dist + 2000; i++) this.summary(this.items[i]);
  }

  summary(it) {
    if (!it.title) return Promise.resolve(null);
    if (!this.cache.has(it.title)) {
      const p = fetch(SUMMARY + encodeURIComponent(it.title.replace(/ /g, '_')))
        .then(r => (r.ok ? r.json() : null))
        .then(j => j && j.extract ? {
          text: j.extract,
          thumb: j.thumbnail ? j.thumbnail.source : null,
          url: (j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page) || wikiUrl(it.title),
        } : null)
        .catch(() => { this.cache.delete(it.title); return null; }); // offline: later nog eens proberen
      this.cache.set(it.title, p);
    }
    return this.cache.get(it.title);
  }
}
