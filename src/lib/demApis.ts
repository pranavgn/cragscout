// ————————————————————————————————————————————————————————————
// Low-level HTTP helpers: OpenTopography REST endpoints and GeoTIFF
// decoding (geotiff.js) for both OpenTopography responses and custom URLs.
// Runs on the main thread only (fetch + typed-array work, no DOM).
// ————————————————————————————————————————————————————————————

import { fromArrayBuffer } from 'geotiff';
import type { BBox, RasterGrid } from './types';
import { M_PER_DEG_LAT, M_PER_DEG_LON_EQUATOR } from './tiling';

const OT_BASE = 'https://portal.opentopography.org/API';

export interface OpenTopoRequestSpec {
  endpoint: 'globaldem' | 'usgsdem';
  /** demtype for /globaldem, datasetName for /usgsdem. */
  dataset: string;
  label: string;
}

export function buildOpenTopoUrl(bbox: BBox, spec: OpenTopoRequestSpec, apiKey: string): string {
  const p = new URLSearchParams({
    south: String(bbox.south),
    north: String(bbox.north),
    west: String(bbox.west),
    east: String(bbox.east),
    outputFormat: 'GTiff',
    API_Key: apiKey
  });
  if (spec.endpoint === 'globaldem') p.set('demtype', spec.dataset);
  else p.set('datasetName', spec.dataset);
  return `${OT_BASE}/${spec.endpoint}?${p.toString()}`;
}

export async function fetchOpenTopoRaster(
  bbox: BBox,
  spec: OpenTopoRequestSpec,
  apiKey: string,
  signal?: AbortSignal
): Promise<RasterGrid> {
  const url = buildOpenTopoUrl(bbox, spec, apiKey);
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    throw new Error('OpenTopography request failed (network error). Check your connection.');
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 220);
    const hint =
      res.status === 401 || res.status === 403 || /API key/i.test(text)
        ? ' — check your OpenTopography API key.'
        : res.status === 400
          ? ' — the AOI may exceed this dataset’s per-request area limit.'
          : '';
    throw new Error(`OpenTopography ${spec.dataset}: HTTP ${res.status}${hint} ${text}`);
  }
  const buf = await res.arrayBuffer();
  return parseGeoTiffToGrid(buf, {
    providerId: `opentopo:${spec.dataset}`,
    datasetLabel: spec.label
  });
}

export async function fetchGeoTiffFromUrl(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    throw new Error(
      'Could not fetch the GeoTIFF URL. The host must allow cross-origin (CORS) requests.'
    );
  }
  if (!res.ok) throw new Error(`GeoTIFF fetch failed: HTTP ${res.status}`);
  return res.arrayBuffer();
}

/**
 * Decode a GeoTIFF into a RasterGrid. Assumes a geographic CRS
 * (EPSG:4326-style, degrees) — true for OpenTopography global DEM output;
 * for custom URLs this is a documented prototype assumption.
 */
export async function parseGeoTiffToGrid(
  buf: ArrayBuffer,
  meta: { providerId: string; datasetLabel: string }
): Promise<RasterGrid> {
  const tiff = await fromArrayBuffer(buf);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const [west, south, east, north] = image.getBoundingBox();
  const noData = image.getGDALNoData();

  const rasters = await image.readRasters();
  const band = (rasters as unknown as ArrayLike<number>[])[0];

  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const v = band[i];
    // Void handling: declared nodata plus a broad physical sanity window
    // (below the Dead Sea, above Everest → treat as void).
    data[i] =
      v === noData || v === undefined || v < -1200 || v > 9200 ? NaN : v;
  }

  const midLat = (north + south) / 2;
  const xResM =
    ((east - west) / width) * M_PER_DEG_LON_EQUATOR * Math.cos((midLat * Math.PI) / 180);
  const yResM = ((north - south) / height) * M_PER_DEG_LAT;

  return {
    id: '',
    width,
    height,
    data,
    bbox: { west, south, east, north },
    projection: 'geographic',
    xResM: Math.abs(xResM),
    yResM: Math.abs(yResM),
    pxScale: 1,
    providerId: meta.providerId,
    datasetLabel: meta.datasetLabel
  };
}

/**
 * OpenTopography /v1/elevation spot check (use sparingly: click tooltips
 * and sanity checks only). Returns meters or null if unavailable.
 */
export async function fetchOpenTopoPointElevation(
  lat: number,
  lon: number,
  apiKey: string,
  demtype?: string
): Promise<number | null> {
  const p = new URLSearchParams({
    loc: `${lat},${lon}`,
    outputFormat: 'json',
    API_Key: apiKey
  });
  if (demtype) p.set('demtype', demtype);
  try {
    const res = await fetch(`${OT_BASE}/v1/elevation?${p.toString()}`);
    if (!res.ok) return null;
    const json: any = await res.json();
    // Response shape parsed defensively (portal formats have varied).
    const v =
      json?.results?.[0]?.elevation ??
      (Array.isArray(json?.elevation) ? json.elevation[0] : json?.elevation) ??
      null;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}
