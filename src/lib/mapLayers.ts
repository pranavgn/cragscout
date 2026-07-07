// Leaflet layer factories and DOM-side raster helpers. This is the only
// analysis-adjacent module that touches Leaflet/canvas, keeping everything
// in terrainAnalysis/visualization worker-safe.

import * as L from 'leaflet';
import type { BBox, CliffCandidate, MapStyle, RGBAImage } from './types';
import { scoreToColor } from './format';

export const TRANSPARENT_PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function makeBaseLayer(style: MapStyle, nextzenKey: string): L.Layer {
  if (style === 'opentopo') {
    return L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
      attribution: `${OSM_ATTR}, SRTM | map style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`
    });
  }
  if (style === 'nextzen') {
    // Prototype-grade Nextzen "style": we point a raster tileLayer at the
    // Tilezen vector endpoint purely to exercise the keyed URL. Browsers
    // can't paint .mvt protobuf as images, so tiles fall back to a
    // transparent error tile over an OSM base. A real integration would use
    // a vector-tile renderer plugin — out of scope here by design.
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: `${OSM_ATTR} | vector tiles &copy; <a href="https://www.nextzen.org/">Nextzen</a> / Tilezen`
    });
    const mvt = L.tileLayer(
      `https://tile.nextzen.org/tilezen/vector/v1/all/{z}/{x}/{y}.mvt?api_key=${encodeURIComponent(nextzenKey)}`,
      { maxZoom: 16, errorTileUrl: TRANSPARENT_PX, opacity: 0.9 }
    );
    return L.layerGroup([osm, mvt]);
  }
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: OSM_ATTR
  });
}

export function rgbaToDataUrl(img: RGBAImage): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.pixels), img.width, img.height), 0, 0);
  return canvas.toDataURL('image/png');
}

export function boundsOf(b: BBox): L.LatLngBoundsExpression {
  return [
    [b.south, b.west],
    [b.north, b.east]
  ];
}

export function makeAoiRect(b: BBox): L.Rectangle {
  return L.rectangle(boundsOf(b), {
    color: '#e6b34d',
    weight: 1.5,
    dashArray: '6 5',
    fill: true,
    fillColor: '#e6b34d',
    fillOpacity: 0.04,
    interactive: false
  });
}

export function makeExtentRect(b: BBox): L.Rectangle {
  return L.rectangle(boundsOf(b), {
    color: '#f2c766',
    weight: 1.25,
    dashArray: '2 4',
    fill: false,
    interactive: false
  });
}

export function makeCandidateMarker(c: CliffCandidate, selected: boolean): L.CircleMarker {
  return L.circleMarker([c.lat, c.lon], {
    radius: selected ? 9 : 6,
    color: selected ? '#f2c766' : '#0f1318',
    weight: selected ? 2.5 : 1.25,
    fillColor: scoreToColor(c.score),
    fillOpacity: 0.9
  });
}
