// Rare plekken, leuke feitjes en bezienswaardigheden langs de route.
// data/poi.json (gemaakt met tools/build_poi.py) zegt wát er waar langs de route ligt, en bij een feitje
// in welke zin van het Wikipedia-artikel het staat. De tekst en foto haalt de app pas onderweg op bij
// Wikipedia; daarvoor gaat alleen de artikelnaam mee.

const LEAD = 250; // een kaartje komt zo'n 250 m voordat je erlangs komt

// "Concordia (Ede)" -> "Concordia"
export const shortName = title => title.replace(/\s*\([^)]*\)\s*$/, '');

// zelfde zinsplitsing als in tools/build_poi.py, zodat de zin van het feitje terug te vinden is
export function sentences(text) {
  return (text || '')
    .replace(/^\s*=+.*=+\s*$/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9"'(‘“])/)
    .map(s => s.trim())
    .filter(Boolean);
}

// zinnen die naar de zin ervoor verwijzen ("Deze toren ...", "Het is het enige ..."); zelfde regel als REF_RE in tools/build_poi.py
const REF = /^(?:deze|dit|die|dat|zij|hij|ze|het is|het was|tevens|bovendien|ook|echter|daarnaast|beide|het kleinste|het grootste|het oudste|het andere|de andere|(?:opmerkelijk|bijzonder|merkwaardig|vreemd) (?:is|was) dat (?:het|hij|zij|ze|deze|dit|die))\b/i;

// echt maar een paar zinnen: het feitje (met de zin ervoor als die nodig is, of de zin erna als het kort is),
// of anders de eerste een of twee zinnen
function pickText(ss, it) {
  let i = -1;
  if (it.hint) {
    const h = it.hint.toLowerCase();
    i = it.si != null && ss[it.si] && ss[it.si].toLowerCase().includes(h) ? it.si : ss.findIndex(s => s.toLowerCase().includes(h));
  }
  if (i < 0) i = 0;
  let t = ss[i] || '';
  if (REF.test(t) && i > 0 && ss[i - 1].length + t.length <= 230 && !REF.test(ss[i - 1])) t = ss[i - 1] + ' ' + t;
  else if (t.length < 110 && ss[i + 1] && t.length + ss[i + 1].length <= 220) t += ' ' + ss[i + 1];
  if (t.length > 240) t = t.slice(0, t.lastIndexOf(' ', 230)) + '…';
  return t;
}

const commonsThumb = file => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=480`;

export class Pois {
  constructor() {
    this.items = [];
    this.loaded = false;
    this.next = 0;          // index van het eerstvolgende punt dat nog moet komen
    this.cache = new Map(); // item -> Promise van {text, thumb}
  }

  async load() {
    if (this.loaded) return;
    const data = await fetch('data/poi.json').then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    this.items = data.items.map(it => ({ ...it, at: it.lat != null ? it.d - LEAD : it.d }));
    this.items.sort((a, b) => a.at - b.at);
    this.loaded = true;
  }

  // alles met een plek op de kaart (een feitje over een dorp heeft er geen)
  get markers() {
    return this.items.filter(it => it.lat != null);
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

  // alvast ophalen wat binnen 2 km komt, zodat het kaartje meteen compleet is
  prefetch(dist) {
    for (let i = this.next; i < this.items.length && this.items[i].at < dist + 2000; i++) this.summary(this.items[i]);
  }

  summary(it) {
    if (it.text) return Promise.resolve({ text: it.text, thumb: null });
    if (!it.title) return Promise.resolve(null);
    if (!this.cache.has(it)) {
      const lang = it.lang || 'nl';
      const q = new URLSearchParams({
        action: 'query', format: 'json', formatversion: '2', origin: '*', redirects: '1',
        prop: 'extracts|pageimages', explaintext: '1', piprop: 'thumbnail', pithumbsize: '480', titles: it.title,
      });
      if (!it.full) q.set('exintro', '1'); // staat het feitje verder in het artikel, dan het hele artikel
      const p = fetch(`https://${lang}.wikipedia.org/w/api.php?${q}`)
        .then(r => (r.ok ? r.json() : null))
        .then(j => {
          const page = j && j.query && j.query.pages && j.query.pages[0];
          if (!page || !page.extract) return null;
          const thumb = (page.thumbnail && page.thumbnail.source) || (it.img ? commonsThumb(it.img) : null);
          return { text: pickText(sentences(page.extract), it), thumb };
        })
        .catch(() => { this.cache.delete(it); return null; }); // offline: later nog eens proberen
      this.cache.set(it, p);
    }
    return this.cache.get(it);
  }
}
