<script lang="ts">
  import { get } from 'svelte/store';
  import {
    aoi,
    apiKeys,
    customUrl,
    drawMode,
    mapCommand,
    modal,
    otDatasetId,
    params,
    progress,
    providerSel,
    pushToast
  } from '../lib/state';
  import { OPEN_TOPO_DATASETS, getOpenTopoDataset } from '../lib/providers/OpenTopoProvider';
  import { previewPlan } from '../lib/searchController';
  import { runSearch, clearResults } from '../lib/searchController';
  import { bboxAreaKm2 } from '../lib/tiling';
  import { fmtKm2, fmtNum } from '../lib/format';
  import type { KernelSize } from '../lib/types';

  const KERNELS: KernelSize[] = [3, 5, 9];

  let aoiTab: 'draw' | 'manual' = 'draw';
  let mN = '';
  let mS = '';
  let mE = '';
  let mW = '';

  function openManual(): void {
    aoiTab = 'manual';
    const a = get(aoi);
    if (a) {
      mN = a.north.toFixed(4);
      mS = a.south.toFixed(4);
      mE = a.east.toFixed(4);
      mW = a.west.toFixed(4);
    }
  }

  function applyManual(): void {
    const n = parseFloat(mN);
    const s = parseFloat(mS);
    const e = parseFloat(mE);
    const w = parseFloat(mW);
    if (![n, s, e, w].every(Number.isFinite)) {
      pushToast('warn', 'All four bounds are needed (decimal degrees).');
      return;
    }
    if (n <= s || e <= w || Math.abs(n) > 90 || Math.abs(s) > 90 || Math.abs(e) > 180 || Math.abs(w) > 180) {
      pushToast('warn', 'Check bounds: north > south, east > west, within ±90/±180.');
      return;
    }
    const box = { north: n, south: s, east: e, west: w };
    aoi.set(box);
    drawMode.set(false);
    mapCommand.set({ type: 'fit', bbox: box });
  }

  function clearAoi(): void {
    aoi.set(null);
    drawMode.set(false);
  }

  function clampMaxResults(): void {
    params.update((p) => ({
      ...p,
      maxResults: Math.max(1, Math.min(500, Math.round(p.maxResults || 100)))
    }));
  }

  $: ds = getOpenTopoDataset($otDatasetId);
  $: plan = previewPlan($providerSel, $aoi, $otDatasetId, $params);
  $: areaTxt = $aoi ? fmtKm2(bboxAreaKm2($aoi)) : '—';
  $: resEst =
    $providerSel === 'opentopo' ? ds.resM : $providerSel === 'aws' ? $params.awsTargetResM : null;
  $: kernelHint = resEst
    ? `≈ ${fmtNum($params.kernel * resEst)} m relief window`
    : 'relief window in source pixels';
  $: canRun =
    !$progress.running && plan.ok && ($providerSel !== 'custom' || $customUrl.trim().length > 0);
</script>

<section class="panel wrap">
  <div class="scroll">
    <!-- ————— source ————— -->
    <div class="eyebrow"><span class="tick">▸</span> Elevation source</div>
    <div class="group" role="radiogroup" aria-label="Elevation source">
      <label class="check">
        <input type="radio" bind:group={$providerSel} value="opentopo" />
        OpenTopography <span class="sub">(global DEMs, key required)</span>
      </label>
      <label class="check">
        <input type="radio" bind:group={$providerSel} value="aws" />
        AWS Terrain Tiles <span class="sub">(Terrarium, no key)</span>
      </label>
      <label class="check">
        <input type="radio" bind:group={$providerSel} value="custom" />
        Custom GeoTIFF URL
      </label>
    </div>

    {#if $providerSel === 'opentopo'}
      <label class="field">
        <span>Dataset</span>
        <select bind:value={$otDatasetId}>
          {#each OPEN_TOPO_DATASETS as d}
            <option value={d.id}>{d.label}</option>
          {/each}
        </select>
      </label>
      <p class="hint">
        {ds.resM} m · {ds.coverage} · ≤ {fmtNum(ds.maxAreaKm2)} km² per request. {ds.notes}
      </p>
      {#if !$apiKeys.openTopo.trim()}
        <p class="hint warn-line">
          No OpenTopography key set —
          <button class="linklike" on:click={() => modal.set('keys')}>add one</button>
          (or the search falls back to AWS tiles if enabled in Settings).
        </p>
      {/if}
    {:else if $providerSel === 'aws'}
      <label class="field">
        <span>Target resolution</span>
        <select bind:value={$params.awsTargetResM}>
          <option value={10}>~10 m (small AOIs)</option>
          <option value={30}>~30 m (default)</option>
          <option value={90}>~90 m (wide scans)</option>
        </select>
      </label>
      <p class="hint">
        Open data, no key. Zoom is auto-picked and capped by tile count; very large AOIs load
        coarser than requested.
      </p>
    {:else}
      <label class="field">
        <span>GeoTIFF URL (https, CORS-enabled)</span>
        <input type="url" bind:value={$customUrl} placeholder="https://…/dem_cog.tif" />
      </label>
      <p class="hint">EPSG:4326 georeferencing assumed. The file is fetched whole and cropped to the AOI.</p>
    {/if}

    <!-- ————— AOI ————— -->
    <div class="eyebrow gap"><span class="tick">▸</span> Area of interest</div>
    <div class="seg" role="tablist">
      <button
        class:active={aoiTab === 'draw'}
        role="tab"
        aria-selected={aoiTab === 'draw'}
        on:click={() => (aoiTab = 'draw')}>Draw on map</button
      >
      <button
        class:active={aoiTab === 'manual'}
        role="tab"
        aria-selected={aoiTab === 'manual'}
        on:click={openManual}>Manual bounds</button
      >
    </div>

    {#if aoiTab === 'draw'}
      <div class="row gap-sm">
        <button
          class="btn small"
          class:primary={$drawMode}
          on:click={() => drawMode.update((d) => !d)}
        >
          {$drawMode ? 'Drawing… (drag on map)' : 'Draw rectangle'}
        </button>
        <button class="btn small ghost" on:click={clearAoi} disabled={!$aoi}>Clear AOI</button>
      </div>
    {:else}
      <div class="bounds">
        <label class="field"><span>North</span><input type="number" step="0.0001" bind:value={mN} /></label>
        <label class="field"><span>South</span><input type="number" step="0.0001" bind:value={mS} /></label>
        <label class="field"><span>West</span><input type="number" step="0.0001" bind:value={mW} /></label>
        <label class="field"><span>East</span><input type="number" step="0.0001" bind:value={mE} /></label>
      </div>
      <div class="row gap-sm">
        <button class="btn small" on:click={applyManual}>Apply bounds</button>
        <button class="btn small ghost" on:click={clearAoi} disabled={!$aoi}>Clear</button>
      </div>
    {/if}

    <div class="card aoi-info">
      {#if $aoi}
        <div class="mono">
          {$aoi.south.toFixed(4)}…{$aoi.north.toFixed(4)} N · {$aoi.west.toFixed(4)}…{$aoi.east.toFixed(4)} E
        </div>
        <div class="mono">{areaTxt}</div>
      {:else}
        <div class="hint dim">No AOI yet.</div>
      {/if}
      {#each plan.infos as msg}
        <div class="hint">{msg}</div>
      {/each}
      {#each plan.errors as msg}
        <div class="hint err-line">{msg}</div>
      {/each}
    </div>

    <!-- ————— detection parameters ————— -->
    <div class="eyebrow gap"><span class="tick">▸</span> Cliff detection</div>

    <label class="field">
      <span>Min slope — <b class="mono">{$params.minSlopeDeg}°</b></span>
      <input type="range" min="40" max="89" step="1" bind:value={$params.minSlopeDeg} />
    </label>

    <label class="field">
      <span>Min cliff height (local relief, m)</span>
      <input type="number" min="5" max="500" step="5" bind:value={$params.minHeightM} />
    </label>

    <label class="field">
      <span>Analysis window — <span class="mono">{kernelHint}</span></span>
      <select bind:value={$params.kernel}>
        {#each KERNELS as k}
          <option value={k}>{k} × {k} px</option>
        {/each}
      </select>
    </label>

    <div class="group">
      <span class="hint">Emphasize</span>
      <label class="check"><input type="checkbox" bind:checked={$params.emphasis.spires} /> Spires &amp; towers</label>
      <label class="check"><input type="checkbox" bind:checked={$params.emphasis.escarpments} /> Long escarpments</label>
      <label class="check">
        <input type="checkbox" bind:checked={$params.emphasis.overhangs} />
        Overhang-suspect <span class="sub">(steepness + convexity proxy)</span>
      </label>
    </div>

    <label class="field">
      <span>Max results (≤ 500)</span>
      <input type="number" min="1" max="500" bind:value={$params.maxResults} on:change={clampMaxResults} />
    </label>
  </div>

  <div class="actions">
    {#if $progress.running}
      <div class="hint run-msg mono">{$progress.message}</div>
    {/if}
    <div class="row">
      <button class="btn primary grow" on:click={runSearch} disabled={!canRun}>
        {$progress.running ? 'Searching…' : 'Run search'}
      </button>
      <button class="btn ghost" on:click={clearResults} disabled={$progress.running}>Clear</button>
    </div>
    <button class="linklike" on:click={() => modal.set('quickstart')}>Quick start guide</button>
  </div>
</section>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px;
  }
  .actions {
    border-top: 1px solid var(--line-soft);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .group {
    margin: 8px 0 10px;
  }
  .eyebrow.gap {
    margin-top: 16px;
  }
  .eyebrow {
    margin-bottom: 8px;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .row.gap-sm {
    margin: 8px 0;
  }
  .grow {
    flex: 1;
  }
  .seg {
    margin-bottom: 8px;
  }
  .bounds {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 8px;
  }
  .aoi-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    margin-top: 4px;
  }
  .warn-line {
    color: var(--warn);
  }
  .err-line {
    color: var(--danger);
  }
  .run-msg {
    font-size: 11px;
  }
</style>
