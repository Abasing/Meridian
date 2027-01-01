// MERIDIAN - world/terrain.ts
// Streamed chunked terrain: render meshes with distance LOD + Rapier
// heightfield colliders near the player (staged 3-frame swap, pattern from
// rsamwilson2323-cloud/rpg-car-game MIT, to avoid single-frame spikes).

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { WorldModel } from '../sim/worldgen';
import { smoothStep, valueNoise2D } from '../sim/math';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
import { SurfaceType } from '../sim/surface';

export const CHUNK_SIZE = 256;
const LOD0_RES = 32; // shared sampling grid for every LOD
const LOD0_RADIUS = 3;   // chunks (in chunk units)
const LOD1_RADIUS = 6;
const LOD2_RADIUS = 10;
const PHYSICS_RADIUS = 2; // chunks with heightfield colliders

// surface -> vertex color
// Saturation tuned against the HF reference scenes (ccore/ThreeJS-3D-Scenes):
// richer mid-tones, darker asphalt/plaza so the sun does not blow them out.
const SURFACE_COLORS: Record<number, [number, number, number]> = {
  [SurfaceType.DryAsphalt]: [0.23, 0.24, 0.26],
  [SurfaceType.WetAsphalt]: [0.16, 0.17, 0.19],
  [SurfaceType.Gravel]: [0.42, 0.37, 0.30],
  [SurfaceType.Dirt]: [0.34, 0.25, 0.16],
  [SurfaceType.Mud]: [0.24, 0.18, 0.12],
  [SurfaceType.Sand]: [0.78, 0.65, 0.42],
  [SurfaceType.Grass]: [0.22, 0.42, 0.16],
  [SurfaceType.FreshSnow]: [0.90, 0.93, 0.97],
  [SurfaceType.PackedSnow]: [0.76, 0.81, 0.88],
  [SurfaceType.Ice]: [0.62, 0.76, 0.88],
  [SurfaceType.Concrete]: [0.38, 0.38, 0.37],
};

interface Chunk {
  cx: number;
  cz: number;
  mesh: THREE.Mesh;
  lod: number;
  /** shared-grid geometry kept for the physics trimesh (exact visual match). */
  triVerts?: Float32Array;
  triIdx?: Uint32Array;
  physics: { body: RAPIER.RigidBody; collider: RAPIER.Collider; stage: number; pending: null | (() => void) } | null;
}

export class TerrainStreamer {
  private chunks = new Map<string, Chunk>();
  private indexCache = new Map<number, THREE.BufferGeometry['index']>();
  private material: THREE.MeshStandardMaterial;

  constructor(
    private worldModel: WorldModel,
    private scene: THREE.Scene,
    private rapierWorld: RAPIER.World,
    private rapier: typeof RAPIER,
  ) {
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.18,
    });
    this.material.flatShading = false;
  }

  /**
   * Project moving cloud shadows onto the terrain. Shares the CloudLayer's
   * uniform OBJECTS (coverage + wind offset), so the shadows track the actual
   * visible clouds — same field math (2-octave coverage fbm at 0.004 scale),
   * evaluated per fragment at world xz.
   */
  enableCloudShadows(coverageU: THREE.IUniform, windU: THREE.IUniform): void {
    const mat = this.material;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudCoverage = coverageU;
      shader.uniforms.uCloudWind = windU;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMeridianWPos;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvMeridianWPos = (modelMatrix * vec4(position, 1.0)).xyz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vMeridianWPos;
uniform float uCloudCoverage;
uniform vec2 uCloudWind;
float mrdHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float mrdNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mrdHash(vec3(i, 7.0)), mrdHash(vec3(i + vec2(1.0, 0.0), 7.0)), f.x),
             mix(mrdHash(vec3(i + vec2(0.0, 1.0), 7.0)), mrdHash(vec3(i + vec2(1.0, 1.0), 7.0)), f.x), f.y);
}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
vec2 mrdQ = (vMeridianWPos.xz + uCloudWind) * 0.004;
float mrdC = mrdNoise(mrdQ) * 0.68 + mrdNoise(mrdQ * 2.13 + 31.7) * 0.32;
float mrdShadow = smoothstep(1.0 - uCloudCoverage * 1.25, 1.15 - uCloudCoverage * 0.9, mrdC);
diffuseColor.rgb *= 1.0 - mrdShadow * 0.42;`);
    };
    mat.customProgramCacheKey = () => 'meridian-terrain-cloudshadow';
  }

  /** Per-frame update: build/unload chunks around the player. */
  /** Resident chunk count (benchmark HUD). */
  chunkCount(): number {
    return this.chunks.size;
  }

  /** Resident chunk meshes (HiZ occlusion registry + diagnostics). */
  occluderMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const chunk of this.chunks.values()) out.push(chunk.mesh);
    return out;
  }

  update(playerX: number, playerZ: number, budgetMs = 6): void {
    const t0 = performance.now();
    const ccx = Math.floor(playerX / CHUNK_SIZE);
    const ccz = Math.floor(playerZ / CHUNK_SIZE);

    // ensure needed chunks (spiral by ring distance for locality)
    const wanted: Array<[number, number, number]> = [];
    for (let dz = -LOD2_RADIUS; dz <= LOD2_RADIUS; dz++) {
      for (let dx = -LOD2_RADIUS; dx <= LOD2_RADIUS; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dz));
        if (dist > LOD2_RADIUS) continue;
        wanted.push([ccx + dx, ccz + dz, dist]);
      }
    }
    wanted.sort((a, b) => a[2] - b[2]);

    for (const [cx, cz, dist] of wanted) {
      if (performance.now() - t0 > budgetMs) break;
      const key = `${cx},${cz}`;
      const desiredLod = dist <= LOD0_RADIUS ? 0 : dist <= LOD1_RADIUS ? 1 : 2;
      const existing = this.chunks.get(key);
      if (existing && existing.lod === desiredLod) continue;
      if (existing) this.unloadChunk(key);
      this.buildChunk(cx, cz, desiredLod);
    }

    // unload distant
    for (const [key, chunk] of this.chunks) {
      const dx = chunk.cx - ccx, dz = chunk.cz - ccz;
      const dist = Math.max(Math.abs(dx), Math.abs(dz));
      if (dist > LOD2_RADIUS + 2) this.unloadChunk(key);
    }

    // physics colliders: staged swap
    this.updatePhysics(ccx, ccz);
  }

  private buildChunk(cx: number, cz: number, lod: number): void {
    // ALL LODs sample the SAME coarse grid so neighboring chunks of different
    // LOD share identical edge vertices — no cracks, no floating slabs.
    // Lower LODs simply decimate the shared grid.
    const res = LOD0_RES;
    const step = CHUNK_SIZE / res;
    const lodStep = Math.pow(2, lod);
    const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE;
    const count = LOD0_RES + 1;
    const positions = new Float32Array(count * count * 3);
    const colors = new Float32Array(count * count * 3);
    const heights = new Float32Array(count * count);
    for (let iz = 0; iz < count; iz++) {
      for (let ix = 0; ix < count; ix++) {
        const wx = x0 + ix * step, wz = z0 + iz * step;
        const h = this.worldModel.terrainHeight(wx, wz);
        heights[iz * count + ix] = h;
        const o = (iz * count + ix) * 3;
        positions[o] = wx; positions[o + 1] = h; positions[o + 2] = wz;
        const surface = this.worldModel.surfaceAt(wx, wz, h);
        const base = SURFACE_COLORS[surface] ?? [0.35, 0.4, 0.28];
        let r = base[0], g = base[1], b = base[2];
        // slope from the sampled grid (no extra height queries)
        const hx = heights[iz * count + Math.min(LOD0_RES, ix + 1)];
        const hz = heights[Math.min(LOD0_RES, iz + 1) * count + ix];
        const slope = Math.hypot(hx - h, hz - h) / step;
        if (slope > 0.5 && surface !== SurfaceType.FreshSnow) {
          const rock = [0.44, 0.42, 0.40];
          const t = clamp01((slope - 0.5) / 0.7);
          r = r * (1 - t) + rock[0] * t; g = g * (1 - t) + rock[1] * t; b = b * (1 - t) + rock[2] * t;
        }
        // snow dusting on cold high ground in any biome
        if (h > 380 && h <= 430 && surface !== SurfaceType.FreshSnow) {
          const t = smoothStep((h - 380) / 50) * 0.7;
          r = r * (1 - t) + 0.9 * t; g = g * (1 - t) + 0.92 * t; b = b * (1 - t) + 0.95 * t;
        }
        // large-scale tint variation (the dataset's lawn 'shade patch' cue)
        const tint = valueNoise2D(0x717e9f, wx * 0.004, wz * 0.004) * 0.22
                   + valueNoise2D(0x91e4b7, wx * 0.017, wz * 0.017) * 0.08;
        const tintMul = 1.06 - tint;
        // vertex colors are consumed as LINEAR data — our palette values are
        // sRGB intents, so convert (pow 2.2) or every surface renders ~2 stops
        // too bright and washed out
        colors[o] = Math.pow(r * tintMul, 2.2);
        colors[o + 1] = Math.pow(g * tintMul, 2.2);
        colors[o + 2] = Math.pow(b * tintMul, 2.2);
      }
    }

    // build the decimated arrays for this LOD from the shared grid
    const stride = lodStep;
    const vc = Math.floor(LOD0_RES / stride) + 1;
    const p2 = new Float32Array(vc * vc * 3);
    const c2 = new Float32Array(vc * vc * 3);
    for (let iz = 0; iz < vc; iz++) {
      for (let ix = 0; ix < vc; ix++) {
        const src = (iz * stride * (LOD0_RES + 1) + ix * stride);
        p2[(iz * vc + ix) * 3] = positions[src * 3];
        p2[(iz * vc + ix) * 3 + 1] = positions[src * 3 + 1];
        p2[(iz * vc + ix) * 3 + 2] = positions[src * 3 + 2];
        c2[(iz * vc + ix) * 3] = colors[src * 3];
        c2[(iz * vc + ix) * 3 + 1] = colors[src * 3 + 1];
        c2[(iz * vc + ix) * 3 + 2] = colors[src * 3 + 2];
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(p2, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(c2, 3));
    const idx = this.getIndices(vc - 1);
    geom.setIndex(idx);
    geom.computeVertexNormals();
    geom.computeBoundingSphere();

    const mesh = new THREE.Mesh(geom, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = lod === 0;
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);

    const chunk: Chunk = { cx, cz, mesh, lod, physics: null };
    // physics trimesh = the exact LOD0 render mesh (world-space vertices)
    if (lod === 0) {
      chunk.triVerts = p2;
      chunk.triIdx = new Uint32Array((idx as THREE.BufferAttribute).array as Uint32Array);
    }
    this.chunks.set(`${cx},${cz}`, chunk);
  }

  private getIndices(res: number): THREE.BufferGeometry['index'] {
    const cached = this.indexCache.get(res);
    if (cached) return cached;
    const count = res + 1;
    const indices: number[] = [];
    for (let iz = 0; iz < res; iz++) {
      for (let ix = 0; ix < res; ix++) {
        const a = iz * count + ix, b = a + 1, c = a + count, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const attr = new THREE.BufferAttribute(new Uint32Array(indices), 1);
    this.indexCache.set(res, attr);
    return attr;
  }

  private unloadChunk(key: string): void {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    this.scene.remove(chunk.mesh);
    chunk.mesh.geometry.dispose();
    if (chunk.physics) this.removeChunkPhysics(chunk);
    this.chunks.delete(key);
  }

  // ------------------------------------------------------------ physics

  private updatePhysics(ccx: number, ccz: number): void {
    // remove out-of-range
    for (const chunk of this.chunks.values()) {
      const dist = Math.max(Math.abs(chunk.cx - ccx), Math.abs(chunk.cz - ccz));
      if (chunk.physics && dist > PHYSICS_RADIUS + 1) this.removeChunkPhysics(chunk);
      else if (!chunk.physics && dist <= PHYSICS_RADIUS) this.ensureChunkPhysics(chunk);
    }
    // staged swap processing (one stage per frame per chunk)
    for (const chunk of this.chunks.values()) {
      if (chunk.physics && chunk.physics.stage > 0) {
        chunk.physics.stage--;
        if (chunk.physics.stage === 0 && chunk.physics.pending) {
          chunk.physics.pending();
          chunk.physics.pending = null;
        }
      }
    }
  }

  private ensureChunkPhysics(chunk: Chunk): void {
    if (chunk.physics) return;
    // staged swap: defer creation one frame to avoid same-frame spikes
    chunk.physics = { body: null as unknown as RAPIER.RigidBody, collider: null as unknown as RAPIER.Collider, stage: 1, pending: () => {
      if (!chunk.triVerts || !chunk.triIdx) {
        // rare: LOD>0 chunk got in range before its LOD0 rebuild — defer
        chunk.physics!.stage = 1;
        return;
      }
      const body = this.rapierWorld.createRigidBody(this.rapier.RigidBodyDesc.fixed());
      const collider = this.rapierWorld.createCollider(
        this.rapier.ColliderDesc.trimesh(chunk.triVerts, chunk.triIdx).setFriction(1.0), body);
      chunk.physics!.body = body;
      chunk.physics!.collider = collider;
    } };
  }

  private removeChunkPhysics(chunk: Chunk): void {
    if (!chunk.physics) return;
    const p = chunk.physics;
    if (p.collider) this.rapierWorld.removeCollider(p.collider, false);
    if (p.body) this.rapierWorld.removeRigidBody(p.body);
    chunk.physics = null;
  }
}
