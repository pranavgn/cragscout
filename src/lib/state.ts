// Central Svelte stores. Deliberately no persistence anywhere — API keys and
// everything else live in memory only and vanish on refresh.

import { writable } from 'svelte/store';
import type {
  ApiKeys,
  AppSettings,
  BBox,
  CliffCandidate,
  CliffParams,
  ContourSegments,
  MapCommand,
  OverlayImage,
  ProviderSelection,
  RasterGrid,
  SearchProgress,
  Toast
} from './types';

// ————— keys & provider selection —————

export const apiKeys = writable<ApiKeys>({ openTopo: '', nextzen: '', google: '' });

export const providerSel = writable<ProviderSelection>('opentopo');
export const otDatasetId = writable<string>('NASADEM');
export const customUrl = writable<string>('');

// ————— AOI —————

export const aoi = writable<BBox | null>(null);
export const drawMode = writable<boolean>(false);

// ————— search parameters —————

export const params = writable<CliffParams>({
  minSlopeDeg: 70,
  minHeightM: 30,
  kernel: 5,
  emphasis: { spires: true, escarpments: true, overhangs: false },
  maxResults: 100,
  awsTargetResM: 30
});

// ————— settings —————

export const settings = writable<AppSettings>({
  mapStyle: 'osm',
  showHillshade: true,
  showColorRelief: false,
  showContours: false,
  defaultProvider: 'opentopo',
  allowAwsFallback: true,
  clickElevation: true,
  googleClickCheck: false
});

// ————— run state & results —————

export const progress = writable<SearchProgress>({
  running: false,
  phase: '',
  message: '',
  current: 0,
  total: 0
});

export const results = writable<CliffCandidate[]>([]);
export const selectedId = writable<string | null>(null);

export const overlays = writable<OverlayImage[]>([]);
export const contours = writable<{ segments: ContourSegments; intervalM: number } | null>(null);

// ————— toasts —————

export const toasts = writable<Toast[]>([]);
let toastSeq = 0;

export function pushToast(kind: Toast['kind'], message: string, ttlMs = 6500): void {
  const id = ++toastSeq;
  toasts.update((t) => [...t, { id, kind, message }]);
  setTimeout(() => {
    toasts.update((t) => t.filter((x) => x.id !== id));
  }, ttlMs);
}

// ————— cross-component commands —————

export const mapCommand = writable<MapCommand>(null);

export type ModalName = 'quickstart' | 'settings' | 'keys' | null;
export const modal = writable<ModalName>('quickstart'); // quick start opens on load

// ————— raster cache (module-level; grids are big, keep them out of stores) —————

const gridCache = new Map<string, RasterGrid>();

export function cacheGrid(grid: RasterGrid): void {
  gridCache.set(grid.id, grid);
}

export function getGrid(id: string): RasterGrid | undefined {
  return gridCache.get(id);
}

export function allGrids(): RasterGrid[] {
  return [...gridCache.values()];
}

export function clearGrids(): void {
  gridCache.clear();
}
