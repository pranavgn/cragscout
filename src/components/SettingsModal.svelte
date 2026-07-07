<script lang="ts">
  import { modal, providerSel, settings } from '../lib/state';

  function close(): void {
    modal.set(null);
  }
  function onDefaultProviderChange(): void {
    providerSel.set($settings.defaultProvider);
  }
  function backdrop(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }
</script>

<div class="modal-backdrop" on:click={backdrop} role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label="Settings">
    <header>
      <h2>Settings</h2>
      <button class="btn small ghost" on:click={close}>Close</button>
    </header>
    <div class="body">
      <div class="eyebrow"><span class="tick">▸</span> Base map</div>
      <div class="group" role="radiogroup" aria-label="Map style">
        <label class="check"><input type="radio" bind:group={$settings.mapStyle} value="osm" /> OpenStreetMap</label>
        <label class="check"><input type="radio" bind:group={$settings.mapStyle} value="opentopo" /> OpenTopoMap (contours)</label>
        <label class="check">
          <input type="radio" bind:group={$settings.mapStyle} value="nextzen" />
          Nextzen vector tiles <span class="sub">(prototype: keyed URL only, OSM fallback shows)</span>
        </label>
      </div>

      <div class="eyebrow gap"><span class="tick">▸</span> DEM visualization</div>
      <label class="check"><input type="checkbox" bind:checked={$settings.showHillshade} /> Hillshade overlay</label>
      <label class="check">
        <input type="checkbox" bind:checked={$settings.showColorRelief} />
        Shaded color relief <span class="sub">(replaces plain hillshade)</span>
      </label>
      <label class="check"><input type="checkbox" bind:checked={$settings.showContours} /> Approximate contours</label>
      <p class="hint">
        Overlays are rendered from the fetched DEM after a search. Geographic (non-tile) rasters can
        warp slightly against the web-mercator map at high latitudes.
      </p>

      <div class="eyebrow gap"><span class="tick">▸</span> Providers</div>
      <label class="field">
        <span>Default provider</span>
        <select bind:value={$settings.defaultProvider} on:change={onDefaultProviderChange}>
          <option value="opentopo">OpenTopography</option>
          <option value="aws">AWS Terrain Tiles</option>
          <option value="custom">Custom GeoTIFF</option>
        </select>
      </label>
      <label class="check">
        <input type="checkbox" bind:checked={$settings.allowAwsFallback} />
        Fall back to AWS tiles when no OpenTopography key is set
      </label>

      <div class="eyebrow gap"><span class="tick">▸</span> Map click</div>
      <label class="check"><input type="checkbox" bind:checked={$settings.clickElevation} /> Show elevation popup on map click</label>
      <label class="check">
        <input type="checkbox" bind:checked={$settings.googleClickCheck} />
        Also query Google Elevation on click
      </label>
      <p class="hint warn-line">
        Google Elevation requests are billed against your Google Maps key — CragScout only ever uses
        it for single points and short profiles, never bulk rasters.
      </p>
    </div>
    <footer>
      <button class="btn primary" on:click={close}>Done</button>
    </footer>
  </div>
</div>

<style>
  .group {
    margin-bottom: 6px;
  }
  .eyebrow {
    margin-bottom: 8px;
  }
  .eyebrow.gap {
    margin-top: 16px;
  }
  .warn-line {
    color: var(--warn);
  }
</style>
