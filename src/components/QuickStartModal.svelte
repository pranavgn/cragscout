<script lang="ts">
  import { modal } from '../lib/state';

  function close(): void {
    modal.set(null);
  }
  function openKeys(): void {
    modal.set('keys');
  }
  function backdrop(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }
</script>

<div class="modal-backdrop" on:click={backdrop} role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label="Quick start">
    <header>
      <h2>⛰ CragScout — quick start</h2>
      <button class="btn small ghost" on:click={close}>Skip</button>
    </header>
    <div class="body">
      <ol class="steps">
        <li>
          <b>Add API keys</b> under <button class="linklike" on:click={openKeys}>Manage API keys</button>.
          OpenTopography is needed for its DEMs (free); Nextzen is optional (map style); Google is
          optional and <i>billed</i> — used only for spot checks and profile cross-checks.
        </li>
        <li>
          <b>Pick a source.</b> Start with OpenTopography <span class="mono">NASADEM</span> or
          <span class="mono">COP30</span> (30 m). No key handy? AWS Terrain Tiles work without one.
        </li>
        <li>
          <b>Draw an AOI.</b> Click <i>Draw rectangle</i> and drag over steep terrain — the map opens
          on the Alps for a reason. Keep it roughly 10–40 km across to start.
        </li>
        <li>
          <b>Tune detection.</b> Min slope 70–80°, min cliff height ≥ 30–50 m, 5 × 5 window are solid
          defaults for 30 m data.
        </li>
        <li>
          <b>Run the search.</b> Markers ramp green → red with score. Click one (or a list row) to see
          full stats and an elevation profile across the face.
        </li>
        <li>
          <b>Optional cross-check.</b> In the detail panel, <i>Sample profile with Google</i> overlays
          an independent elevation line (billing applies).
        </li>
      </ol>
      <p class="hint">
        Honest caveat: 30–90 m elevation models smooth real cliffs, so slopes read lower than
        reality and small crags vanish entirely. Treat every hit as a lead to verify — and check
        land access and local regulations before you go.
      </p>
    </div>
    <footer>
      <button class="btn" on:click={openKeys}>Manage API keys</button>
      <button class="btn primary" on:click={close}>Start exploring</button>
    </footer>
  </div>
</div>

<style>
  .steps {
    margin: 0;
    padding-left: 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 13px;
  }
  .steps b {
    color: var(--gold-strong);
    font-family: var(--font-display);
    font-weight: 600;
  }
</style>
