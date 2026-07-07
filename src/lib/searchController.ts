// Search orchestration: validates the request, plans provider fetches,
// enforces browser-memory guards, runs analysis in the Web Worker (with a
// main-thread fallback), builds map overlays/contours and publishes ranked
// results to the stores.

import { get } from 'svelte/store';
import type {
  BBox,
  CliffCandidate,
  CliffParams,
  ContourSegments,
  OverlayImage,
  ProviderSelection,
  RasterGrid,
  WorkerRequest,
  WorkerResponse
} from './types';
import {
  aoi,
  apiKeys,
  cacheGrid,
  clearGrids,
  contours,
  customUrl,
  mapCommand,
  otDatasetId,
  overlays,
  params,
  progress,
  providerSel,
  pushToast,
  results,
  selectedId,
  settings
} from './state';
import { bboxAreaKm2, planTerrariumTiles, subdivideBBox } from './tiling';
import {
  downsampleGrid,
  MAX_ANALYSIS_PIXELS,
  mergeAndRank,
  runPipeline
} from './terrainAnalysis';
import { approximateContours, generateHillshade, generateShadedRelief } from './visualization';
import { rgbaToDataUrl } from './mapLayers';
import { getOpenTopoDataset, getOpenTopoProvider } from './providers/OpenTopoProvider';
import { awsTerrainTilesProvider, DEFAULT_MAX_TILES } from './providers/AwsTerrainTilesProvider';
import { customGeoTiffProvider } from './providers/CustomGeoTiffProvider';

// Browser-memory guards (Float32 elevations: 4 bytes/px).
const PER_REQUEST_PIXELS = 2.5e7; // ~100 MB per fetched sub-raster
const TOTAL_FETCH_PIXELS = 4.5e7; // ~180 MB across the whole run
const MAX_SUBREQUESTS = 12;
const DISPLAY_MAX_PIXELS = 2.6e6;
const MAX_CONTOUR_SEGMENTS = 12000;

// ————— plan preview (drives the live feedback in SearchPanel) —————

export interface PlanInfo {
  ok: boolean;
  areaKm2: number;
  infos: string[];
  errors: string[];
}

export function previewPlan(
  sel: ProviderSelection,
  box: BBox | null,
  datasetId: string,
  p: CliffParams
): PlanInfo {
  const infos: string[] = [];
  const errors: string[] = [];

  if (!box) {
    if (sel === 'custom') {
      infos.push('No AOI set — the whole GeoTIFF will be analyzed.');
      return { ok: true, areaKm2: 0, infos, errors };
    }
    return { ok: false, areaKm2: 0, infos, errors: ['Draw or enter an AOI to begin.'] };
  }

  const areaKm2 = bboxAreaKm2(box);

  if (sel === 'opentopo') {
    const ds = getOpenTopoDataset(datasetId);
    const totalPx = (areaKm2 * 1e6) / (ds.resM * ds.resM);
    if (areaKm2 > ds.maxAreaKm2) {
      errors.push(
        `AOI exceeds the ${ds.label} per-request limit (${Math.round(ds.maxAreaKm2).toLocaleString()} km²).`
      );
    }
    if (totalPx > TOTAL_FETCH_PIXELS) {
      const okKm2 = Math.round((TOTAL_FETCH_PIXELS * ds.resM * ds.resM) / 1e6);
      errors.push(
        `~${Math.round(totalPx / 1e6)} Mpx at ${ds.resM} m is too much for the browser — keep the AOI under ~${okKm2.toLocaleString()} km², or switch to a coarser dataset.`
      );
    } else {
      const perReqKm2 = Math.min(ds.maxAreaKm2 * 0.9, (PER_REQUEST_PIXELS * ds.resM * ds.resM) / 1e6);
      const n = subdivideBBox(box, perReqKm2, 0).length;
      infos.push(
        `${ds.label}: ~${Math.max(1, Math.round(totalPx / 1e6))} Mpx in ${n} request${n > 1 ? 's' : ''}.`
      );
      if (n > MAX_SUBREQUESTS) errors.push(`AOI would need ${n} sub-requests (max ${MAX_SUBREQUESTS}).`);
    }
  } else if (sel === 'aws') {
    const plan = planTerrariumTiles(box, p.awsTargetResM, DEFAULT_MAX_TILES);
    infos.push(
      `Terrarium z${plan.z}: ${plan.tileCount} tiles ≈ ${Math.round(plan.resM)} m/px.`
    );
    if (plan.resM > p.awsTargetResM * 1.7) {
      infos.push(`Zoom lowered to respect the ${DEFAULT_MAX_TILES}-tile cap — shrink the AOI for finer detail.`);
    }
  } else {
    infos.push('GeoTIFF is fetched whole, then cropped to the AOI where it overlaps.');
  }

  return { ok: errors.length === 0, areaKm2, infos, errors };
}

// ————— worker manager —————

let worker: Worker | 'broken' | null = null;
let reqSeq = 0;
const pending = new Map<
  number,
  { resolve: (c: CliffCandidate[]) => void; reject: (e: Error) => void }
>();

function getWorker(): Worker | null {
  if (worker === 'broken') return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL('./workers/terrainWorker.ts', import.meta.url), {
      type: 'module'
    });
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok && m.candidates) p.resolve(m.candidates);
      else p.reject(new Error(m.error ?? 'Worker analysis failed.'));
    };
    w.onerror = () => {
      for (const p of pending.values()) p.reject(new Error('worker-crashed'));
      pending.clear();
      try {
        w.terminate();
      } catch {
        /* noop */
      }
      worker = 'broken';
    };
    worker = w;
    return w;
  } catch {
    worker = 'broken';
    return null;
  }
}

async function analyzeGrid(grid: RasterGrid, p: CliffParams): Promise<CliffCandidate[]> {
  const w = getWorker();
  if (!w) return runPipeline(grid, p).candidates;

  const id = ++reqSeq;
  const { data, ...meta } = grid;
  const buffer = (data.buffer as ArrayBuffer).slice(0); // copy: the cached grid keeps its data

  try {
    return await new Promise<CliffCandidate[]>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      const req: WorkerRequest = { id, meta, buffer, params: p };
      w.postMessage(req, [buffer]);
    });
  } catch {
    // Worker unavailable/crashed → transparent main-thread fallback.
    return runPipeline(grid, p).candidates;
  }
}

// ————— run / clear —————

function setProgress(phase: string, message: string, current = 0, total = 0): void {
  progress.set({ running: true, phase, message, current, total });
}

let runSeq = 0;

export function clearResults(): void {
  results.set([]);
  selectedId.set(null);
  overlays.set([]);
  contours.set(null);
  clearGrids();
}

export async function runSearch(): Promise<void> {
  if (get(progress).running) return;

  const sel = get(providerSel);
  const box = get(aoi);
  const p = get(params);
  const keys = get(apiKeys);
  const st = get(settings);
  const runId = ++runSeq;

  clearResults();

  try {
    // — resolve effective provider (OpenTopo → AWS fallback without a key) —
    let effective: ProviderSelection = sel;
    if (sel === 'opentopo' && !keys.openTopo.trim()) {
      if (st.allowAwsFallback) {
        pushToast('info', 'No OpenTopography key — falling back to AWS Terrain Tiles.');
        effective = 'aws';
      } else {
        throw new Error('OpenTopography needs an API key (Manage API keys), or enable the AWS fallback in Settings.');
      }
    }
    if (effective !== 'custom' && !box) throw new Error('Draw or enter an AOI first.');
    if (effective === 'custom' && !get(customUrl).trim()) throw new Error('Enter a GeoTIFF URL first.');

    const plan = previewPlan(effective, box, get(otDatasetId), p);
    if (!plan.ok) throw new Error(plan.errors[0]);

    // — fetch rasters —
    const grids: RasterGrid[] = [];
    setProgress('fetch', 'Contacting elevation source…');

    if (effective === 'opentopo') {
      const ds = getOpenTopoDataset(get(otDatasetId));
      const provider = getOpenTopoProvider(ds.id);
      const perReqKm2 = Math.min(ds.maxAreaKm2 * 0.9, (PER_REQUEST_PIXELS * ds.resM * ds.resM) / 1e6);
      // Small overlap so relief windows don't see seams between sub-rasters.
      const overlapDeg = (p.kernel * ds.resM * 2) / 111320;
      const boxes = subdivideBBox(box as BBox, perReqKm2, overlapDeg);
      for (let i = 0; i < boxes.length; i++) {
        setProgress('fetch', `Fetching ${ds.label} — part ${i + 1}/${boxes.length}…`, i, boxes.length);
        const grid = await provider.fetchRaster(boxes[i], {
          apiKey: keys.openTopo.trim(),
          onProgress: (m) => setProgress('fetch', m, i, boxes.length)
        });
        grid.id = `run${runId}-ot${i}`;
        grids.push(grid);
      }
    } else if (effective === 'aws') {
      const grid = await awsTerrainTilesProvider.fetchRaster(box as BBox, {
        targetResM: p.awsTargetResM,
        maxTiles: DEFAULT_MAX_TILES,
        onProgress: (m, f) =>
          setProgress('fetch', m, Math.round((f ?? 0) * 100), 100)
      });
      grid.id = `run${runId}-aws0`;
      grids.push(grid);
    } else {
      const grid = await customGeoTiffProvider.fetchRaster(box as BBox, {
        url: get(customUrl).trim(),
        onProgress: (m) => setProgress('fetch', m)
      });
      grid.id = `run${runId}-tif0`;
      if (!box) {
        aoi.set(grid.bbox);
        mapCommand.set({ type: 'fit', bbox: grid.bbox });
      }
      grids.push(grid);
    }

    // — analysis-size guard —
    for (let i = 0; i < grids.length; i++) {
      const px = grids[i].width * grids[i].height;
      if (px > MAX_ANALYSIS_PIXELS) {
        const factor = Math.ceil(Math.sqrt(px / MAX_ANALYSIS_PIXELS));
        grids[i] = downsampleGrid(grids[i], factor);
        pushToast(
          'warn',
          `Raster downsampled ×${factor} to ~${Math.round(grids[i].xResM)} m for in-browser analysis.`
        );
      }
      cacheGrid(grids[i]);
    }

    // — analyze —
    const all: CliffCandidate[] = [];
    for (let i = 0; i < grids.length; i++) {
      setProgress('analyze', `Analyzing terrain ${i + 1}/${grids.length}…`, i, grids.length);
      const cands = await analyzeGrid(grids[i], p);
      all.push(...cands);
    }

    // — overlays & contours —
    setProgress('render', 'Rendering hillshade & contours…');
    buildVisuals(grids);

    // — merge, rank, publish —
    const merged = mergeAndRank(all, Math.min(500, Math.max(1, p.maxResults)));
    results.set(merged);
    if (box) mapCommand.set({ type: 'fit', bbox: box });

    if (merged.length === 0) {
      pushToast(
        'info',
        'No candidates at these thresholds. Try lowering min slope (DEMs smooth cliffs) or min height.'
      );
    } else {
      pushToast('ok', `${merged.length} cliff candidate${merged.length > 1 ? 's' : ''} found.`);
    }
  } catch (e: any) {
    pushToast('error', String(e?.message ?? e));
  } finally {
    progress.set({ running: false, phase: '', message: '', current: 0, total: 0 });
  }
}

function buildVisuals(grids: RasterGrid[]): void {
  const imgs: OverlayImage[] = [];
  const segs: ContourSegments = [];
  let intervalM = 0;

  for (const grid of grids) {
    let dg = grid;
    const px = grid.width * grid.height;
    if (px > DISPLAY_MAX_PIXELS) {
      dg = downsampleGrid(grid, Math.ceil(Math.sqrt(px / DISPLAY_MAX_PIXELS)));
    }
    const bounds: OverlayImage['bounds'] = [
      [dg.bbox.south, dg.bbox.west],
      [dg.bbox.north, dg.bbox.east]
    ];
    try {
      imgs.push({ id: `hs:${grid.id}`, url: rgbaToDataUrl(generateHillshade(dg)), bounds });
      imgs.push({ id: `cr:${grid.id}`, url: rgbaToDataUrl(generateShadedRelief(dg)), bounds });
    } catch {
      /* overlay generation is best-effort */
    }
    if (segs.length < MAX_CONTOUR_SEGMENTS) {
      const c = approximateContours(dg, { maxSegments: MAX_CONTOUR_SEGMENTS - segs.length });
      if (!intervalM) intervalM = c.intervalM;
      segs.push(...c.segments);
    }
  }

  overlays.set(imgs);
  contours.set(segs.length ? { segments: segs, intervalM } : null);
}
