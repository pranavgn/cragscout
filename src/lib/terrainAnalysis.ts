// ————————————————————————————————————————————————————————————
// DEM → terrain derivatives → cliff candidates. Pure math, no DOM, so the
// whole pipeline can run inside the Web Worker unchanged.
//
// Honest limits (also surfaced in the UI/README): a DEM is a 2.5-D surface.
// True overhangs cannot be observed; the "overhang-suspect" class is a
// proxy built from extreme steepness + crest convexity. 30–90 m DEMs also
// smooth away many real crags — candidates are leads, not confirmations.
// ————————————————————————————————————————————————————————————

import type {
  CliffCandidate,
  CliffParams,
  FeatureType,
  ProfileSample,
  RasterGrid
} from './types';
import {
  gridXYToLatLon,
  latLonToGridXY,
  haversineM,
  M_PER_DEG_LAT,
  M_PER_DEG_LON_EQUATOR
} from './tiling';

const DEG = Math.PI / 180;

export interface TerrainDerivatives {
  slopeDeg: Float32Array;
  aspectDeg: Float32Array; // downslope azimuth from N; -1 where flat/undefined
  curvature: Float32Array; // Laplacian, 1/m; negative = convex crest
  relief: Float32Array; // focal max − min over kernel window
  tpi: Float32Array; // z − focal mean
  tri: Float32Array; // Riley TRI (3×3)
}

function clampIdx(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Neighbor read with edge clamping; NaN neighbors fall back to `center`. */
function zAt(
  data: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  center: number
): number {
  const v = data[clampIdx(y, 0, h - 1) * w + clampIdx(x, 0, w - 1)];
  return Number.isNaN(v) ? center : v;
}

// ————— slope / aspect / curvature (3×3 pass) —————

function computePointwise(grid: RasterGrid): {
  slopeDeg: Float32Array;
  aspectDeg: Float32Array;
  curvature: Float32Array;
} {
  const { width: w, height: h, data, xResM: dx, yResM: dy } = grid;
  const n = w * h;
  const slopeDeg = new Float32Array(n);
  const aspectDeg = new Float32Array(n);
  const curvature = new Float32Array(n);
  const resAvg = (dx + dy) / 2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = data[i];
      if (Number.isNaN(c)) {
        slopeDeg[i] = NaN;
        aspectDeg[i] = NaN;
        curvature[i] = NaN;
        continue;
      }
      const nw = zAt(data, w, h, x - 1, y - 1, c);
      const nn = zAt(data, w, h, x, y - 1, c);
      const ne = zAt(data, w, h, x + 1, y - 1, c);
      const ww = zAt(data, w, h, x - 1, y, c);
      const ee = zAt(data, w, h, x + 1, y, c);
      const sw = zAt(data, w, h, x - 1, y + 1, c);
      const ss = zAt(data, w, h, x, y + 1, c);
      const se = zAt(data, w, h, x + 1, y + 1, c);

      // Horn (1981). dzdx: + east, dzdyN: + north (row 0 is the north edge).
      const dzdx = (ne + 2 * ee + se - (nw + 2 * ww + sw)) / (8 * dx);
      const dzdyN = (nw + 2 * nn + ne - (sw + 2 * ss + se)) / (8 * dy);

      const g = Math.hypot(dzdx, dzdyN);
      slopeDeg[i] = Math.atan(g) / DEG;

      if (g < 1e-6) {
        aspectDeg[i] = -1;
      } else {
        // Downslope direction = −gradient; azimuth measured from N, CW.
        let az = Math.atan2(-dzdx, -dzdyN) / DEG;
        if (az < 0) az += 360;
        aspectDeg[i] = az;
      }

      // Discrete Laplacian; a sharp crest (neighbors lower) is negative.
      curvature[i] = (nn + ss + ee + ww - 4 * c) / (resAvg * resAvg);
    }
  }
  return { slopeDeg, aspectDeg, curvature };
}

// ————— separable focal min / max / mean —————

function focalStats(
  data: Float32Array,
  w: number,
  h: number,
  r: number
): { min: Float32Array; max: Float32Array; mean: Float32Array } {
  const n = w * h;
  const hMin = new Float32Array(n);
  const hMax = new Float32Array(n);
  const hSum = new Float64Array(n);
  const hCnt = new Uint16Array(n);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mn = Infinity;
      let mx = -Infinity;
      let sum = 0;
      let cnt = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) {
        const v = data[row + xx];
        if (Number.isNaN(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sum += v;
        cnt++;
      }
      const i = row + x;
      hMin[i] = cnt ? mn : NaN;
      hMax[i] = cnt ? mx : NaN;
      hSum[i] = sum;
      hCnt[i] = cnt;
    }
  }

  // Vertical pass
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const mean = new Float32Array(n);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mn = Infinity;
      let mx = -Infinity;
      let sum = 0;
      let cnt = 0;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let yy = y0; yy <= y1; yy++) {
        const i = yy * w + x;
        const a = hMin[i];
        if (!Number.isNaN(a)) {
          if (a < mn) mn = a;
          const b = hMax[i];
          if (b > mx) mx = b;
        }
        sum += hSum[i];
        cnt += hCnt[i];
      }
      const i = y * w + x;
      min[i] = cnt ? mn : NaN;
      max[i] = cnt ? mx : NaN;
      mean[i] = cnt ? sum / cnt : NaN;
    }
  }
  return { min, max, mean };
}

/** Riley et al. TRI over the fixed 3×3 neighborhood. */
function computeTRI(grid: RasterGrid): Float32Array {
  const { width: w, height: h, data } = grid;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = data[i];
      if (Number.isNaN(c)) {
        out[i] = NaN;
        continue;
      }
      let s = 0;
      for (let yy = -1; yy <= 1; yy++) {
        for (let xx = -1; xx <= 1; xx++) {
          if (!xx && !yy) continue;
          const d = zAt(data, w, h, x + xx, y + yy, c) - c;
          s += d * d;
        }
      }
      out[i] = Math.sqrt(s);
    }
  }
  return out;
}

export function computeDerivatives(grid: RasterGrid, kernel: number): TerrainDerivatives {
  const { slopeDeg, aspectDeg, curvature } = computePointwise(grid);
  const r = Math.max(1, (kernel - 1) >> 1);
  const { min, max, mean } = focalStats(grid.data, grid.width, grid.height, r);
  const n = grid.width * grid.height;
  const relief = new Float32Array(n);
  const tpi = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const z = grid.data[i];
    relief[i] = max[i] - min[i];
    tpi[i] = Number.isNaN(z) ? NaN : z - mean[i];
  }
  return { slopeDeg, aspectDeg, curvature, relief, tpi, tri: computeTRI(grid) };
}

// ————— connected-component cliff extraction —————

interface CompStats {
  size: number;
  sumX: number;
  sumY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  maxSlope: number;
  sumSlope: number;
  steep: number;
  maxRelief: number;
  minZ: number;
  maxZ: number;
  sumTPI: number;
  maxTRI: number;
  minCurv: number;
  aspE: number;
  aspN: number;
}

export function extractCandidates(
  grid: RasterGrid,
  deriv: TerrainDerivatives,
  params: CliffParams
): CliffCandidate[] {
  const { width: w, height: h, data } = grid;
  const n = w * h;
  const { slopeDeg, aspectDeg, curvature, relief, tpi, tri } = deriv;

  const steepThresh = Math.max(85, params.minSlopeDeg + 5);
  const minSizePx = Math.max(3, Math.round((params.kernel * params.kernel) / 3));

  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const s = slopeDeg[i];
    const r = relief[i];
    if (!Number.isNaN(s) && !Number.isNaN(r) && s >= params.minSlopeDeg && r >= params.minHeightM) {
      mask[i] = 1;
    }
  }

  const labels = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const comps: CompStats[] = [];

  for (let seed = 0; seed < n; seed++) {
    if (!mask[seed] || labels[seed] !== -1) continue;
    const label = comps.length;
    const st: CompStats = {
      size: 0,
      sumX: 0,
      sumY: 0,
      minX: w,
      maxX: -1,
      minY: h,
      maxY: -1,
      maxSlope: -Infinity,
      sumSlope: 0,
      steep: 0,
      maxRelief: -Infinity,
      minZ: Infinity,
      maxZ: -Infinity,
      sumTPI: 0,
      maxTRI: -Infinity,
      minCurv: Infinity,
      aspE: 0,
      aspN: 0
    };

    let top = 0;
    stack[top++] = seed;
    labels[seed] = label;

    while (top > 0) {
      const i = stack[--top];
      const x = i % w;
      const y = (i / w) | 0;

      st.size++;
      st.sumX += x;
      st.sumY += y;
      if (x < st.minX) st.minX = x;
      if (x > st.maxX) st.maxX = x;
      if (y < st.minY) st.minY = y;
      if (y > st.maxY) st.maxY = y;

      const s = slopeDeg[i];
      if (s > st.maxSlope) st.maxSlope = s;
      st.sumSlope += s;
      if (s >= steepThresh) st.steep++;

      const r = relief[i];
      if (r > st.maxRelief) st.maxRelief = r;

      const z = data[i];
      if (z < st.minZ) st.minZ = z;
      if (z > st.maxZ) st.maxZ = z;

      const t = tpi[i];
      if (!Number.isNaN(t)) st.sumTPI += t;
      const tr = tri[i];
      if (!Number.isNaN(tr) && tr > st.maxTRI) st.maxTRI = tr;
      const cv = curvature[i];
      if (!Number.isNaN(cv) && cv < st.minCurv) st.minCurv = cv;

      const a = aspectDeg[i];
      if (a >= 0) {
        st.aspE += Math.sin(a * DEG);
        st.aspN += Math.cos(a * DEG);
      }

      // 8-connectivity
      for (let yy = -1; yy <= 1; yy++) {
        const ny = y + yy;
        if (ny < 0 || ny >= h) continue;
        for (let xx = -1; xx <= 1; xx++) {
          if (!xx && !yy) continue;
          const nx = x + xx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          if (mask[j] && labels[j] === -1) {
            labels[j] = label;
            stack[top++] = j;
          }
        }
      }
    }
    comps.push(st);
  }

  const avgRes = (grid.xResM + grid.yResM) / 2;
  const out: CliffCandidate[] = [];

  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    if (c.size < minSizePx) continue;

    const cx = c.sumX / c.size + 0.5;
    const cy = c.sumY / c.size + 0.5;
    const { lat, lon } = gridXYToLatLon(grid, cx, cy);

    const nwLL = gridXYToLatLon(grid, c.minX, c.minY);
    const seLL = gridXYToLatLon(grid, c.maxX + 1, c.maxY + 1);
    const bbox = { west: nwLL.lon, north: nwLL.lat, east: seLL.lon, south: seLL.lat };

    const widthM = (c.maxX - c.minX + 1) * grid.xResM;
    const heightDimM = (c.maxY - c.minY + 1) * grid.yResM;
    const elong =
      Math.max(widthM, heightDimM) / Math.max(grid.xResM, Math.min(widthM, heightDimM));

    const heightM = Math.max(c.maxRelief, c.maxZ - c.minZ);
    const meanTPI = c.sumTPI / c.size;
    const steepFrac = c.steep / c.size;

    // Heuristic crest-convexity proxy in [0,1]: rescale the sharpest
    // (most negative) Laplacian to a per-cell elevation step and compare
    // it to the cell size. No physical overhang is implied.
    const convexStepM = Math.max(0, (-c.minCurv * avgRes * avgRes) / 4);
    const convexity = Math.min(1, convexStepM / (avgRes * 2));

    let aspect = -1;
    if (c.aspE !== 0 || c.aspN !== 0) {
      aspect = Math.atan2(c.aspE, c.aspN) / DEG;
      if (aspect < 0) aspect += 360;
    }
    if (aspect < 0) aspect = widthM >= heightDimM ? 0 : 90; // fall back across the band

    // ————— scoring —————
    const denom = Math.max(1, 90 - params.minSlopeDeg);
    const slopeScore = Math.min(1, Math.max(0, (c.maxSlope - params.minSlopeDeg) / denom));
    const reliefScore = Math.min(1, heightM / (params.minHeightM * 3));
    const base = 55 * slopeScore + 45 * reliefScore; // 0–100

    const tpiNorm = Math.min(1, Math.max(0, meanTPI / (heightM * 0.6 + 1)));
    const compactness = Math.min(1, Math.max(0, 2 - elong));
    const spireBoost = tpiNorm * compactness;
    const escBoost = Math.min(1, Math.max(0, (elong - 2) / 6));
    const overBoost = steepFrac * convexity;

    const score = Math.min(
      100,
      base * 0.72 +
        (params.emphasis.spires ? 12 * spireBoost : 0) +
        (params.emphasis.escarpments ? 8 * escBoost : 0) +
        (params.emphasis.overhangs ? 12 * overBoost : 0)
    );

    let featureType: FeatureType = 'wall';
    if (steepFrac > 0.25 && convexity > 0.45) featureType = 'overhang-suspect';
    else if (elong < 1.8 && tpiNorm > 0.35) featureType = 'spire';
    else if (elong >= 3) featureType = 'escarpment';

    out.push({
      id: `${grid.id}-c${ci}`,
      rank: 0,
      tileId: grid.id,
      lat,
      lon,
      bbox,
      heightM,
      elevRangeM: c.maxZ - c.minZ,
      maxSlopeDeg: c.maxSlope,
      meanSlopeDeg: c.sumSlope / c.size,
      steepFrac,
      areaM2: c.size * grid.xResM * grid.yResM,
      sizePx: c.size,
      elongation: elong,
      meanTPI,
      maxTRI: c.maxTRI === -Infinity ? 0 : c.maxTRI,
      convexity,
      aspectDeg: aspect,
      featureType,
      score,
      providerId: grid.providerId,
      datasetLabel: grid.datasetLabel,
      resM: avgRes
    });
  }

  out.sort((a, b) => b.score - a.score);
  // Keep headroom before the cross-tile merge trims to maxResults.
  return out.slice(0, Math.max(50, params.maxResults * 3));
}

export function runPipeline(
  grid: RasterGrid,
  params: CliffParams
): { candidates: CliffCandidate[] } {
  const deriv = computeDerivatives(grid, params.kernel);
  return { candidates: extractCandidates(grid, deriv, params) };
}

// ————— cross-tile merge & ranking —————

export function mergeAndRank(all: CliffCandidate[], maxResults: number): CliffCandidate[] {
  const sorted = [...all].sort((a, b) => b.score - a.score);
  const kept: CliffCandidate[] = [];
  for (const c of sorted) {
    const dedupeM = Math.max(120, c.resM * 3);
    let dup = false;
    for (const k of kept) {
      if (haversineM(c, k) < dedupeM) {
        dup = true;
        break;
      }
    }
    if (!dup) {
      kept.push(c);
      if (kept.length >= maxResults) break;
    }
  }
  kept.forEach((c, i) => (c.rank = i + 1));
  return kept;
}

// ————— sampling & profiles —————

export function bilinearSample(grid: RasterGrid, fx: number, fy: number): number {
  const u = fx - 0.5;
  const v = fy - 0.5;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const tx = u - x0;
  const ty = v - y0;

  let sum = 0;
  let wsum = 0;
  for (let j = 0; j <= 1; j++) {
    const yy = clampIdx(y0 + j, 0, grid.height - 1);
    const wy = j === 0 ? 1 - ty : ty;
    for (let i = 0; i <= 1; i++) {
      const xx = clampIdx(x0 + i, 0, grid.width - 1);
      const wx = i === 0 ? 1 - tx : tx;
      const z = grid.data[yy * grid.width + xx];
      if (Number.isNaN(z)) continue;
      const wgt = wx * wy;
      sum += z * wgt;
      wsum += wgt;
    }
  }
  return wsum > 1e-6 ? sum / wsum : NaN;
}

export function sampleAtLatLon(grid: RasterGrid, lat: number, lon: number): number {
  const p = latLonToGridXY(grid, lat, lon);
  if (p.x < 0 || p.y < 0 || p.x > grid.width || p.y > grid.height) return NaN;
  return bilinearSample(grid, p.x, p.y);
}

/**
 * Elevation profile through a candidate, along its mean downslope azimuth
 * (i.e., across the cliff face), centered on the centroid.
 */
export function extractProfile(
  grid: RasterGrid,
  cand: CliffCandidate,
  opts: { lengthM: number; samples: number }
): ProfileSample[] {
  const az = cand.aspectDeg * DEG;
  const dirE = Math.sin(az);
  const dirN = Math.cos(az);
  const mLat = M_PER_DEG_LAT;
  const mLon = M_PER_DEG_LON_EQUATOR * Math.cos(cand.lat * DEG);

  const out: ProfileSample[] = [];
  const step = opts.lengthM / (opts.samples - 1);
  for (let i = 0; i < opts.samples; i++) {
    const d = (i - (opts.samples - 1) / 2) * step;
    const lat = cand.lat + (dirN * d) / mLat;
    const lon = cand.lon + (dirE * d) / mLon;
    const z = sampleAtLatLon(grid, lat, lon);
    out.push({ d: i * step, z: Number.isNaN(z) ? null : z, lat, lon });
  }
  return out;
}

// ————— downsampling guard —————

export const MAX_ANALYSIS_PIXELS = 9_000_000;

/** Block-average downsample by an integer factor (NaN-aware). */
export function downsampleGrid(grid: RasterGrid, factor: number): RasterGrid {
  const f = Math.max(2, Math.round(factor));
  const nw = Math.max(2, Math.ceil(grid.width / f));
  const nh = Math.max(2, Math.ceil(grid.height / f));
  const data = new Float32Array(nw * nh);

  for (let y = 0; y < nh; y++) {
    const y0 = y * f;
    const y1 = Math.min(grid.height, y0 + f);
    for (let x = 0; x < nw; x++) {
      const x0 = x * f;
      const x1 = Math.min(grid.width, x0 + f);
      let sum = 0;
      let cnt = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * grid.width;
        for (let xx = x0; xx < x1; xx++) {
          const v = grid.data[row + xx];
          if (!Number.isNaN(v)) {
            sum += v;
            cnt++;
          }
        }
      }
      data[y * nw + x] = cnt ? sum / cnt : NaN;
    }
  }

  return {
    ...grid,
    width: nw,
    height: nh,
    data,
    xResM: (grid.xResM * grid.width) / nw,
    yResM: (grid.yResM * grid.height) / nh,
    pxScale: (grid.pxScale ?? 1) * (grid.width / nw)
  };
}
