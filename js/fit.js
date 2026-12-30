// Minimale FIT-encoder: maakt een virtuele fietsrit die Strava en Intervals.icu kunnen inlezen.

const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z in unix-seconden

const T = {
  enum: 0x00, sint8: 0x01, uint8: 0x02, sint16: 0x83, uint16: 0x84,
  sint32: 0x85, uint32: 0x86, uint8z: 0x0a, uint16z: 0x8b, uint32z: 0x8c,
};
const SIZE = { 0x00: 1, 0x01: 1, 0x02: 1, 0x0a: 1, 0x83: 2, 0x84: 2, 0x8b: 2, 0x85: 4, 0x86: 4, 0x8c: 4 };
const INVALID = {
  0x00: 0xff, 0x01: 0x7f, 0x02: 0xff, 0x0a: 0x00, 0x83: 0x7fff, 0x84: 0xffff,
  0x8b: 0x0000, 0x85: 0x7fffffff, 0x86: 0xffffffff, 0x8c: 0x00000000,
};

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

function crc16(crc, byte) {
  let tmp = CRC_TABLE[crc & 0xf];
  crc = (crc >> 4) & 0x0fff;
  crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf];
  tmp = CRC_TABLE[crc & 0xf];
  crc = (crc >> 4) & 0x0fff;
  crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf];
  return crc;
}

class Writer {
  constructor() {
    this.buf = new Uint8Array(1 << 16);
    this.dv = new DataView(this.buf.buffer);
    this.len = 0;
    this.defs = {};
  }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.ensure(1); this.dv.setUint8(this.len, v); this.len += 1; }
  u16(v) { this.ensure(2); this.dv.setUint16(this.len, v, true); this.len += 2; }

  // fields: [[veldnummer, type], ...]
  define(local, globalNum, fields) {
    this.u8(0x40 | local);
    this.u8(0); // gereserveerd
    this.u8(0); // little endian
    this.u16(globalNum);
    this.u8(fields.length);
    for (const [num, type] of fields) {
      this.u8(num);
      this.u8(SIZE[type]);
      this.u8(type);
    }
    this.defs[local] = fields;
  }

  data(local, values) {
    const fields = this.defs[local];
    this.u8(local);
    fields.forEach(([, type], k) => {
      let v = values[k];
      if (v == null || Number.isNaN(v)) v = INVALID[type];
      else v = Math.round(v);
      this.ensure(SIZE[type]);
      const o = this.len;
      switch (type) {
        case T.sint8: this.dv.setInt8(o, v); break;
        case T.enum: case T.uint8: case T.uint8z: this.dv.setUint8(o, v & 0xff); break;
        case T.sint16: this.dv.setInt16(o, v, true); break;
        case T.uint16: case T.uint16z: this.dv.setUint16(o, v & 0xffff, true); break;
        case T.sint32: this.dv.setInt32(o, v, true); break;
        default: this.dv.setUint32(o, v >>> 0, true);
      }
      this.len += SIZE[type];
    });
  }
}

const fitTime = unixSec => Math.round(unixSec - FIT_EPOCH);
const semi = deg => Math.round(deg * (2 ** 31 / 180));

// samples: [{t (unix s), lat, lon, ele, d (m), v (m/s), p, hr, cad}]
// map: ook je plek op de route opslaan. Strava tekent daar een kaart van, alsof je er echt gereden hebt;
// zonder plekken blijft het een virtuele rit met alle cijfers, maar zonder kaart.
export function buildFit(samples, { map = false } = {}) {
  if (!samples.length) throw new Error('Geen ritgegevens om op te slaan');
  const w = new Writer();
  const first = samples[0], last = samples[samples.length - 1];
  const start = fitTime(first.t), end = fitTime(last.t);

  // file_id
  w.define(0, 0, [[0, T.enum], [1, T.uint16], [2, T.uint16], [3, T.uint32z], [4, T.uint32]]);
  w.data(0, [4, 255, 1, 12345, start]);

  // event: timer start
  w.define(1, 21, [[253, T.uint32], [0, T.enum], [1, T.enum]]);
  w.data(1, [start, 0, 0]);

  // records
  w.define(2, 20, [[253, T.uint32], ...(map ? [[0, T.sint32], [1, T.sint32]] : []), [2, T.uint16], [3, T.uint8],
    [4, T.uint8], [5, T.uint32], [6, T.uint16], [7, T.uint16]]);
  let sumP = 0, maxP = 0, sumHr = 0, nHr = 0, maxHr = 0, sumCad = 0, nCad = 0, maxV = 0, ascent = 0;
  let prevEle = null;
  for (const s of samples) {
    w.data(2, [
      fitTime(s.t), ...(map ? [semi(s.lat), semi(s.lon)] : []), (s.ele + 500) * 5,
      s.hr > 0 ? s.hr : null, s.cad != null ? Math.min(254, s.cad) : null,
      s.d * 100, s.v * 1000, Math.max(0, s.p),
    ]);
    sumP += Math.max(0, s.p); maxP = Math.max(maxP, s.p);
    if (s.hr > 0) { sumHr += s.hr; nHr++; maxHr = Math.max(maxHr, s.hr); }
    if (s.cad > 0) { sumCad += s.cad; nCad++; }
    maxV = Math.max(maxV, s.v);
    if (prevEle != null && s.ele > prevEle) ascent += s.ele - prevEle;
    prevEle = s.ele;
  }
  const n = samples.length;
  const timer = n; // 1 sample per actieve seconde
  const elapsed = Math.max(timer, end - start + 1);
  const distance = last.d;
  const avgP = sumP / n;
  const avgHr = nHr ? sumHr / nHr : null;
  const avgCad = nCad ? sumCad / nCad : null;
  const avgV = timer > 0 ? distance / timer : 0;

  // event: timer stop
  w.data(1, [end, 0, 4]);

  // lap
  w.define(3, 19, [[253, T.uint32], [254, T.uint16], [0, T.enum], [1, T.enum], [2, T.uint32],
    [7, T.uint32], [8, T.uint32], [9, T.uint32], [13, T.uint16], [14, T.uint16], [15, T.uint8],
    [16, T.uint8], [17, T.uint8], [19, T.uint16], [20, T.uint16], [21, T.uint16], [25, T.enum]]);
  w.data(3, [end, 0, 9, 1, start, elapsed * 1000, timer * 1000, distance * 100, avgV * 1000, maxV * 1000,
    avgHr, maxHr || null, avgCad, avgP, maxP, ascent, 2]);

  // session (sport fietsen, sub_sport virtuele activiteit)
  w.define(4, 18, [[253, T.uint32], [254, T.uint16], [0, T.enum], [1, T.enum], [2, T.uint32], [5, T.enum],
    [6, T.enum], [7, T.uint32], [8, T.uint32], [9, T.uint32], [14, T.uint16], [15, T.uint16], [16, T.uint8],
    [17, T.uint8], [18, T.uint8], [20, T.uint16], [21, T.uint16], [22, T.uint16], [25, T.uint16], [26, T.uint16]]);
  w.data(4, [end, 0, 8, 1, start, 2, 58, elapsed * 1000, timer * 1000, distance * 100, avgV * 1000,
    maxV * 1000, avgHr, maxHr || null, avgCad, avgP, maxP, ascent, 0, 1]);

  // activity
  const tzOffset = -new Date(first.t * 1000).getTimezoneOffset() * 60;
  w.define(5, 34, [[253, T.uint32], [0, T.uint32], [1, T.uint16], [2, T.enum], [3, T.enum], [4, T.enum], [5, T.uint32]]);
  w.data(5, [end, timer * 1000, 1, 0, 26, 1, end + tzOffset]);

  // header + CRC
  const dataLen = w.len;
  const out = new Uint8Array(14 + dataLen + 2);
  const hv = new DataView(out.buffer);
  hv.setUint8(0, 14);
  hv.setUint8(1, 0x10);
  hv.setUint16(2, 2132, true);
  hv.setUint32(4, dataLen, true);
  out.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  let hcrc = 0;
  for (let i = 0; i < 12; i++) hcrc = crc16(hcrc, out[i]);
  hv.setUint16(12, hcrc, true);
  out.set(w.buf.subarray(0, dataLen), 14);
  let crc = 0;
  for (let i = 0; i < 14 + dataLen; i++) crc = crc16(crc, out[i]);
  hv.setUint16(14 + dataLen, crc, true);
  return out;
}
