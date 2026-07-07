<script lang="ts">
  import { apiKeys, modal } from '../lib/state';

  function close(): void {
    modal.set(null);
  }
  function backdrop(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }
</script>

<div class="modal-backdrop" on:click={backdrop} role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label="API keys">
    <header>
      <h2>API keys</h2>
      <button class="btn small ghost" on:click={close}>Close</button>
    </header>
    <div class="body">
      <p class="hint keep">
        Keys live <b>in memory only</b> — nothing is written to localStorage, cookies, or any
        server. A page refresh clears them.
      </p>

      <label class="field">
        <span>
          OpenTopography API key
          <a
            class="doc"
            href="https://opentopography.org/developers"
            target="_blank"
            rel="noreferrer"
            title="How to get an OpenTopography key">?</a
          >
        </span>
        <input type="text" bind:value={$apiKeys.openTopo} placeholder="required for OpenTopography DEMs" autocomplete="off" spellcheck="false" />
      </label>

      <label class="field">
        <span>
          Nextzen API key
          <a
            class="doc"
            href="https://developers.nextzen.org"
            target="_blank"
            rel="noreferrer"
            title="Nextzen developer portal">?</a
          >
        </span>
        <input type="text" bind:value={$apiKeys.nextzen} placeholder="optional — Nextzen basemap style" autocomplete="off" spellcheck="false" />
      </label>

      <label class="field">
        <span>
          Google Maps API key
          <a
            class="doc"
            href="https://developers.google.com/maps/documentation/elevation/get-api-key"
            target="_blank"
            rel="noreferrer"
            title="Get a Google Maps Elevation key">?</a
          >
        </span>
        <input type="text" bind:value={$apiKeys.google} placeholder="optional — spot checks & profile cross-checks" autocomplete="off" spellcheck="false" />
      </label>
      <p class="hint warn-line">
        Google Elevation calls are billed. CragScout uses them only for single points and short
        profile lines you explicitly request.
      </p>
    </div>
    <footer>
      <button class="btn primary" on:click={close}>Done</button>
    </footer>
  </div>
</div>

<style>
  .keep {
    margin-top: 0;
  }
  .doc {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1px solid var(--line);
    color: var(--glacier);
    font-size: 10px;
    margin-left: 5px;
    text-decoration: none;
  }
  .warn-line {
    color: var(--warn);
  }
</style>
