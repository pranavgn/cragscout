import { defineConfig } from 'vite';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Pure SPA: no SSR, no server-side code. Everything (DEM decoding, terrain
// analysis, visualization) runs in the browser; heavy math runs in a module
// Web Worker bundled by Vite.
export default defineConfig({
  plugins: [svelte({ preprocess: vitePreprocess() })],
  worker: { format: 'es' },
  build: { target: 'es2020' }
});
