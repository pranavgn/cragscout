// AWS Open Data terrain tiles (Terrarium encoding) — a keyless global DEM.
// Tiles come from the public `elevation-tiles-prod` S3 bucket; this
// provider picks a zoom, fetches the covering tiles, decodes them and
// stitches a Web-Mercator RasterGrid cropped to the AOI.

import type { BBox, ProviderFetchOptions, RasterElevationProvider, RasterGrid } from '../types';
import { groundResolutionM, latToTileY, lonToTileX, planTerrariumTiles } from '../tiling';

const TILE_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const TILE = 256;
export const DEFAULT_MAX_TILES = 150;
const CONCURRENCY = 8;

// One shared scratch canvas for decoding (main thread only).
let scratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
function getScratch() {
  if (!scratch) {
    const canvas = document.createElement('canvas');
    canvas.width = TILE;
    canvas.height = TILE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable — cannot decode terrain tiles.');
    scratch = { canvas, ctx };
  }
  return scratch;
}

/**
 * Decode one Terrarium-encoded RGB tile into per-pixel elevations (m).
 * See the Terrarium encoding spec (Mapzen / AWS terrain-tiles docs) for
 * how elevation is packed into the R/G/B channels; this helper is the
 * single place that knowledge lives.
 */
export function decodeTerrariumTile(img: ImageData): Float32Array {
  const out = new Float32Array(img.width * img.height);
  const d = img.data;
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = d[p] * 256 + d[p + 1] + d[p + 2] / 256 - 32768;
  }
  return out;
}

async function fetchTileElevations(z: number, x: number, y: number): Promise<Float32Array | null> {
  try {
    const res = await fetch(TILE_URL(z, x, y));
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const { ctx } = getScratch();
    ctx.clearRect(0, 0, TILE, TILE);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return decodeTerrariumTile(ctx.getImageData(0, 0, TILE, TILE));
  } catch {
    return null;
  }
}

export const awsTerrainTilesProvider: RasterElevationProvider = {
  id: 'aws-terrarium',
  label: 'AWS Terrain Tiles (Terrarium)',
  constraints: {
    approxResolutionMeters: 10,
    notes:
      'Open data, no key. Zoom ≤ 15 (~10 m near the equator at best); AOI is capped by tile count, not area.'
  },

  async fetchRaster(bbox: BBox, options: ProviderFetchOptions): Promise<RasterGrid> {
    if (Math.abs(bbox.north) > 85.05 || Math.abs(bbox.south) > 85.05) {
      throw new Error('Terrarium tiles cover latitudes within ±85° only.');
    }
    const plan = planTerrariumTiles(
      bbox,
      options.targetResM ?? 30,
      options.maxTiles ?? DEFAULT_MAX_TILES
    );
    const { z, xMin, xMax, yMin, yMax, tileCount } = plan;

    const coords: Array<{ x: number; y: number }> = [];
    for (let ty = yMin; ty <= yMax; ty++)
      for (let tx = xMin; tx <= xMax; tx++) coords.push({ x: tx, y: ty });

    const mosaicW = (xMax - xMin + 1) * TILE;
    const mosaicH = (yMax - yMin + 1) * TILE;
    const mosaic = new Float32Array(mosaicW * mosaicH).fill(NaN);

    let done = 0;
    for (let i = 0; i < coords.length; i += CONCURRENCY) {
      const batch = coords.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map((c) => fetchTileElevations(z, c.x, c.y)));
      results.forEach((elev, bi) => {
        done++;
        if (!elev) return;
        const c = batch[bi];
        const ox = (c.x - xMin) * TILE;
        const oy = (c.y - yMin) * TILE;
        for (let row = 0; row < TILE; row++) {
          mosaic.set(elev.subarray(row * TILE, (row + 1) * TILE), (oy + row) * mosaicW + ox);
        }
      });
      options.onProgress?.(`Terrain tiles ${done}/${tileCount} (z${z})`, done / tileCount);
      if (options.signal?.aborted) throw new Error('Cancelled.');
    }

    // Crop the mosaic to the AOI in global pixel space.
    const originGX = xMin * TILE;
    const originGY = yMin * TILE;
    const gx0 = Math.floor(lonToTileX(bbox.west, z) * TILE) - originGX;
    const gx1 = Math.ceil(lonToTileX(bbox.east, z) * TILE) - originGX;
    const gy0 = Math.floor(latToTileY(bbox.north, z) * TILE) - originGY;
    const gy1 = Math.ceil(latToTileY(bbox.south, z) * TILE) - originGY;
    const x0 = Math.max(0, gx0);
    const y0 = Math.max(0, gy0);
    const x1 = Math.min(mosaicW, gx1);
    const y1 = Math.min(mosaicH, gy1);
    const w = Math.max(2, x1 - x0);
    const h = Math.max(2, y1 - y0);

    const data = new Float32Array(w * h);
    for (let row = 0; row < h; row++) {
      data.set(mosaic.subarray((y0 + row) * mosaicW + x0, (y0 + row) * mosaicW + x0 + w), row * w);
    }

    // Exact geographic bounds of the cropped pixel window.
    const scale = TILE * Math.pow(2, z);
    const pxToLon = (gx: number) => (gx / scale) * 360 - 180;
    const pxToLat = (gy: number) => {
      const n = Math.PI - (2 * Math.PI * gy) / scale;
      return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    };
    const west = pxToLon(originGX + x0);
    const east = pxToLon(originGX + x0 + w);
    const north = pxToLat(originGY + y0);
    const south = pxToLat(originGY + y0 + h);
    const midLat = (north + south) / 2;
    const res = groundResolutionM(midLat, z);

    return {
      id: '',
      width: w,
      height: h,
      data,
      bbox: { west, east, north, south },
      projection: 'mercator',
      xResM: res,
      yResM: res,
      zoom: z,
      mercOriginPx: { x: originGX + x0, y: originGY + y0 },
      pxScale: 1,
      providerId: 'aws-terrarium',
      datasetLabel: `AWS Terrarium z${z} (~${Math.round(res)} m)`
    };
  }
};
