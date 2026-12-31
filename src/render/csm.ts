// MERIDIAN - render/csm.ts
// Cascaded shadow maps via three's established CSM addon
// (three/examples/jsm/csm/CSM.js) — spec §9 "four sun-shadow cascades where
// hardware permits". The addon's setupMaterial REPLACES material.onBeforeCompile
// and injects global light chunks, so this wrapper:
//   1. registers every lit (MeshStandardMaterial-family) material in the scene,
//   2. re-chains any pre-existing onBeforeCompile (terrain cloud shadows)
//      AFTER the CSM patch so both run on the same shader,
//   3. drives the cascade lights from setSunAngle's stored sun state
//      (direction + cloud-shadow-modulated intensity) every frame.
// The plain single-map shadow path remains for software rasterizers at low
// presets (shadowRes 0 = shadows off, handled by applyQuality as before).

import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';

export interface CascadeShadows {
  csm: CSM;
  /** register a mesh/object added later (vehicles spawn dynamically) */
  register(object: THREE.Object3D): void;
  /** per-frame: sun direction (normalized, toward sun) + final intensity */
  setSunState(sunDir: THREE.Vector3, intensity: number, color: number): void;
  update(): void;
  setShadowsEnabled(on: boolean): void;
  dispose(): void;
}

function isLitMaterial(mat: THREE.Material | THREE.Material[]): mat is THREE.Material {
  if (Array.isArray(mat)) return false;
  return (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial === true ||
    (mat as THREE.MeshLambertMaterial).isMeshLambertMaterial === true ||
    (mat as THREE.MeshPhongMaterial).isMeshPhongMaterial === true;
}

export function createCascadeShadows(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  sunDir: THREE.Vector3,
  opts: { cascades: number; shadowMapSize: number; maxFar: number },
): CascadeShadows {
  const csm = new CSM({
    camera,
    parent: scene,
    cascades: opts.cascades,
    shadowMapSize: opts.shadowMapSize,
    lightDirection: sunDir.clone(),
    lightIntensity: 1,
    lightMargin: 400,
    maxFar: opts.maxFar,
  });
  csm.fade = true; // cascade fade set post-construction (not a ctor option)

  // the addon replaces onBeforeCompile; chain it with any injection the
  // material already carries (terrain cloud shadows), CSM first
  function registerObject(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material || !isLitMaterial(mesh.material)) return;
      const mat = mesh.material;
      if (csm.shaders.has(mat)) return; // already registered
      const preExisting = mat.onBeforeCompile;
      csm.setupMaterial(mat);
      const csmPatch = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, renderer) => {
        csmPatch(shader, renderer);
        if (preExisting) preExisting.call(mat, shader, renderer);
      };
      mat.needsUpdate = true;
    });
  }

  // register everything already in the world
  for (const child of scene.children) registerObject(child);

  function setSunState(sunDir2: THREE.Vector3, intensity: number, color: number): void {
    // CSM's lightDirection is the direction LIGHT TRAVELS (their default is
    // (1,-1,1) — downward); the sky's sunPosition points TOWARD the sun, so
    // it must be negated or the whole world gets lit from below the horizon
    csm.lightDirection.copy(sunDir2).multiplyScalar(-1).normalize();
    for (const l of csm.lights) {
      l.intensity = intensity;
      l.color.setHex(color);
    }
  }

  return {
    csm,
    register: registerObject,
    setSunState,
    update() {
      csm.update();
    },
    setShadowsEnabled(on: boolean) {
      for (const l of csm.lights) l.castShadow = on;
    },
    dispose() {
      csm.dispose();
    },
  };
}
