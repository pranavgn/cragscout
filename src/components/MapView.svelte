<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import * as L from 'leaflet';
  import {
    allGrids,
    aoi,
    apiKeys,
    contours,
    drawMode,
    mapCommand,
    overlays,
    pushToast,
    results,
    selectedId,
    settings
  } from '../lib/state';
  import {
    boundsOf,
    makeAoiRect,
    makeBaseLayer,
    makeCandidateMarker,
    makeExtentRect
  } from '../lib/mapLayers';
  import { bboxContains } from '../lib/tiling';
  import { sampleAtLatLon } from '../lib/terrainAnalysis';
  import { fetchOpenTopoPointElevation } from '../lib/demApis';
  import { googleElevationProvider } from '../lib/providers/GoogleElevationProvider';
  import { FEATURE_LABELS, type BBox, type CliffCandidate, type MapStyle } from '../lib/types';
  import { fmtDeg, fmtLatLon, fmtM, fmtNum } from '../lib/format';

  let mapEl: HTMLDivElement;
  let map: L.Map | null = null;

  let baseLayer: L.Layer | null = null;
  let lastBaseKey = '';

  let aoiRect: L.Rectangle | null = null;
  let extentRect: L.Rectangle | null = null;
  let markerGroup: L.LayerGroup | null = null;
  let overlayLayers: L.ImageOverlay[] = [];
  let contourGroup: L.LayerGroup | null = null;

  // — drawing state —
  let drawStart: L.LatLng | null = null;
  let tempRect: L.Rectangle | null = null;
  let drawActive = false;
  let lastDrawEnd = 0;

  onMount(() => {
    map = L.map(mapEl, { zoomControl: true, attributionControl: true }).setView([46.5, 9.8], 6);
    markerGroup = L.layerGroup().addTo(map);
    contourGroup = L.layerGroup().addTo(map);
    map.on('click', onMapClick);
  });

  onDestroy(() => {
    unsubCmd();
    if (map) {
      map.off();
      map.remove();
      map = null;
    }
  });

  // — base layer (style or Nextzen key change) —
  function syncBase(style: MapStyle, nextzenKey: string): void {
    if (!map) return;
    const key = `${style}|${style === 'nextzen' ? nextzenKey : ''}`;
    if (key === lastBaseKey) return;
    lastBaseKey = key;
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = makeBaseLayer(style, nextzenKey).addTo(map);
  }
  $: if (map) syncBase($settings.mapStyle, $apiKeys.nextzen);

  // — AOI rectangle —
  function syncAoi(box: BBox | null): void {
    if (!map) return;
    if (aoiRect) {
      map.removeLayer(aoiRect);
      aoiRect = null;
    }
    if (box) aoiRect = makeAoiRect(box).addTo(map);
  }
  $: if (map) syncAoi($aoi);

  // — draw-rectangle mode —
  function onDown(e: L.LeafletMouseEvent): void {
    if (!map) return;
    drawStart = e.latlng;
    tempRect = L.rectangle(L.latLngBounds(e.latlng, e.latlng), {
      color: '#f2c766',
      weight: 1.5,
      dashArray: '4 4',
      fillOpacity: 0.06,
      interactive: false
    }).addTo(map);
  }
  function onMove(e: L.LeafletMouseEvent): void {
    if (drawStart && tempRect) tempRect.setBounds(L.latLngBounds(drawStart, e.latlng));
  }
  function onUp(e: L.LeafletMouseEvent): void {
    if (!map || !drawStart) return;
    const a = drawStart;
    const b = e.latlng;
    cleanupTemp();
    lastDrawEnd = Date.now();
    const box: BBox = {
      west: Math.min(a.lng, b.lng),
      east: Math.max(a.lng, b.lng),
      south: Math.min(a.lat, b.lat),
      north: Math.max(a.lat, b.lat)
    };
    if (box.east - box.west < 0.0008 || box.north - box.south < 0.0008) {
      pushToast('warn', 'Rectangle too small — drag a larger area.');
    } else {
      aoi.set(box);
    }
    drawMode.set(false);
  }
  function cleanupTemp(): void {
    drawStart = null;
    if (tempRect && map) map.removeLayer(tempRect);
    tempRect = null;
  }
  function setDrawing(on: boolean): void {
    if (!map || on === drawActive) return;
    drawActive = on;
    if (on) {
      map.dragging.disable();
      map.on('mousedown', onDown);
      map.on('mousemove', onMove);
      map.on('mouseup', onUp);
    } else {
      map.off('mousedown', onDown);
      map.off('mousemove', onMove);
      map.off('mouseup', onUp);
      map.dragging.enable();
      cleanupTemp();
    }
  }
  $: if (map) setDrawing($drawMode);

  // — DEM overlays (hillshade / shaded color relief) —
  // Note: Leaflet stretches an imageOverlay linearly in projected space, so
  // mercator-native grids (AWS tiles) align exactly, while geographic grids
  // (GeoTIFFs) can warp slightly N–S at high latitude — a documented
  // prototype limitation.
  function syncOverlays(): void {
    if (!map) return;
    for (const l of overlayLayers) map.removeLayer(l);
    overlayLayers = [];
    const st = get(settings);
    for (const o of get(overlays)) {
      const isHs = o.id.startsWith('hs:');
      const isCr = o.id.startsWith('cr:');
      const show = (isCr && st.showColorRelief) || (isHs && st.showHillshade && !st.showColorRelief);
      if (!show) continue;
      overlayLayers.push(
        L.imageOverlay(o.url, o.bounds, { opacity: 0.82, interactive: false }).addTo(map)
      );
    }
  }
  $: if (map) syncOverlays(), $overlays, $settings.showHillshade, $settings.showColorRelief;

  // — contours —
  function syncContours(): void {
    if (!map || !contourGroup) return;
    contourGroup.clearLayers();
    const c = get(contours);
    if (!get(settings).showContours || !c || !c.segments.length) return;
    L.polyline(c.segments as unknown as L.LatLngExpression[][], {
      color: 'rgba(230, 179, 77, 0.5)',
      weight: 1,
      interactive: false
    }).addTo(contourGroup);
  }
  $: if (map) syncContours(), $contours, $settings.showContours;

  // — candidate markers & selected extent —
  function tooltipHtml(c: CliffCandidate): string {
    return (
      `<b>#${c.rank}</b> ${FEATURE_LABELS[c.featureType]}<br>` +
      `score ${fmtNum(c.score)} · ${fmtM(c.heightM)} · ${fmtDeg(c.maxSlopeDeg)} max`
    );
  }
  function syncMarkers(list: CliffCandidate[], sel: string | null): void {
    if (!map || !markerGroup) return;
    markerGroup.clearLayers();
    if (extentRect) {
      map.removeLayer(extentRect);
      extentRect = null;
    }
    for (const c of list) {
      const m = makeCandidateMarker(c, c.id === sel);
      m.bindTooltip(tooltipHtml(c), { className: 'crag-tip', direction: 'top', offset: [0, -8] });
      m.on('click', () => selectedId.set(c.id));
      m.addTo(markerGroup);
      if (c.id === sel) extentRect = makeExtentRect(c.bbox).addTo(map);
    }
  }
  $: if (map) syncMarkers($results, $selectedId);

  // — commands from other components —
  const unsubCmd = mapCommand.subscribe((cmd) => {
    if (!cmd || !map) return;
    if (cmd.type === 'fit') map.fitBounds(boundsOf(cmd.bbox), { padding: [26, 26] });
    else map.flyTo([cmd.lat, cmd.lon], cmd.zoom ?? 13);
    mapCommand.set(null);
  });

  // — click → elevation popup —
  async function onMapClick(e: L.LeafletMouseEvent): Promise<void> {
    if (!map) return;
    if (!get(settings).clickElevation) return;
    if (get(drawMode) || Date.now() - lastDrawEnd < 400) return;

    const lat = e.latlng.lat;
    const lon = e.latlng.lng;
    const keys = get(apiKeys);
    const lines: string[] = [fmtLatLon(lat, lon)];
    const popup = L.popup({ closeButton: true })
      .setLatLng(e.latlng)
      .setContent(lines.join('<br>') + '<br>sampling…')
      .openOn(map);

    let got = false;
    for (const g of allGrids()) {
      if (!bboxContains(g.bbox, lat, lon)) continue;
      const z = sampleAtLatLon(g, lat, lon);
      if (Number.isFinite(z)) {
        lines.push(`${g.datasetLabel}: ${fmtM(z, 1)}`);
        got = true;
        break;
      }
    }
    if (!got && keys.openTopo.trim()) {
      const z = await fetchOpenTopoPointElevation(lat, lon, keys.openTopo.trim());
      lines.push(z === null ? 'OpenTopography: no data' : `OpenTopography: ${fmtM(z, 1)}`);
      got = z !== null;
    }
    if (!got && lines.length === 1) lines.push('No DEM loaded here — run a search first.');

    if (get(settings).googleClickCheck && keys.google.trim()) {
      try {
        const [z] = await googleElevationProvider.samplePoints([{ lat, lon }], {
          apiKey: keys.google.trim()
        });
        lines.push(`Google: ${fmtM(z, 1)}`);
      } catch {
        lines.push('Google: unavailable');
      }
    }
    popup.setContent(lines.join('<br>'));
  }
</script>

<div class="map-wrap" class:map-drawing={$drawMode}>
  <div class="map" bind:this={mapEl}></div>
  {#if $drawMode}
    <div class="draw-hint mono">Drag a rectangle to set the AOI · Esc cancels</div>
  {/if}
</div>

<style>
  .map-wrap {
    position: relative;
    height: 100%;
    min-height: 320px;
    border: 1px solid var(--line-soft);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .map {
    position: absolute;
    inset: 0;
  }
  .draw-hint {
    position: absolute;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1000;
    background: var(--panel-2);
    border: 1px solid var(--gold-dim);
    color: var(--gold-strong);
    font-size: 11px;
    padding: 4px 10px;
    border-radius: 999px;
    pointer-events: none;
  }
</style>
