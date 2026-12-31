// MERIDIAN - game/benchmark.ts
// Performance overlay (toggle with F3 / Benchmark button in settings):
// fps, frame time, draw calls, triangles, programs, physics step ms,
// terrain chunks, bodies. Backed by renderer.info + explicit probes.
// Directive §12: optimization must be measured, not guessed.

import type * as THREE from 'three';

export interface PerfProbe {
  /** ms spent in physics substeps last frame (set by the game shell) */
  physicsMs: number;
  /** active rigid bodies (set by the game shell) */
  bodies: number;
  /** streamed terrain chunks currently resident */
  chunks: number;
  /** traffic vehicles active */
  traffic: number;
  /** objects hidden by HiZ occlusion culling (optional) */
  occluded?: number;
}

export class BenchmarkHud {
  private el: HTMLDivElement;
  private frames = 0;
  private acc = 0;
  private fps = 0;
  private frameMs = 0;
  private gpuMemHeap = 0;
  visible = false;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'benchmark';
    this.el.style.cssText = [
      'position:fixed', 'left:12px', 'bottom:12px', 'z-index:30',
      'font:11px/1.55 ui-monospace,Menlo,Consolas,monospace',
      'color:#c8d2dc', 'background:rgba(8,11,15,0.88)',
      'border:1px solid rgba(255,255,255,0.12)', 'border-radius:8px',
      'padding:10px 14px', 'min-width:250px', 'display:none',
      'white-space:pre', 'pointer-events:none',
    ].join(';');
    document.body.appendChild(this.el);
  }

  toggle(): boolean {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
    return this.visible;
  }

  /** Call every frame. renderer is THREE.WebGLRenderer (typed loosely to avoid import weight). */
  frame(dtS: number, renderer: THREE.WebGLRenderer, probe: PerfProbe, label: string): void {
    this.frames++;
    this.acc += dtS;
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.frameMs = (this.acc / this.frames) * 1000;
      this.frames = 0;
      this.acc = 0;
      // performance.memory is Chromium-only; show when present
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      this.gpuMemHeap = mem ? mem.usedJSHeapSize / 1048576 : -1;
      const i = renderer.info;
      const p = probe;
      this.el.textContent =
        `MERIDIAN perf — ${label}\n` +
        `fps ${this.fps.toFixed(0)}  frame ${this.frameMs.toFixed(1)} ms\n` +
        `draws ${i.render.calls}  tris ${(i.render.triangles / 1000).toFixed(0)}k  ` +
        `geoms ${i.memory.geometries}  tex ${i.memory.textures}\n` +
        `programs ${i.programs?.length ?? 0}  physics ${probe.physicsMs.toFixed(2)} ms  bodies ${p.bodies}\n` +
        `chunks ${p.chunks}  traffic ${p.traffic}` +
        (p.occluded !== undefined ? `  hiz-occluded ${p.occluded}` : '') +
        (this.gpuMemHeap >= 0 ? `  jsheap ${this.gpuMemHeap.toFixed(0)} MB` : '');
    }
  }

  dispose(): void {
    this.el.remove();
  }
}
