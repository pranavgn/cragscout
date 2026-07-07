// User-supplied GeoTIFF URL provider — bring your own DEM (a Copernicus
// COG tile, an institutional DEM, anything served with CORS enabled).
// EPSG:4326 georeferencing is assumed for this prototype.

import type { BBox, ProviderFetchOptions, RasterElevationProvider, RasterGrid } from '../types';
import { fetchGeoTiffFromUrl, parseGeoTiffToGrid } from '../demApis';
import { bboxIntersection, cropGridToBBox } from '../tiling';

export const customGeoTiffProvider: RasterElevationProvider = {
  id: 'custom-geotiff',
  label: 'Custom GeoTIFF URL',
  constraints: {
    notes:
      'No tiling — the file is fetched whole, so keep extents reasonable. Geographic (EPSG:4326) georeferencing assumed.'
  },

  async fetchRaster(bbox: BBox, options: ProviderFetchOptions): Promise<RasterGrid> {
    if (!options.url) throw new Error('Enter a GeoTIFF URL first.');
    options.onProgress?.('Fetching GeoTIFF…');
    const buf = await fetchGeoTiffFromUrl(options.url, options.signal);
    options.onProgress?.('Decoding GeoTIFF…');
    const grid = await parseGeoTiffToGrid(buf, {
      providerId: 'custom-geotiff',
      datasetLabel: 'Custom GeoTIFF'
    });

    if (bbox) {
      if (!bboxIntersection(grid.bbox, bbox)) {
        throw new Error('The GeoTIFF does not intersect the current AOI.');
      }
      const cropped = cropGridToBBox(grid, bbox);
      if (cropped) return cropped;
    }
    return grid;
  }
};
