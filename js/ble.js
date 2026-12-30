// Bluetooth: Wahoo Kickr Core (FTMS, met Wahoo-protocol als terugval) en hartslagband (Polar H10).

const FTMS = 0x1826;
const FTMS_BIKE_DATA = 0x2ad2;
const FTMS_CONTROL = 0x2ad9;
const CPS = 0x1818;
const CPS_MEASUREMENT = 0x2a63;
const WAHOO_CONTROL = 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b';
const HRS = 0x180d;
const HR_MEASUREMENT = 0x2a37;

export const bluetoothAvailable = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);

// Het browservenster in de Claude-app (en andere Electron-apps) heeft wel Bluetooth, maar geen venster om
// een apparaat te kiezen: de aanvraag wordt daar na een paar seconden stil geannuleerd.
export const noChooser = () => /\b(Electron|Claude)\//.test(navigator.userAgent);

// Brave heeft Web Bluetooth standaard uitgezet, achter een schakelaar
export const isBrave = () => !!navigator.brave;
export const BRAVE_TEXT = 'Brave heeft Bluetooth voor websites standaard uitgezet. Typ brave://flags in de adresbalk, zoek "Web Bluetooth API", zet die op Enabled en start Brave opnieuw. Of open de app in Chrome.';

// Waarom verbinden niet lukte, in gewone taal. Chrome geeft NotFoundError niet alleen als je zelf annuleert,
// maar ook als Bluetooth uit staat of als Chrome niet naar apparaten mag zoeken; de tekst van de fout maakt het verschil.
// what: 'je trainer' of 'je hartslagband'; tip: wat je dan kunt proberen
export async function connectProblem(e, what, tip) {
  const msg = String((e && e.message) || e || '');
  if (/permission to scan/i.test(msg)) {
    return 'Chrome mag niet naar apparaten in de buurt zoeken. Geef Chrome die toestemming in de instellingen van je telefoon of Mac en probeer het opnieuw.';
  }
  if (/disabled/i.test(msg)) return isBrave() ? BRAVE_TEXT : 'Bluetooth voor websites staat uit in deze browser. Zet het aan bij de site-instellingen van Chrome.';
  const on = navigator.bluetooth.getAvailability ? await navigator.bluetooth.getAvailability().catch(() => true) : true;
  if (!on || /adapter not available/i.test(msg)) {
    return 'Bluetooth staat uit. Zet het aan en probeer het opnieuw. Staat het al aan? Geef Chrome dan toestemming voor Bluetooth in de instellingen van je telefoon of Mac.';
  }
  if (e && e.name === 'NotFoundError') return `Geen apparaat gekozen. Staat ${what} niet in de lijst? ${tip}`;
  return `Verbinden met ${what} mislukt (${msg.replace(/\.$/, '')}). ${tip}`;
}

// Web Bluetooth staat maar één GATT-actie tegelijk toe: alles in een rij.
class Queue {
  constructor() { this.p = Promise.resolve(); }
  run(fn) {
    const r = this.p.then(fn, fn);
    this.p = r.catch(() => {});
    return r;
  }
}

class BleDevice extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.connected = false;
    this.wanted = false;
    this.queue = new Queue();
    this.status = 'Niet verbonden';
    this.onGone = () => this.onDisconnect(); // steeds dezelfde functie, dus na opnieuw kiezen niet dubbel
  }

  get name() { return this.device ? this.device.name || 'Onbekend' : ''; }

  setStatus(s) {
    this.status = s;
    this.dispatchEvent(new CustomEvent('status', { detail: s }));
  }

  async connect() {
    this.setStatus('Kies je apparaat in het venstertje…');
    this.device = await navigator.bluetooth.requestDevice(this.requestOptions());
    this.device.addEventListener('gattserverdisconnected', this.onGone);
    this.wanted = true;
    await this.open();
  }

  async open() {
    this.setStatus('Verbinden…');
    const server = await this.device.gatt.connect();
    await this.setup(server);
    this.connected = true;
    this.setStatus('Verbonden');
  }

  disconnect() {
    this.wanted = false;
    this.connected = false;
    if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
    this.setStatus('Niet verbonden');
  }

  async onDisconnect() {
    this.connected = false;
    if (!this.wanted) return;
    this.setStatus('Verbinding kwijt, opnieuw verbinden…');
    for (let attempt = 0; attempt < 20 && this.wanted && !this.connected; attempt++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        await this.open();
        return;
      } catch (e) {
        console.warn('Herverbinden mislukt', e);
      }
    }
    if (!this.connected) this.setStatus('Niet verbonden');
  }

  emit(data) {
    this.dispatchEvent(new CustomEvent('data', { detail: data }));
  }
}

export class Trainer extends BleDevice {
  constructor() {
    super();
    this.protocol = null;
    this.control = null;
    this.lastCrank = null;
    this.target = null; // {type:'erg', watts} | {type:'sim', grade}
    this.wahooSimReady = false;
    this.sim = { riderKg: 80, crr: 0.004, cw: 0.51 };
  }

  requestOptions() {
    return {
      filters: [{ services: [FTMS] }, { services: [CPS] }],
      optionalServices: [FTMS, CPS],
    };
  }

  async setup(server) {
    this.protocol = null;
    this.wahooSimReady = false;
    try {
      const ftms = await server.getPrimaryService(FTMS);
      const data = await ftms.getCharacteristic(FTMS_BIKE_DATA);
      const control = await ftms.getCharacteristic(FTMS_CONTROL);
      await control.startNotifications();
      control.addEventListener('characteristicvaluechanged', e => this.onControlResponse(e.target.value));
      await data.startNotifications();
      data.addEventListener('characteristicvaluechanged', e => this.onBikeData(e.target.value));
      this.control = control;
      this.protocol = 'ftms';
      await this.write([0x00]); // vraag controle
      await this.write([0x07]); // start
    } catch (e) {
      console.warn('FTMS niet beschikbaar, probeer Wahoo-protocol', e);
      const cps = await server.getPrimaryService(CPS);
      const meas = await cps.getCharacteristic(CPS_MEASUREMENT);
      await meas.startNotifications();
      meas.addEventListener('characteristicvaluechanged', e2 => this.onCpsMeasurement(e2.target.value));
      const control = await cps.getCharacteristic(WAHOO_CONTROL);
      await control.startNotifications();
      this.control = control;
      this.protocol = 'wahoo';
      await this.write([0x20, 0xee, 0xfc]); // ontgrendelen
    }
    // laatste stand opnieuw instellen na herverbinden
    const t = this.target;
    this.target = null;
    if (t && t.type === 'erg') await this.setErg(t.watts);
    if (t && t.type === 'sim') await this.setGrade(t.grade);
  }

  write(bytes) {
    return this.queue.run(async () => {
      if (!this.control) return;
      const buf = new Uint8Array(bytes);
      if (this.control.writeValueWithResponse) await this.control.writeValueWithResponse(buf);
      else await this.control.writeValue(buf);
    });
  }

  onControlResponse(dv) {
    if (dv.byteLength >= 3 && dv.getUint8(0) === 0x80 && dv.getUint8(2) !== 0x01) {
      console.warn('Trainer weigerde opdracht', dv.getUint8(1), 'resultaat', dv.getUint8(2));
      if (dv.getUint8(2) === 0x05) this.write([0x00]); // controle kwijt: opnieuw vragen
    }
  }

  async setErg(watts) {
    watts = Math.max(0, Math.min(2000, Math.round(watts)));
    this.target = { type: 'erg', watts };
    if (!this.connected && !this.control) return;
    try {
      if (this.protocol === 'ftms') {
        await this.write([0x05, watts & 0xff, (watts >> 8) & 0xff]);
      } else if (this.protocol === 'wahoo') {
        this.wahooSimReady = false;
        await this.write([0x42, watts & 0xff, (watts >> 8) & 0xff]);
      }
    } catch (e) { console.warn('ERG instellen mislukt', e); }
  }

  async setGrade(grade) {
    grade = Math.max(-15, Math.min(20, grade));
    this.target = { type: 'sim', grade };
    if (!this.control) return;
    try {
      if (this.protocol === 'ftms') {
        const g = Math.round(grade * 100);
        const crr = Math.round(this.sim.crr * 10000);
        const cw = Math.round(this.sim.cw * 100);
        await this.write([0x11, 0x00, 0x00, g & 0xff, (g >> 8) & 0xff, crr & 0xff, cw & 0xff]);
      } else if (this.protocol === 'wahoo') {
        if (!this.wahooSimReady) {
          const w = Math.round(this.sim.riderKg * 100);
          const crr = Math.round(this.sim.crr * 10000);
          const cw = Math.round(this.sim.cw * 1000);
          await this.write([0x43, w & 0xff, w >> 8, crr & 0xff, crr >> 8, cw & 0xff, cw >> 8]);
          this.wahooSimReady = true;
        }
        const v = Math.max(0, Math.min(65535, Math.round((grade / 100 + 1) * 32768)));
        await this.write([0x46, v & 0xff, v >> 8]);
      }
    } catch (e) { console.warn('Helling instellen mislukt', e); }
  }

  onBikeData(dv) {
    const flags = dv.getUint16(0, true);
    let o = 2;
    const r = {};
    if (!(flags & 0x0001)) { r.speed = dv.getUint16(o, true) / 100; o += 2; }
    if (flags & 0x0002) o += 2;
    if (flags & 0x0004) { r.cadence = dv.getUint16(o, true) / 2; o += 2; }
    if (flags & 0x0008) o += 2;
    if (flags & 0x0010) o += 3;
    if (flags & 0x0020) o += 2;
    if (flags & 0x0040) { r.power = dv.getInt16(o, true); o += 2; }
    if (flags & 0x0080) o += 2;
    if (flags & 0x0100) o += 5;
    if (flags & 0x0200) { r.hr = dv.getUint8(o); o += 1; }
    if (Object.keys(r).length) this.emit(r);
  }

  onCpsMeasurement(dv) {
    const flags = dv.getUint16(0, true);
    const r = { power: dv.getInt16(2, true) };
    let o = 4;
    if (flags & 0x0001) o += 1;
    if (flags & 0x0004) o += 2;
    if (flags & 0x0010) o += 6;
    if (flags & 0x0020) {
      const revs = dv.getUint16(o, true);
      const time = dv.getUint16(o + 2, true);
      const now = performance.now();
      if (this.lastCrank) {
        const dRev = (revs - this.lastCrank.revs + 65536) % 65536;
        const dT = ((time - this.lastCrank.time + 65536) % 65536) / 1024;
        if (dT > 0) {
          r.cadence = Math.min(200, (dRev / dT) * 60);
          this.lastCrank = { revs, time, now };
        } else if (now - this.lastCrank.now > 2500) {
          r.cadence = 0;
        }
      } else {
        this.lastCrank = { revs, time, now };
      }
    }
    this.emit(r);
  }
}

export class HeartRateMonitor extends BleDevice {
  requestOptions() {
    return { filters: [{ services: [HRS] }] };
  }

  async setup(server) {
    const svc = await server.getPrimaryService(HRS);
    const ch = await svc.getCharacteristic(HR_MEASUREMENT);
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', e => {
      const dv = e.target.value;
      const flags = dv.getUint8(0);
      const hr = flags & 0x01 ? dv.getUint16(1, true) : dv.getUint8(1);
      this.emit({ hr });
    });
  }
}
