// ————————————————————————————————————————————————————————————
// DEM visualization helpers: hillshade, hypsometric color relief and a
// coarse marching-squares contour approximation. Pure functions returning
// raw RGBA buffers — DOM/canvas conversion happens in mapLayers.ts.
// ————————————————————————————————————————————————————————————

import type { ContourSegments, RasterGrid, RGBAImage } from './types';
import { gridXYToLatLon } from './tiling';

const DEG = Math.PI / 180;

export interface HillshadeOptions {
  azimuthDeg?: number; // light from, ° clockwise from N
  altitudeDeg?: number;
  zFactor?: number;
}

/** Per-pixel illumination in [0,1] via surface-normal · light-vector. */
export function hillshadeShading(grid: RasterGrid, opts: HillshadeOptions = {}): Float32Array {
  const az = (opts.azimuthDeg ?? 315) * DEG;
  const alt = (opts.altitudeDeg ?? 45) * DEG;
  const zf = opts.zFactor ?? 1;
  const { width: w, height: h, data, xResM: dx, yResM: dy } = grid;
  const out = new Float32Array(w * h);

  // Light vector (x = east, y = north, z = up).
  const lx = Math.sin(az) * Math.cos(alt);
  const ly = Math.cos(az) * Math.cos(alt);
  const lz = Math.sin(alt);

  const get = (x: number, y: number, c: number) => {
    const xx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const yy = y < 0 ? 0 : y >= h ? h - 1 : y;
    const v = data[yy * w + xx];
    return Number.isNaN(v) ? c : v;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = data[i];
      if (Number.isNaN(c)) {
        out[i] = NaN;
        continue;
      }
      const dzdx = ((get(x + 1, y, c) - get(x - 1, y, c)) / (2 * dx)) * zf;
      const dzdyN = ((get(x, y - 1, c) - get(x, y + 1, c)) / (2 * dy)) * zf;
      // Surface normal ∝ (−dz/dx, −dz/dyN, 1)
      const inv = 1 / Math.sqrt(dzdx * dzdx + dzdyN * dzdyN + 1);
      const shade = (-dzdx * lx + -dzdyN * ly + lz) * inv;
      out[i] = shade < 0 ? 0 : shade > 1 ? 1 : shade;
    }
  }
  return out;
}

export function generateHillshade(grid: RasterGrid, opts: HillshadeOptions = {}): RGBAImage {
  const shade = hillshadeShading(grid, opts);
  const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
  for (let i = 0, p = 0; i < shade.length; i++, p += 4) {
    const s = shade[i];
    if (Number.isNaN(s)) {
      pixels[p + 3] = 0;
      continue;
    }
    const v = Math.round(30 + s * 225);
    pixels[p] = v;
    pixels[p + 1] = v;
    pixels[p + 2] = v;
    pixels[p + 3] = 255;
  }
  return { width: grid.width, height: grid.height, pixels };
}

// ————— hypsometric color relief —————

type Stop = { t: number; c: [number, number, number] };
const HYPSO: Stop[] = [
  { t: 0.0, c: [38, 84, 66] },
  { t: 0.22, c: [86, 142, 78] },
  { t: 0.42, c: [168, 176, 100] },
  { t: 0.6, c: [193, 145, 88] },
  { t: 0.78, c: [148, 118, 104] },
  { t: 0.92, c: [208, 206, 204] },
  { t: 1.0, c: [246, 247, 249] }
];

function rampColor(t: number): [number, number, number] {
  const tt = t < 0 ? 0 : t > 1 ? 1 : t;
  for (let i = 1; i < HYPSO.length; i++) {
    if (tt <= HYPSO[i].t) {
      const a = HYPSO[i - 1];
      const b = HYPSO[i];
      const f = (tt - a.t) / (b.t - a.t || 1);
      return [
        a.c[0] + (b.c[0] - a.c[0]) * f,
        a.c[1] + (b.c[1] - a.c[1]) * f,
        a.c[2] + (b.c[2] - a.c[2]) * f
      ];
    }
  }
  return HYPSO[HYPSO.length - 1].c;
}

export interface ColorReliefOptions {
  min?: number;
  max?: number;
  /** Optional per-pixel shading (from hillshadeShading) to multiply in. */
  shade?: Float32Array;
}

export function generateColorRelief(grid: RasterGrid, opts: ColorReliefOptions = {}): RGBAImage {
  let mn = opts.min ?? Infinity;
  let mx = opts.max ?? -Infinity;
  if (opts.min === undefined || opts.max === undefined) {
    for (let i = 0; i < grid.data.length; i++) {
      const v = grid.data[i];
      if (Number.isNaN(v)) continue;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  const range = mx - mn || 1;
  const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
  for (let i = 0, p = 0; i < grid.data.length; i++, p += 4) {
    const z = grid.data[i];
    if (Number.isNaN(z)) {
      pixels[p + 3] = 0;
      continue;
    }
    const [r, g, b] = rampColor((z - mn) / range);
    let f = 1;
    if (opts.shade) {
      const s = opts.shade[i];
      f = Number.isNaN(s) ? 1 : 0.35 + 0.65 * s;
    }
    pixels[p] = r * f;
    pixels[p + 1] = g * f;
    pixels[p + 2] = b * f;
    pixels[p + 3] = 255;
  }
  return { width: grid.width, height: grid.height, pixels };
}

/** Color relief multiplied by hillshade — the default pretty overlay. */
export function generateShadedRelief(grid: RasterGrid, opts: HillshadeOptions = {}): RGBAImage {
  return generateColorRelief(grid, { shade: hillshadeShading(grid, opts) });
}

// ————— contour approximation (marching squares on a strided lattice) —————

const NICE_INTERVALS = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];

export interface ContourOptions {
  intervalM?: number; // omit for auto
  maxLevels?: number;
  maxSegments?: number;
}

export interface ContourResult {
  segments: ContourSegments;
  intervalM: number;
  levels: number[];
}

export function approximateContours(grid: RasterGrid, opts: ContourOptions = {}): ContourResult {
  const maxLevels = opts.maxLevels ?? 16;
  const maxSegments = opts.maxSegments ?? 12000;

  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i];
    if (Number.isNaN(v)) continue;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  if (!(mx > mn)) return { segments: [], intervalM: 0, levels: [] };

  let interval = opts.intervalM ?? 0;
  if (!interval) {
    interval = NICE_INTERVALS[NICE_INTERVALS.length - 1];
    for (const step of NICE_INTERVALS) {
      if ((mx - mn) / step <= maxLevels) {
        interval = step;
        break;
      }
    }
  }
  const levels: number[] = [];
  for (let lev = Math.ceil(mn / interval) * interval; lev < mx; lev += interval) levels.push(lev);

  // Stride so the marching lattice stays ≲600² regardless of grid size.
  const stride = Math.max(1, Math.ceil(Math.max(grid.width, grid.height) / 600));
  const gw = Math.floor((grid.width - 1) / stride);
  const gh = Math.floor((grid.height - 1) / stride);
  const at = (gx: number, gy: number) => grid.data[gy * stride * grid.width + gx * stride];
  const pt = (fx: number, fy: number): [number, number] => {
    const ll = gridXYToLatLon(grid, fx * stride + 0.5, fy * stride + 0.5);
    return [ll.lat, ll.lon];
  };

  // Edge indices: 0 top, 1 right, 2 bottom, 3 left.
  const CASES: number[][][] = [
    [],
    [[3, 0]],
    [[0, 1]],
    [[3, 1]],
    [[1, 2]],
    [[3, 0], [1, 2]],
    [[0, 2]],
    [[3, 2]],
    [[3, 2]],
    [[0, 2]],
    [[0, 1], [2, 3]],
    [[1, 2]],
    [[3, 1]],
    [[0, 1]],
    [[3, 0]],
    []
  ];

  const segments: ContourSegments = [];

  for (const lev of levels) {
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const tl = at(gx, gy);
        const tr = at(gx + 1, gy);
        const br = at(gx + 1, gy + 1);
        const bl = at(gx, gy + 1);
        if (
          Number.isNaN(tl) ||
          Number.isNaN(tr) ||
          Number.isNaN(br) ||
          Number.isNaN(bl)
        )
          continue;

        let code = 0;
        if (tl >= lev) code |= 1;
        if (tr >= lev) code |= 2;
        if (br >= lev) code |= 4;
        if (bl >= lev) code |= 8;
        const pairs = CASES[code];
        if (!pairs.length) continue;

        const edgePoint = (e: number): [number, number] => {
          switch (e) {
            case 0: {
              const t = (lev - tl) / (tr - tl || 1e-9);
              return pt(gx + t, gy);
            }
            case 1: {
              const t = (lev - tr) / (br - tr || 1e-9);
              return pt(gx + 1, gy + t);
            }
            case 2: {
              const t = (lev - bl) / (br - bl || 1e-9);
              return pt(gx + t, gy + 1);
            }
            default: {
              const t = (lev - tl) / (bl - tl || 1e-9);
              return pt(gx, gy + t);
            }
          }
        };

        for (const [e0, e1] of pairs) {
          segments.push([edgePoint(e0), edgePoint(e1)]);
          if (segments.length >= maxSegments) {
            return { segments, intervalM: interval, levels };
          }
        }
      }
    }
  }
  return { segments, intervalM: interval, levels };
}
