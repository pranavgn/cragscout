<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import MapView from './components/MapView.svelte';
  import SearchPanel from './components/SearchPanel.svelte';
  import ResultsList from './components/ResultsList.svelte';
  import ResultDetail from './components/ResultDetail.svelte';
  import SettingsModal from './components/SettingsModal.svelte';
  import QuickStartModal from './components/QuickStartModal.svelte';
  import ApiKeysPanel from './components/ApiKeysPanel.svelte';
  import { apiKeys, drawMode, modal, progress, providerSel, settings, toasts } from './lib/state';

  onMount(() => {
    providerSel.set(get(settings).defaultProvider);
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (get(modal)) modal.set(null);
      else if (get(drawMode)) drawMode.set(false);
    }
  }

  $: pct =
    $progress.total > 0 ? Math.min(100, Math.round(($progress.current / $progress.total) * 100)) : 0;
</script>

<svelte:window on:keydown={onKeydown} />

<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="peak" aria-hidden="true">⛰</span>
      <h1>CragScout</h1>
      <span class="tag hint dim">DEM cliff prospector — prototype</span>
    </div>
    <div class="tools">
      <span class="chip" title="OpenTopography key status">
        <span class="dot" class:on={$apiKeys.openTopo.trim().length > 0}></span>OT key
      </span>
      <button class="btn small" on:click={() => modal.set('keys')}>API keys</button>
      <button class="btn small" on:click={() => modal.set('settings')}>Settings</button>
      <button class="btn small ghost" on:click={() => modal.set('quickstart')}>Quick start</button>
    </div>
    {#if $progress.running}
      <div class="progressbar" role="progressbar" aria-label={$progress.message}>
        <span class:indeterminate={$progress.total === 0} style={`width:${$progress.total > 0 ? pct : 38}%`}></span>
      </div>
    {/if}
  </header>

  <main class="layout">
    <SearchPanel />
    <MapView />
    <aside class="right">
      <ResultsList />
      <ResultDetail />
    </aside>
  </main>

  <div class="toasts" aria-live="polite">
    {#each $toasts as t (t.id)}
      <div class={`toast ${t.kind}`} role="status">{t.message}</div>
    {/each}
  </div>

  {#if $modal === 'quickstart'}
    <QuickStartModal />
  {:else if $modal === 'settings'}
    <SettingsModal />
  {:else if $modal === 'keys'}
    <ApiKeysPanel />
  {/if}
</div>

<style>
  .app {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .topbar {
    position: relative;
    flex: none;
    height: 52px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line-soft);
    background:
      var(--contours) right center / auto 100% no-repeat,
      var(--panel);
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 9px;
    min-width: 0;
  }
  .peak {
    color: var(--gold);
    font-size: 18px;
    align-self: center;
  }
  .brand h1 {
    font-size: 17px;
    letter-spacing: 0.04em;
  }
  .tag {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }
  .progressbar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--line-soft);
    overflow: hidden;
  }
  .progressbar span {
    display: block;
    height: 100%;
    background: var(--gold);
    transition: width 200ms ease;
  }
  .progressbar span.indeterminate {
    animation: slide 1.3s ease-in-out infinite alternate;
  }
  @keyframes slide {
    from {
      transform: translateX(-10%);
    }
    to {
      transform: translateX(190%);
    }
  }

  .layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 340px 1fr 380px;
    gap: 10px;
    padding: 10px;
  }
  .right {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }

  @media (max-width: 1080px) {
    .layout {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(360px, 52vh) auto;
      overflow-y: auto;
    }
    .right {
      min-height: 420px;
    }
    .tag {
      display: none;
    }
  }
</style>
