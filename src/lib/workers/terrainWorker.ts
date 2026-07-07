// Web Worker: runs the full terrain pipeline (derivatives → components →
// scoring) off the main thread. The elevation buffer arrives transferred;
// everything imported here is DOM-free.

import { runPipeline } from '../terrainAnalysis';
import type { RasterGrid, WorkerRequest, WorkerResponse } from '../types';

(self as any).onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { id, meta, buffer, params } = ev.data;
  try {
    const grid: RasterGrid = { ...meta, data: new Float32Array(buffer) };
    const { candidates } = runPipeline(grid, params);
    const resp: WorkerResponse = { id, ok: true, candidates };
    (self as any).postMessage(resp);
  } catch (e: any) {
    const resp: WorkerResponse = { id, ok: false, error: String(e?.message ?? e) };
    (self as any).postMessage(resp);
  }
};
