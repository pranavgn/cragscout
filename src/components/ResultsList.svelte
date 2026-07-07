<script lang="ts">
  import { mapCommand, results, selectedId } from '../lib/state';
  import { FEATURE_LABELS, type CliffCandidate } from '../lib/types';
  import { fmtDeg, fmtLatLon, fmtM, fmtNum, scoreToColor } from '../lib/format';

  let sortBy: 'score' | 'height' | 'slope' = 'score';

  $: sorted = [...$results].sort((a, b) =>
    sortBy === 'height'
      ? b.heightM - a.heightM
      : sortBy === 'slope'
        ? b.maxSlopeDeg - a.maxSlopeDeg
        : b.score - a.score
  );

  function pick(c: CliffCandidate): void {
    selectedId.set(c.id);
    mapCommand.set({ type: 'flyTo', lat: c.lat, lon: c.lon, zoom: 13 });
  }
</script>

<section class="panel wrap">
  <header>
    <div class="eyebrow"><span class="tick">▸</span> Candidates ({$results.length})</div>
    <label class="sort">
      <span class="hint">Sort</span>
      <select bind:value={sortBy}>
        <option value="score">Score</option>
        <option value="height">Height</option>
        <option value="slope">Max slope</option>
      </select>
    </label>
  </header>

  <div class="list" role="listbox" aria-label="Cliff candidates">
    {#if sorted.length === 0}
      <p class="hint empty">
        No results yet. Set an AOI on the map, tune the thresholds, and run a search.
      </p>
    {:else}
      {#each sorted as c (c.id)}
        <button
          class="rowitem"
          class:selected={c.id === $selectedId}
          role="option"
          aria-selected={c.id === $selectedId}
          on:click={() => pick(c)}
        >
          <span class="rank mono">#{c.rank}</span>
          <span class="main">
            <span class="line1">
              <span class="type">
                <span class="swatch" style={`background:${scoreToColor(c.score)}`}></span>
                {FEATURE_LABELS[c.featureType]}
              </span>
              <span class="mono nums">{fmtM(c.heightM)} · {fmtDeg(c.maxSlopeDeg)}</span>
            </span>
            <span class="line2 mono">{fmtLatLon(c.lat, c.lon)}</span>
            <span class="scorebar" aria-hidden="true">
              <span style={`width:${Math.round(c.score)}%; background:${scoreToColor(c.score)}`}></span>
            </span>
          </span>
          <span class="score mono">{fmtNum(c.score)}</span>
        </button>
      {/each}
    {/if}
  </div>
</section>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 14px 8px;
  }
  header .eyebrow {
    flex: 1;
  }
  .sort {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sort select {
    width: auto;
    padding: 4px 6px;
    font-size: 12px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .empty {
    padding: 8px;
  }
  .rowitem {
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
    background: var(--panel-2);
    border: 1px solid var(--line-soft);
    border-radius: var(--radius-sm);
    padding: 8px 10px;
    cursor: pointer;
    color: var(--chalk);
    font: inherit;
  }
  .rowitem:hover {
    border-color: var(--line);
    background: var(--panel-3);
  }
  .rowitem.selected {
    border-color: var(--gold);
    box-shadow: inset 0 0 0 1px var(--gold-dim);
  }
  .rank {
    color: var(--scree);
    font-size: 11px;
    width: 30px;
    flex: none;
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .line1 {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
  }
  .type {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: none;
  }
  .nums {
    color: var(--scree);
    font-size: 11px;
    white-space: nowrap;
  }
  .line2 {
    color: var(--scree-dim);
    font-size: 10.5px;
  }
  .scorebar {
    height: 3px;
    background: var(--panel-3);
    border-radius: 2px;
    overflow: hidden;
  }
  .scorebar span {
    display: block;
    height: 100%;
  }
  .score {
    font-size: 13px;
    color: var(--gold-strong);
    flex: none;
  }
</style>
