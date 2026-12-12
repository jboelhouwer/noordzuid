// Fietsfysica: berekent een realistische virtuele snelheid uit vermogen en helling.
// m * dv/dt = P/v - zwaartekracht - rolweerstand - luchtweerstand
// head: wind recht tegen je in (m/s); negatief is wind mee.

const G = 9.81;

export function speedStep(v, power, gradePct, dt, p, head = 0) {
  const m = p.riderKg + p.bikeKg;
  const mEff = m + 1.2; // traagheid van de wielen
  const theta = Math.atan(gradePct / 100);
  const fGrav = m * G * Math.sin(theta);
  const fRoll = p.crr * m * G * Math.cos(theta);
  const va = v + head; // luchtsnelheid: je eigen snelheid plus de tegenwind
  const fAero = 0.5 * p.rho * p.cda * va * Math.abs(va);
  const fProp = (power * (1 - p.loss)) / Math.max(v, 1.5);
  const a = (fProp - fGrav - fRoll - fAero) / mEff;
  v += a * dt;
  return v < 0 ? 0 : v;
}

export function physParams(settings) {
  return {
    riderKg: settings.riderKg,
    bikeKg: settings.bikeKg,
    cda: settings.cda,
    crr: settings.crr,
    rho: 1.225,
    loss: 0.025,
  };
}
