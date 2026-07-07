// ————————————————————————————————————————————————————————————
// AOI tiling, area limits, and the shared georeferencing math used by
// analysis + visualization. Pure functions only (worker-safe).
// ————————————————————————————————————————————————————————————

import type { BBox, LatLon, RasterGrid } from './types';

export const EARTH_RADIUS_M = 6378137;
const DEG = Math.PI / 180;
const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON_EQUATOR = 111.32;
export const M_PER_DEG_LAT = 110540;
export const M_PER_DEG_LON_EQUATOR = 111320;

// ————— bbox basics —————

export function bboxWidthKm(b: BBox): number {
  const mid = (b.north + b.south) / 2;
  return Math.abs(b.east - b.west) * KM_PER_DEG_LON_EQUATOR * Math.cos(mid * DEG);
}

export function bboxHeightKm(b: BBox): number {
  return Math.abs(b.north - b.south) * KM_PER_DEG_LAT;
}

export function bboxAreaKm2(b: BBox): number {
  return bboxWidthKm(b) * bboxHeightKm(b);
}

export function bboxCenter(b: BBox): LatLon {
  return { lat: (b.north + b.south) / 2, lon: (b.east + b.west) / 2 };
}

export function bboxDiagonalM(b: BBox): number {
  const w = bboxWidthKm(b) * 1000;
  const h = bboxHeightKm(b) * 1000;
  return Math.hypot(w, h);
}

export function expandBBox(b: BBox, frac: number): BBox {
  const dLon = (b.east - b.west) * frac;
  const dLat = (b.north - b.south) * frac;
  return {
    west: b.west - dLon,
    east: b.east + dLon,
    south: Math.max(-89.9, b.south - dLat),
    north: Math.min(89.9, b.north + dLat)
  };
}

export function unionBBox(a: BBox, b: BBox): BBox {
  return {
    west: Math.min(a.west, b.west),
    east: Math.max(a.east, b.east),
    south: Math.min(a.south, b.south),
    north: Math.max(a.north, b.north)
  };
}

export function bboxIntersection(a: BBox, b: BBox): BBox | null {
  const west = Math.max(a.west, b.west);
  const east = Math.min(a.east, b.east);
  const south = Math.max(a.south, b.south);
  const north = Math.min(a.north, b.north);
  if (west >= east || south >= north) return null;
  return { west, east, south, north };
}

export function haversineM(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

// ————— OpenTopography-style area subdivision —————

/**
 * Split an AOI into sub-bboxes so each stays under `maxAreaKm2`. Each
 * interior edge gets a small overlap (in degrees) so relief windows don't
 * see artificial seams.
 */
export function subdivideBBox(b: BBox, maxAreaKm2: number, overlapDeg = 0): BBox[] {
  const side = Math.sqrt(Math.max(1, maxAreaKm2));
  const nx = Math.max(1, Math.ceil(bboxWidthKm(b) / side));
  const ny = Math.max(1, Math.ceil(bboxHeightKm(b) / side));
  const dLon = (b.east - b.west) / nx;
  const dLat = (b.north - b.south) / ny;
  const out: BBox[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      out.push({
        west: b.west + i * dLon - (i > 0 ? overlapDeg : 0),
        east: b.west + (i + 1) * dLon + (i < nx - 1 ? overlapDeg : 0),
        south: b.south + j * dLat - (j > 0 ? overlapDeg : 0),
        north: b.south + (j + 1) * dLat + (j < ny - 1 ? overlapDeg : 0)
      });
    }
  }
  return out;
}

// ————— slippy-map / Web Mercator tile math —————

export function lonToTileX(lon: number, z: number): number {
  return ((lon + 180) / 360) * Math.pow(2, z);
}

export function latToTileY(lat: number, z: number): number {
  const r = lat * DEG;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z);
}

export function tileXToLon(x: number, z: number): number {
  return (x / Math.pow(2, z)) * 360 - 180;
}

export function tileYToLat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/** Ground resolution of a 256px slippy tile pyramid, meters per pixel. */
export function groundResolutionM(lat: number, z: number): number {
  return (Math.cos(lat * DEG) * 2 * Math.PI * EARTH_RADIUS_M) / (256 * Math.pow(2, z));
}

export interface TerrariumPlan {
  z: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  tileCount: number;
  resM: number;
}

/**
 * Pick a Terrarium zoom that approximates the target resolution while
 * keeping the tile count under the cap (zoom is lowered as needed).
 */
export function planTerrariumTiles(
  bbox: BBox,
  targetResM: number,
  maxTiles: number
): TerrariumPlan {
  const midLat = (bbox.north + bbox.south) / 2;
  const ideal = Math.log2(
    (Math.cos(midLat * DEG) * 2 * Math.PI * EARTH_RADIUS_M) / (256 * targetResM)
  );
  let z = Math.min(15, Math.max(5, Math.round(ideal)));

  const rangeAt = (zz: number) => {
    const n = Math.pow(2, zz);
    const xMin = Math.max(0, Math.floor(lonToTileX(bbox.west, zz)));
    const xMax = Math.min(n - 1, Math.floor(lonToTileX(bbox.east, zz) - 1e-9));
    const yMin = Math.max(0, Math.floor(latToTileY(bbox.north, zz)));
    const yMax = Math.min(n - 1, Math.floor(latToTileY(bbox.south, zz) - 1e-9));
    return { xMin, xMax: Math.max(xMin, xMax), yMin, yMax: Math.max(yMin, yMax) };
  };

  let r = rangeAt(z);
  let count = (r.xMax - r.xMin + 1) * (r.yMax - r.yMin + 1);
  while (count > maxTiles && z > 4) {
    z -= 1;
    r = rangeAt(z);
    count = (r.xMax - r.xMin + 1) * (r.yMax - r.yMin + 1);
  }
  return { z, ...r, tileCount: count, resM: groundResolutionM(midLat, z) };
}

// ————— grid pixel ⇄ lat/lon —————
// Convention: continuous raster coordinates where (0,0) is the top-left
// corner of the top-left cell and the value of cell (ix, iy) sits at its
// center (ix + 0.5, iy + 0.5).

export function gridXYToLatLon(grid: RasterGrid, fx: number, fy: number): LatLon {
  if (grid.projection === 'geographic') {
    const lon = grid.bbox.west + (fx / grid.width) * (grid.bbox.east - grid.bbox.west);
    const lat = grid.bbox.north - (fy / grid.height) * (grid.bbox.north - grid.bbox.south);
    return { lat, lon };
  }
  const scale = 256 * Math.pow(2, grid.zoom ?? 0);
  const px = (grid.pxScale ?? 1);
  const gx = (grid.mercOriginPx?.x ?? 0) + fx * px;
  const gy = (grid.mercOriginPx?.y ?? 0) + fy * px;
  const lon = (gx / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * gy) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

export function latLonToGridXY(
  grid: RasterGrid,
  lat: number,
  lon: number
): { x: number; y: number } {
  if (grid.projection === 'geographic') {
    const x = ((lon - grid.bbox.west) / (grid.bbox.east - grid.bbox.west)) * grid.width;
    const y = ((grid.bbox.north - lat) / (grid.bbox.north - grid.bbox.south)) * grid.height;
    return { x, y };
  }
  const scale = 256 * Math.pow(2, grid.zoom ?? 0);
  const px = (grid.pxScale ?? 1);
  const gx = ((lon + 180) / 360) * scale;
  const r = lat * DEG;
  const gy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * scale;
  return {
    x: (gx - (grid.mercOriginPx?.x ?? 0)) / px,
    y: (gy - (grid.mercOriginPx?.y ?? 0)) / px
  };
}

export function bboxContains(b: BBox, lat: number, lon: number): boolean {
  return lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
}

/**
 * Crop a geographic grid to the intersection with `bbox` (used by the
 * custom GeoTIFF provider so users can analyze a sub-window of a big COG).
 */
export function cropGridToBBox(grid: RasterGrid, bbox: BBox): RasterGrid | null {
  if (grid.projection !== 'geographic') return grid;
  const inter = bboxIntersection(grid.bbox, bbox);
  if (!inter) return null;
  const tl = latLonToGridXY(grid, inter.north, inter.west);
  const br = latLonToGridXY(grid, inter.south, inter.east);
  const x0 = Math.max(0, Math.floor(tl.x));
  const y0 = Math.max(0, Math.floor(tl.y));
  const x1 = Math.min(grid.width, Math.ceil(br.x));
  const y1 = Math.min(grid.height, Math.ceil(br.y));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 4 || h < 4) return null;

  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    data.set(grid.data.subarray((y0 + y) * grid.width + x0, (y0 + y) * grid.width + x1), y * w);
  }
  const nw = gridXYToLatLon(grid, x0, y0);
  const se = gridXYToLatLon(grid, x1, y1);
  return {
    ...grid,
    width: w,
    height: h,
    data,
    bbox: { west: nw.lon, north: nw.lat, east: se.lon, south: se.lat }
  };
}
