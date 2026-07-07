// OpenTopography raster DEM provider — the primary global source.
// One provider instance per dataset so per-dataset constraints surface
// through the common RasterElevationProvider interface.

import type { BBox, ProviderFetchOptions, RasterElevationProvider, RasterGrid } from '../types';
import { fetchOpenTopoRaster, type OpenTopoRequestSpec } from '../demApis';

export interface OpenTopoDataset extends OpenTopoRequestSpec {
  id: string;
  resM: number;
  coverage: string;
  maxAreaKm2: number;
  notes: string;
}

export const OPEN_TOPO_DATASETS: OpenTopoDataset[] = [
  {
    id: 'NASADEM',
    endpoint: 'globaldem',
    dataset: 'NASADEM',
    label: 'NASADEM 30 m (global)',
    resM: 30,
    coverage: 'Global, 60°N–56°S',
    maxAreaKm2: 450000,
    notes: 'Reprocessed SRTM; good general-purpose global baseline.'
  },
  {
    id: 'COP30',
    endpoint: 'globaldem',
    dataset: 'COP30',
    label: 'Copernicus GLO-30 (30 m DSM)',
    resM: 30,
    coverage: 'Global',
    maxAreaKm2: 450000,
    notes: 'Modern DSM; often the cleanest 30 m surface for cliffs.'
  },
  {
    id: 'COP90',
    endpoint: 'globaldem',
    dataset: 'COP90',
    label: 'Copernicus GLO-90 (90 m DSM)',
    resM: 90,
    coverage: 'Global',
    maxAreaKm2: 4050000,
    notes: 'Coarse reconnaissance over very large regions.'
  },
  {
    id: 'AW3D30',
    endpoint: 'globaldem',
    dataset: 'AW3D30',
    label: 'ALOS AW3D30 (30 m DSM)',
    resM: 30,
    coverage: 'Global',
    maxAreaKm2: 450000,
    notes: 'Optical-stereo DSM; useful cross-check against SRTM lineage.'
  },
  {
    id: 'SRTMGL1',
    endpoint: 'globaldem',
    dataset: 'SRTMGL1',
    label: 'SRTM GL1 30 m',
    resM: 30,
    coverage: 'Global, 60°N–56°S',
    maxAreaKm2: 450000,
    notes: 'Classic radar DEM; voids possible on steep north walls.'
  },
  {
    id: 'SRTMGL3',
    endpoint: 'globaldem',
    dataset: 'SRTMGL3',
    label: 'SRTM GL3 90 m',
    resM: 90,
    coverage: 'Global, 60°N–56°S',
    maxAreaKm2: 4050000,
    notes: 'Fast wide-area scans; expect only the biggest walls.'
  },
  {
    id: 'USGS30m',
    endpoint: 'usgsdem',
    dataset: 'USGS30m',
    label: 'USGS 3DEP 30 m (US only)',
    resM: 30,
    coverage: 'United States',
    maxAreaKm2: 450000,
    notes: 'US-only lidar-derived surface via /usgsdem.'
  }
];

export function getOpenTopoDataset(id: string): OpenTopoDataset {
  const ds = OPEN_TOPO_DATASETS.find((d) => d.id === id);
  if (!ds) throw new Error(`Unknown OpenTopography dataset: ${id}`);
  return ds;
}

export function getOpenTopoProvider(datasetId: string): RasterElevationProvider {
  const ds = getOpenTopoDataset(datasetId);
  return {
    id: `opentopo:${ds.id}`,
    label: `OpenTopography — ${ds.label}`,
    constraints: {
      maxAreaKm2: ds.maxAreaKm2,
      approxResolutionMeters: ds.resM,
      notes: ds.notes
    },
    async fetchRaster(bbox: BBox, options: ProviderFetchOptions): Promise<RasterGrid> {
      if (!options.apiKey) {
        throw new Error('OpenTopography requires an API key (Manage API keys).');
      }
      options.onProgress?.(`Requesting ${ds.label}…`);
      return fetchOpenTopoRaster(bbox, ds, options.apiKey, options.signal);
    }
  };
}
