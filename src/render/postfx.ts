// MERIDIAN - render/postfx.ts
// Post-processing via the established `postprocessing` library (pmndrs/vanruesc,
// Zlib license — verified against the research doc). HDR half-float chain:
// RenderPass → Bloom / Depth of Field / Vignette / SMAA → ACES filmic tone
// mapping as the final effect (renderer toneMapping goes NoToneMapping on this
// path so tone mapping happens exactly once, at the end).
//
// Capability guard: the library's shaders are GLSL3, which software
// rasterizers (SwiftShader/llvmpipe) don't render reliably — the same
// lesson as the clouds' GLSL3 path. On software renderers this module
// returns null and the game keeps the verified direct-render path.
//
// Tiers (driven from quality presets by pixel ratio):
//   medium — bloom + vignette
//   high   — + depth of field (focus follows the active vehicle)
//   ultra  — + SMAA
// Spec §12: DoF, focus distance, aperture-ish bokeh scale, filmic grading,
// lens effects — all established-library implementations, not hand-rolled.

import * as THREE from 'three';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  DepthOfFieldEffect,
  VignetteEffect,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { isSoftwareRenderer } from './clouds';

export type PostFxTier = 'off' | 'medium' | 'high' | 'ultra';

export interface PostFx {
  composer: EffectComposer;
  dof: DepthOfFieldEffect | null;
  render(dtS: number): void;
  resize(): void;
  setTier(tier: PostFxTier): void;
  /** normalized focus distance for DoF (call per frame with the subject) */
  setFocusDistance(normalized01: number): void;
  dispose(): void;
}

export function tierForQuality(pixelRatio: number): PostFxTier {
  if (pixelRatio >= 1.9) return 'ultra';
  if (pixelRatio >= 1.45) return 'high';
  if (pixelRatio >= 1.1) return 'medium';
  return 'medium'; // custom configs under medium still get the light tier
}

export function createPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): PostFx | null {
  if (isSoftwareRenderer(renderer)) return null; // GLSL3 unreliable — keep direct path

  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
  composer.addPass(new RenderPass(scene, camera));

  // bloom: restrained — headlights/sun glints/windows, not a haze machine
  const bloom = new BloomEffect({
    intensity: 0.55,
    luminanceThreshold: 0.72,
    luminanceSmoothing: 0.25,
    mipmapBlur: true,
    radius: 0.72,
  });

  // DoF: bokeh scale ~aperture; focus driven per-frame from the game layer
  const dof = new DepthOfFieldEffect(camera, {
    focusDistance: 0.012,
    focalLength: 0.035,
    bokehScale: 3.2,
  });

  const vignette = new VignetteEffect({ offset: 0.28, darkness: 0.62 });

  const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
  // tone mapping moves into the composer chain on this path
  renderer.toneMapping = THREE.NoToneMapping;

  let smaa: SMAAEffect | null = null;
  let currentTier: PostFxTier = 'off';

  function rebuild(tier: PostFxTier): void {
    // EffectPass is rebuilt on tier changes; effects are cheap to construct
    composer.removePass(composer.passes[composer.passes.length - 1]);
    const effects: unknown[] = [bloom, dof, vignette, toneMapping];
    if (tier === 'ultra') {
      if (!smaa) smaa = new SMAAEffect();
      effects.unshift(smaa);
    }
    if (tier === 'off') {
      // keep a bare tone-mapping pass so the chain still outputs correctly
      effects.length = 0;
      effects.push(toneMapping);
    }
    composer.addPass(new EffectPass(camera, ...(effects as never[])));
    // DoF participates only from high up (cost: depth-aware blur everywhere)
    dof.blendMode.setOpacity(tier === 'high' || tier === 'ultra' ? 1 : 0);
    bloom.blendMode.setOpacity(tier === 'off' ? 0 : 1);
    currentTier = tier;
  }

  rebuild('medium'); // baseline; setTier refines after quality loads
  void currentTier;

  const onResize = () => {
    composer.setSize(renderer.domElement.width, renderer.domElement.height);
  };
  window.addEventListener('resize', onResize);

  return {
    composer,
    dof,
    render(dtS: number) {
      composer.render(dtS);
    },
    resize() {
      onResize();
    },
    setTier(tier: PostFxTier) {
      if (tier === currentTier) return;
      rebuild(tier);
    },
    setFocusDistance(normalized01: number) {
      const mat = dof.circleOfConfusionMaterial as unknown as {
        uniforms?: Record<string, { value: number }>;
      };
      const u = mat.uniforms;
      if (u?.focusDistance) u.focusDistance.value = Math.max(0.001, Math.min(1, normalized01));
    },
    dispose() {
      window.removeEventListener('resize', onResize);
      composer.dispose();
    },
  };
}
