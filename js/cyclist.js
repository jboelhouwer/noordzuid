// Fietser als positiemarker: een rond speelgoedpoppetje met een grote paarse helm (gekozen ontwerp 4).
// Twee aanzichten:
// - 'rear': rechtop en van achteren gezien, voor de navigatie (de camera kijkt daar altijd in je rijrichting);
// - 'top':  van bovenaf, voor de oude kaart (noord boven), en draait mee met je rijrichting.
// De benen trappen op het ritme van je cadans en staan stil als jij stilstaat.

let count = 0;

const defs = p => `
<defs>
  <linearGradient id="${p}black" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a4a4a"/><stop offset="0.5" stop-color="#1c1c1c"/><stop offset="1" stop-color="#050505"/></linearGradient>
  <radialGradient id="${p}violet" cx="0.35" cy="0.3" r="0.75"><stop offset="0" stop-color="#b3a6ff"/><stop offset="0.38" stop-color="#6e54ff"/><stop offset="1" stop-color="#3418b8"/></radialGradient>
  <radialGradient id="${p}white" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c9c9d2"/></radialGradient>
  <linearGradient id="${p}tyre" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3a3a3a"/><stop offset="0.5" stop-color="#151515"/><stop offset="1" stop-color="#000000"/></linearGradient>
  <radialGradient id="${p}shadow"><stop offset="0" stop-color="#000000" stop-opacity="0.32"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></radialGradient>
</defs>`;

// van achteren: wiel onderaan, benen links en rechts ervan, lijf en helm erboven, handen aan het stuur
const REAR = p => `
<svg viewBox="20 30 82 128" aria-hidden="true">${defs(p)}
  <ellipse cx="68" cy="148" rx="32" ry="9" fill="url(#${p}shadow)"/>
  <g class="leg-l"><path d="M50 96 L46 124" stroke="#262626" stroke-width="12" stroke-linecap="round"/><ellipse cx="46" cy="130" rx="7" ry="5" fill="url(#${p}white)"/></g>
  <g class="leg-r"><path d="M70 96 L74 124" stroke="#262626" stroke-width="12" stroke-linecap="round"/><ellipse cx="74" cy="130" rx="7" ry="5" fill="url(#${p}white)"/></g>
  <rect x="52" y="108" width="16" height="42" rx="8" fill="url(#${p}tyre)"/>
  <g class="body">
    <line x1="26" y1="70" x2="94" y2="70" stroke="#121212" stroke-width="4" stroke-linecap="round"/>
    <path d="M44 80 L35 71" stroke="#1c1c1c" stroke-width="10" stroke-linecap="round"/>
    <path d="M76 80 L85 71" stroke="#1c1c1c" stroke-width="10" stroke-linecap="round"/>
    <circle cx="34" cy="70" r="5.5" fill="url(#${p}white)"/>
    <circle cx="86" cy="70" r="5.5" fill="url(#${p}white)"/>
    <ellipse cx="60" cy="86" rx="21" ry="19" fill="url(#${p}black)"/>
    <circle cx="60" cy="52" r="18" fill="url(#${p}violet)"/>
    <path d="M46 56 Q60 64 74 56" stroke="#ffffff" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.9"/>
    <ellipse cx="53" cy="43" rx="5.5" ry="3.5" fill="#ffffff" opacity="0.7"/>
  </g>
</svg>`;

// van bovenaf: rijrichting is omhoog
const TOP = p => `
<svg viewBox="0 0 60 80" aria-hidden="true">${defs(p)}
  <ellipse cx="33" cy="44" rx="22" ry="32" fill="url(#${p}shadow)"/>
  <rect x="27" y="3" width="6" height="20" rx="3" fill="#121212"/>
  <rect x="27" y="57" width="6" height="20" rx="3" fill="#121212"/>
  <line x1="13" y1="20" x2="47" y2="20" stroke="#121212" stroke-width="3.5" stroke-linecap="round"/>
  <g class="leg-l"><ellipse cx="22" cy="50" rx="4.5" ry="6" fill="#262626"/><ellipse cx="22" cy="57" rx="3.5" ry="3" fill="url(#${p}white)"/></g>
  <g class="leg-r"><ellipse cx="38" cy="50" rx="4.5" ry="6" fill="#262626"/><ellipse cx="38" cy="57" rx="3.5" ry="3" fill="url(#${p}white)"/></g>
  <path d="M23 38 L16 22" stroke="#1c1c1c" stroke-width="6" stroke-linecap="round"/>
  <path d="M37 38 L44 22" stroke="#1c1c1c" stroke-width="6" stroke-linecap="round"/>
  <circle cx="15.5" cy="20.5" r="3.6" fill="url(#${p}white)"/>
  <circle cx="44.5" cy="20.5" r="3.6" fill="url(#${p}white)"/>
  <ellipse cx="30" cy="45" rx="11" ry="13" fill="url(#${p}black)"/>
  <circle cx="30" cy="34" r="11" fill="url(#${p}violet)"/>
  <path d="M21 37 Q30 42 39 37" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" opacity="0.9"/>
  <ellipse cx="26.5" cy="29.5" rx="3.5" ry="2.2" fill="#ffffff" opacity="0.7"/>
</svg>`;

export class Cyclist {
  constructor(view = 'rear') {
    this.view = view === 'top' ? 'top' : 'rear';
    const prefix = `nzc${++count}-`; // eigen id's per fietser, anders lenen de twee kaarten elkaars kleuren
    this.el = document.createElement('div');
    this.el.className = `cyclist ${this.view}`;
    this.el.innerHTML = (this.view === 'top' ? TOP : REAR)(prefix);
    this.svg = this.el.querySelector('svg');
    this.legL = this.el.querySelector('.leg-l');
    this.legR = this.el.querySelector('.leg-r');
    this.body = this.el.querySelector('.body');
    this.last = null;
    this.draw(0.6);
  }

  // crank in radialen (trapbeweging): de benen gaan om en om op en neer, het lijf wiegt een beetje mee
  draw(crank) {
    const key = crank.toFixed(2);
    if (key === this.last) return;
    this.last = key;
    const s = Math.sin(crank);
    const k = (this.view === 'top' ? 3 : 4) * s;
    this.legL.setAttribute('transform', `translate(0 ${(-k).toFixed(2)})`);
    this.legR.setAttribute('transform', `translate(0 ${k.toFixed(2)})`);
    if (this.body) this.body.setAttribute('transform', `translate(${(0.8 * s).toFixed(2)} 0)`);
  }

  // alleen voor de oude kaart: de fietser van bovenaf draait mee met je rijrichting
  setRotation(deg) {
    this.svg.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  }
}
