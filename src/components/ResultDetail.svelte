<script lang="ts">
  import { get } from 'svelte/store';
  import { apiKeys, getGrid, mapCommand, pushToast, results, selectedId } from '../lib/state';
  import { extractProfile } from '../lib/terrainAnalysis';
  import { bboxDiagonalM, expandBBox } from '../lib/tiling';
  import { sampleGooglePath } from '../lib/providers/GoogleElevationProvider';
  import { FEATURE_LABELS, type CliffCandidate, type ProfileSample } from '../lib/types';
  import {
    clamp,
    compassFromAzimuth,
    fmtArea,
    fmtDeg,
    fmtLatLon,
    fmtM,
    fmtNum,
    fmtPct
  } from '../lib/format';

  const W = 340;
  const H = 150;
  const PAD = { l: 42, r: 10, t: 12, b: 22 };
  const SAMPLES = 64;

  let lastId: string | null = null;
  let googleZ: number[] | null = null;
  let gState: 'idle' | 'loading' | 'done' | 'error' = 'idle';

  $: cand = $results.find((r) => r.id === $selectedId) ?? null;

  $: if ((cand?.id ?? null) !== lastId) {
    lastId = cand?.id ?? null;
    googleZ = null;
    gState = 'idle';
  }

  interface Profile {
    samples: ProfileSample[];
    lengthM: number;
  }

  function computeProfile(c: CliffCandidate): Profile | null {
    const grid = getGrid(c.tileId);
    if (!grid) return null;
    const lengthM = clamp(2.2 * bboxDiagonalM(c.bbox), 240, 4000);
    return { samples: extractProfile(grid, c, { lengthM, samples: SAMPLES }), lengthM };
  }

  $: profile = cand ? computeProfile(cand) : null;

  // — scales & paths —
  function zRange(p: Profile, g: number[] | null): { min: number; max: number } {
    let mn = Infinity;
    let mx = -Infinity;
    for (const s of p.samples) {
      if (s.z !== null) {
        if (s.z < mn) mn = s.z;
        if (s.z > mx) mx = s.z;
      }
    }
    if (g) for (const z of g) {
      if (z < mn) mn = z;
      if (z > mx) mx = z;
    }
    if (!(mx > mn)) return { min: 0, max: 1 };
    const pad = (mx - mn) * 0.07;
    return { min: mn - pad, max: mx + pad };
  }

  function xAt(i: number, n: number): number {
    return PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
  }
  function yAt(z: number, r: { min: number; max: number }): number {
    return PAD.t + (1 - (z - r.min) / (r.max - r.min)) * (H - PAD.t - PAD.b);
  }

  function demPath(p: Profile, r: { min: number; max: number }): string {
    let d = '';
    let pen = false;
    p.samples.forEach((s, i) => {
      if (s.z === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${xAt(i, p.samples.length).toFixed(1)},${yAt(s.z, r).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  function googlePath(g: number[], n: number, r: { min: number; max: number }): string {
    return g
      .map((z, i) => `${i ? 'L' : 'M'}${xAt(i, n).toFixed(1)},${yAt(z, r).toFixed(1)}`)
      .join('');
  }

  $: range = profile ? zRange(profile, googleZ) : { min: 0, max: 1 };

  function zoomToExtent(): void {
    if (cand) mapCommand.set({ type: 'fit', bbox: expandBBox(cand.bbox, 0.6) });
  }

  async function sampleGoogle(): Promise<void> {
    if (!cand || !profile) return;
    const key = get(apiKeys).google.trim();
    if (!key) {
      pushToast('warn', 'Add a Google Maps API key first (Manage API keys). Requests are billed.');
      return;
    }
    gState = 'loading';
    try {
      const first = profile.samples[0];
      const last = profile.samples[profile.samples.length - 1];
      googleZ = await sampleGooglePath(
        { lat: first.lat, lon: first.lon },
        { lat: last.lat, lon: last.lon },
        SAMPLES,
        key
      );
      gState = 'done';
    } catch (e: any) {
      gState = 'error';
      pushToast('error', String(e?.message ?? e));
    }
  }
</script>

<section class="panel wrap">
  <div class="head">
    <div class="eyebrow"><span class="tick">▸</span> Candidate detail</div>
  </div>

  {#if !cand}
    <p class="hint empty">Select a marker or a list row to inspect it.</p>
  {:else}
    <div class="body">
      <div class="title">
        <h3>#{cand.rank} — {FEATURE_LABELS[cand.featureType]}</h3>
        <span class="mono score">score {fmtNum(cand.score)}</span>
      </div>
      <div class="mono coords">{fmtLatLon(cand.lat, cand.lon)}</div>

      <dl class="stats">
        <div><dt>Cliff height (relief)</dt><dd class="mono">{fmtM(cand.heightM)}</dd></div>
        <div><dt>Elevation range</dt><dd class="mono">{fmtM(cand.elevRangeM)}</dd></div>
        <div><dt>Max / mean slope</dt><dd class="mono">{fmtDeg(cand.maxSlopeDeg, 1)} / {fmtDeg(cand.meanSlopeDeg, 1)}</dd></div>
        <div><dt>Extreme-slope share</dt><dd class="mono">{fmtPct(cand.steepFrac)}</dd></div>
        <div><dt>Footprint</dt><dd class="mono">{fmtArea(cand.areaM2)} · {cand.sizePx} px</dd></div>
        <div><dt>Elongation</dt><dd class="mono">{fmtNum(cand.elongation, 1)}×</dd></div>
        <div><dt>Mean TPI</dt><dd class="mono">{fmtM(cand.meanTPI, 1)}</dd></div>
        <div><dt>Max TRI (3×3)</dt><dd class="mono">{fmtNum(cand.maxTRI, 1)}</dd></div>
        <div><dt>Convexity proxy</dt><dd class="mono">{fmtPct(cand.convexity)}</dd></div>
        <div><dt>Face aspect</dt><dd class="mono">{fmtDeg(cand.aspectDeg)} ({compassFromAzimuth(cand.aspectDeg)})</dd></div>
        <div><dt>Source</dt><dd>{cand.datasetLabel} · ~{fmtNum(cand.resM)} m/px</dd></div>
        <div><dt>Tile</dt><dd class="mono">{cand.tileId}</dd></div>
      </dl>

      <div class="eyebrow gap"><span class="tick">▸</span> Profile — across the face ({compassFromAzimuth(cand.aspectDeg)})</div>
      {#if profile}
        <svg viewBox={`0 0 ${W} ${H}`} class="profile" role="img" aria-label="Elevation profile">
          <line x1={PAD.l} y1={PAD.t} x2={PAD.l} y2={H - PAD.b} class="axis" />
          <line x1={PAD.l} y1={H - PAD.b} x2={W - PAD.r} y2={H - PAD.b} class="axis" />
          <text x={PAD.l - 5} y={PAD.t + 8} class="lbl" text-anchor="end">{fmtNum(range.max)} m</text>
          <text x={PAD.l - 5} y={H - PAD.b} class="lbl" text-anchor="end">{fmtNum(range.min)} m</text>
          <text x={PAD.l} y={H - 6} class="lbl">0</text>
          <text x={W - PAD.r} y={H - 6} class="lbl" text-anchor="end">{fmtNum(profile.lengthM)} m</text>
          <path d={demPath(profile, range)} class="dem" />
          {#if googleZ}
            <path d={googlePath(googleZ, SAMPLES, range)} class="google" />
          {/if}
        </svg>
        <div class="legend hint">
          <span><i class="key dem"></i>{cand.datasetLabel}</span>
          {#if googleZ}<span><i class="key google"></i>Google Elevation</span>{/if}
        </div>
      {:else}
        <p class="hint">Source raster no longer cached — re-run the search to draw a profile.</p>
      {/if}

      <div class="actions">
        <button class="btn small" on:click={zoomToExtent}>Zoom to extent</button>
        <button
          class="btn small"
          on:click={sampleGoogle}
          disabled={!profile || gState === 'loading'}
          title="Cross-check the DEM line with the billed Google Elevation API"
        >
          {gState === 'loading' ? 'Sampling…' : 'Sample profile with Google'}
        </button>
      </div>
      {#if gState === 'error'}
        <p class="hint err">Google sampling failed — see the toast for details.</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    min-height: 0;
    max-height: 46%;
  }
  .head {
    padding: 12px 14px 6px;
  }
  .empty {
    padding: 0 14px 14px;
  }
  .body {
    overflow-y: auto;
    padding: 0 14px 14px;
  }
  .title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .title h3 {
    font-size: 14px;
  }
  .score {
    color: var(--gold-strong);
    font-size: 12px;
  }
  .coords {
    color: var(--scree);
    font-size: 11px;
    margin: 2px 0 10px;
  }
  .stats {
    margin: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 12px;
  }
  .stats div {
    background: var(--panel-2);
    border: 1px solid var(--line-soft);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
  }
  .stats dt {
    font-size: 10.5px;
    color: var(--scree);
    letter-spacing: 0.02em;
  }
  .stats dd {
    margin: 2px 0 0;
    font-size: 12px;
  }
  .eyebrow.gap {
    margin-top: 14px;
    margin-bottom: 6px;
  }
  .profile {
    width: 100%;
    height: auto;
    background: var(--panel-2);
    border: 1px solid var(--line-soft);
    border-radius: var(--radius-sm);
  }
  .axis {
    stroke: var(--line);
    stroke-width: 1;
  }
  .lbl {
    fill: var(--scree-dim);
    font-family: var(--font-mono);
    font-size: 9px;
  }
  .dem {
    fill: none;
    stroke: var(--gold);
    stroke-width: 1.6;
  }
  .google {
    fill: none;
    stroke: var(--glacier);
    stroke-width: 1.4;
    stroke-dasharray: 4 3;
  }
  .legend {
    display: flex;
    gap: 14px;
    margin-top: 5px;
  }
  .legend .key {
    display: inline-block;
    width: 14px;
    height: 2px;
    vertical-align: middle;
    margin-right: 5px;
  }
  .legend .key.dem {
    background: var(--gold);
  }
  .legend .key.google {
    background: var(--glacier);
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
  }
  .err {
    color: var(--danger);
    margin-top: 6px;
  }
</style>
