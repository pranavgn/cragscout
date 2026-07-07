// Small formatting + color helpers shared across the UI (no Leaflet here so
// list components stay light).

export function fmtNum(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

export function fmtM(v: number, digits = 0): string {
  return `${fmtNum(v, digits)} m`;
}

export function fmtKm2(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const digits = v >= 100 ? 0 : v >= 1 ? 1 : 2;
  return `${fmtNum(v, digits)} km²`;
}

export function fmtArea(m2: number): string {
  if (!Number.isFinite(m2)) return '—';
  if (m2 < 100000) return `${fmtNum(m2)} m²`;
  return `${fmtNum(m2 / 10000, 1)} ha`;
}

export function fmtDeg(v: number, digits = 0): string {
  return `${fmtNum(v, digits)}°`;
}

export function fmtPct(frac: number, digits = 0): string {
  return `${fmtNum(frac * 100, digits)}%`;
}

export function fmtLat(lat: number): string {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}`;
}

export function fmtLon(lon: number): string {
  return `${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;
}

export function fmtLatLon(lat: number, lon: number): string {
  return `${fmtLat(lat)}, ${fmtLon(lon)}`;
}

const COMPASS = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'
];

export function compassFromAzimuth(deg: number): string {
  if (!Number.isFinite(deg)) return '—';
  const i = Math.round(((deg % 360) + 360) % 360 / 22.5) % 16;
  return COMPASS[i];
}

/**
 * Score → color ramp: cool green for marginal candidates through yellow to
 * hot red for the highest scores.
 */
export function scoreToColor(score: number): string {
  const t = Math.max(0, Math.min(1, (score - 35) / 60));
  const hue = 120 - 120 * t;
  return `hsl(${hue.toFixed(0)}, 72%, 52%)`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
