// Google Maps Elevation API — a PointElevationProvider for spot checks and
// profile cross-checks ONLY. Every request is billable, so CragScout never
// uses it for bulk raster work, and the UI warns before calls.
//
// Note: this is the classic web-service endpoint. Depending on key/browser
// configuration it may reject cross-origin requests from a web page; the
// README documents this caveat.

import type { LatLon, PointElevationProvider, ProviderFetchOptions } from '../types';

const BASE = 'https://maps.googleapis.com/maps/api/elevation/json';
const MAX_LOCATIONS_PER_REQUEST = 100;

async function requestJson(url: string, signal?: AbortSignal): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch {
    throw new Error(
      'Google Elevation call failed. The web-service endpoint often blocks direct browser (CORS) requests — see the README note.'
    );
  }
  if (!res.ok) throw new Error(`Google Elevation: HTTP ${res.status}`);
  const json: any = await res.json();
  if (json.status !== 'OK') {
    const extra = json.error_message ? ` — ${json.error_message}` : '';
    throw new Error(`Google Elevation: ${json.status}${extra}`);
  }
  return json;
}

export const googleElevationProvider: PointElevationProvider = {
  id: 'google-elevation',
  label: 'Google Maps Elevation (points)',

  async samplePoints(points: LatLon[], options: ProviderFetchOptions): Promise<number[]> {
    if (!options.apiKey) throw new Error('Google Elevation requires an API key.');
    const out: number[] = [];
    for (let i = 0; i < points.length; i += MAX_LOCATIONS_PER_REQUEST) {
      const chunk = points.slice(i, i + MAX_LOCATIONS_PER_REQUEST);
      const locations = chunk.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|');
      const url = `${BASE}?locations=${encodeURIComponent(locations)}&key=${encodeURIComponent(
        options.apiKey
      )}`;
      const json = await requestJson(url, options.signal);
      for (const r of json.results ?? []) out.push(Number(r.elevation));
    }
    return out;
  }
};

/**
 * Sample `samples` equally spaced elevations along the great-circle path
 * from `start` to `end` (the API's path= mode) — used for profile overlays.
 */
export async function sampleGooglePath(
  start: LatLon,
  end: LatLon,
  samples: number,
  apiKey: string,
  signal?: AbortSignal
): Promise<number[]> {
  if (!apiKey) throw new Error('Google Elevation requires an API key.');
  const n = Math.max(2, Math.min(512, Math.round(samples)));
  const path = `${start.lat.toFixed(6)},${start.lon.toFixed(6)}|${end.lat.toFixed(6)},${end.lon.toFixed(6)}`;
  const url = `${BASE}?path=${encodeURIComponent(path)}&samples=${n}&key=${encodeURIComponent(apiKey)}`;
  const json = await requestJson(url, signal);
  return (json.results ?? []).map((r: any) => Number(r.elevation));
}
