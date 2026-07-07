// ————————————————————————————————————————————————————————————
// Shared types for CragScout. Everything here is plain data so it can
// cross the Web Worker boundary via structured clone.
// ————————————————————————————————————————————————————————————

export interface LatLon {
  lat: number;
  lon: number;
}

export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type GridProjection = 'geographic' | 'mercator';

/**
 * A decoded elevation raster plus enough georeferencing to map pixels to
 * lat/lon in either a geographic (EPSG:4326, lat-linear rows) or Web
 * Mercator (slippy-tile, mercator-linear rows) layout.
 */
export interface RasterGrid {
  id: string;
  width: number;
  height: number;
  /** Row-major elevations in meters; voids are NaN. */
  data: Float32Array;
  bbox: BBox;
  projection: GridProjection;
  /** Approximate meters per pixel at grid center. */
  xResM: number;
  yResM: number;
  /** Mercator grids only: slippy zoom + global pixel origin of cell (0,0). */
  zoom?: number;
  mercOriginPx?: { x: number; y: number };
  /** Native-zoom pixels per grid cell (grows when downsampled). */
  pxScale?: number;
  providerId: string;
  datasetLabel: string;
}

export interface ProviderFetchOptions {
  apiKey?: string;
  datasetId?: string;
  url?: string;
  /** Desired ground resolution for tile-pyramid providers. */
  targetResM?: number;
  maxTiles?: number;
  signal?: AbortSignal;
  onProgress?: (message: string, fraction?: number) => void;
}

export interface ProviderConstraints {
  maxAreaKm2?: number;
  approxResolutionMeters?: number;
  notes?: string;
}

/** Raster DEM source: OpenTopography, AWS Terrarium tiles, custom GeoTIFF. */
export interface RasterElevationProvider {
  id: string;
  label: string;
  constraints: ProviderConstraints;
  fetchRaster(bbox: BBox, options: ProviderFetchOptions): Promise<RasterGrid>;
}

/** Point/path source: Google Maps Elevation (profiles & spot checks only). */
export interface PointElevationProvider {
  id: string;
  label: string;
  samplePoints(points: LatLon[], options: ProviderFetchOptions): Promise<number[]>;
}

// ————— search parameters —————

export type KernelSize = 3 | 5 | 9;

export interface EmphasisToggles {
  spires: boolean;
  escarpments: boolean;
  overhangs: boolean;
}

export interface CliffParams {
  minSlopeDeg: number;
  minHeightM: number;
  kernel: KernelSize;
  emphasis: EmphasisToggles;
  maxResults: number;
  /** AWS Terrarium only: target ground resolution. */
  awsTargetResM: number;
}

export type FeatureType = 'spire' | 'escarpment' | 'wall' | 'overhang-suspect';

export const FEATURE_LABELS: Record<FeatureType, string> = {
  spire: 'Spire / tower',
  escarpment: 'Escarpment / band',
  wall: 'Steep wall',
  'overhang-suspect': 'Overhang-suspect'
};

export interface CliffCandidate {
  id: string;
  rank: number;
  tileId: string;
  lat: number;
  lon: number;
  bbox: BBox;
  /** Best local relief estimate — treated as cliff height. */
  heightM: number;
  elevRangeM: number;
  maxSlopeDeg: number;
  meanSlopeDeg: number;
  /** Fraction of component pixels at extreme (≥85°-class) slope. */
  steepFrac: number;
  areaM2: number;
  sizePx: number;
  elongation: number;
  meanTPI: number;
  maxTRI: number;
  /** 0–1 heuristic convexity proxy from curvature (overhang likelihood). */
  convexity: number;
  /** Mean downslope azimuth (° from N), used for profile direction. */
  aspectDeg: number;
  featureType: FeatureType;
  /** 0–100 composite score. */
  score: number;
  providerId: string;
  datasetLabel: string;
  resM: number;
}

export interface ProfileSample {
  /** Distance along the line from its start, meters. */
  d: number;
  /** Elevation in meters, or null over voids. */
  z: number | null;
  lat: number;
  lon: number;
}

// ————— visualization —————

export interface RGBAImage {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

export interface OverlayImage {
  id: string;
  url: string; // data: URL
  bounds: [[number, number], [number, number]]; // [[south, west], [north, east]]
}

/** Flat list of short polylines (marching-squares output), as [lat, lng]. */
export type ContourSegments = Array<Array<[number, number]>>;

// ————— app-level —————

export type ProviderSelection = 'opentopo' | 'aws' | 'custom';
export type MapStyle = 'osm' | 'opentopo' | 'nextzen';

export interface ApiKeys {
  openTopo: string;
  nextzen: string;
  google: string;
}

export interface AppSettings {
  mapStyle: MapStyle;
  showHillshade: boolean;
  showColorRelief: boolean;
  showContours: boolean;
  defaultProvider: ProviderSelection;
  allowAwsFallback: boolean;
  clickElevation: boolean;
  googleClickCheck: boolean;
}

export interface SearchProgress {
  running: boolean;
  phase: string;
  message: string;
  current: number;
  total: number;
}

export interface Toast {
  id: number;
  kind: 'info' | 'ok' | 'warn' | 'error';
  message: string;
}

export type MapCommand =
  | { type: 'fit'; bbox: BBox }
  | { type: 'flyTo'; lat: number; lon: number; zoom?: number }
  | null;

// ————— worker protocol —————

export type GridMeta = Omit<RasterGrid, 'data'>;

export interface WorkerRequest {
  id: number;
  meta: GridMeta;
  buffer: ArrayBuffer;
  params: CliffParams;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  candidates?: CliffCandidate[];
  error?: string;
}
