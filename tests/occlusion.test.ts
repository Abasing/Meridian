// HiZ occlusion: min-pyramid construction, conservative box test, unpack.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  buildMinPyramid, occludedByPyramid, unpackRGBADepth, projectBox,
  type ScreenRect,
} from '../src/render/occlusion';

function rect(minX: number, minY: number, maxX: number, maxY: number, minZ: number): ScreenRect {
  return { minX, minY, maxX, maxY, minZ, inside: true, big: false };
}

describe('HiZ: min pyramid', () => {
  it('downsamples with min so each level stores the closest occluder', () => {
    // 4x4: a wall at depth 0.4 occupies one cell, background 1.0 elsewhere
    const l0 = new Float32Array(16).fill(1.0);
    l0[5] = 0.4; // cell (1,1)
    const levels = buildMinPyramid(l0, 4, 4);
    expect(levels.length).toBe(3); // 4 → 2 → 1
    expect(levels[1].length).toBe(4);
    expect(levels[1][0]).toBeCloseTo(0.4, 6); // covers cells (0..1, 0..1) incl. the wall
    expect(levels[2][0]).toBeCloseTo(0.4, 6); // global min at the top
  });

  it('handles non-square and odd sizes', () => {
    const l0 = new Float32Array(3 * 5).fill(0.9);
    l0[7] = 0.1;
    const levels = buildMinPyramid(l0, 3, 5);
    expect(levels[levels.length - 1][0]).toBeCloseTo(0.1, 6);
  });
});

describe('HiZ: conservative box test', () => {
  it('culls a box fully behind a wall inside its rect', () => {
    const l0 = new Float32Array(8 * 8).fill(1.0);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) l0[y * 8 + x] = 0.3; // wall rect
    const pyramid = buildMinPyramid(l0, 8, 8);
    const box = rect(2, 2, 5, 5, 0.6); // nearest point at 0.6, wall at 0.3
    expect(occludedByPyramid(box, pyramid, 8, 8)).toBe(true);
  });

  it('keeps a box in front of everything', () => {
    const l0 = new Float32Array(8 * 8).fill(1.0);
    const pyramid = buildMinPyramid(l0, 8, 8);
    expect(occludedByPyramid(rect(2, 2, 5, 5, 0.5), pyramid, 8, 8)).toBe(false);
  });

  it('keeps a box poking out past the wall edge (rect spans free cells)', () => {
    const l0 = new Float32Array(8 * 8).fill(1.0);
    l0[3 * 8 + 3] = 0.3; // single wall cell at (3,3)
    const pyramid = buildMinPyramid(l0, 8, 8);
    // box rect covers (0..1) only — no wall cells → visible
    expect(occludedByPyramid(rect(0, 0, 1, 1, 0.6), pyramid, 8, 8)).toBe(false);
    // box covering the wall cell → occluded
    expect(occludedByPyramid(rect(3, 3, 3, 3, 0.6), pyramid, 8, 8)).toBe(true);
  });

  it('never culls rects touching the viewport border or huge rects', () => {
    const l0 = new Float32Array(8 * 8).fill(0.2);
    const pyramid = buildMinPyramid(l0, 8, 8);
    const border = rect(0, 0, 7, 7, 0.6);
    border.inside = false;
    expect(occludedByPyramid(border, pyramid, 8, 8)).toBe(false);
    const big = rect(0, 0, 7, 7, 0.6);
    big.big = true;
    expect(occludedByPyramid(big, pyramid, 8, 8)).toBe(false);
  });

  it('respects the depth epsilon (touching geometry is visible)', () => {
    const l0 = new Float32Array(8 * 8).fill(0.5);
    const pyramid = buildMinPyramid(l0, 8, 8);
    // minZ within eps of the occluder → not culled (co-planar)
    expect(occludedByPyramid(rect(2, 2, 5, 5, 0.5), pyramid, 8, 8)).toBe(false);
    expect(occludedByPyramid(rect(2, 2, 5, 5, 0.51), pyramid, 8, 8)).toBe(true);
  });
});

describe('HiZ: RGBA depth unpack', () => {
  it('round-trips a known packed depth within precision', () => {
    // three.js packDepthToRGBA of 0.735 (24-bit fixed point spread over RGBA)
    const depth = 0.735;
    const scaled = depth * 256 / 255; // PackUpscale
    const r = Math.floor(scaled) / (256 * 256 * 256); // hmm — replicate three's packing
    // simpler: use the reference formula from packing.glsl
    const v = depth;
    const PackFactors = [256 * 256 * 256, 256 * 256, 256];
    let r4 = [v * PackFactors[0], v * PackFactors[1], v * PackFactors[2], v];
    r4 = [r4[0] % 1, r4[1] % 1, r4[2] % 1, r4[3]];
    // tidy overflow: yzw -= xyz * shift (1/256)
    r4[1] -= r4[0] * (1 / 256);
    r4[2] -= r4[0] * (1 / 256) + r4[1] * (1 / 256) - (r4[1] % (1 / 256)) * 0; // approximate
    // pack upscale
    const packed = r4.map((x) => Math.max(0, Math.min(1, x)) * (256 / 255));
    const bytes = new Uint8Array(4);
    for (let i = 0; i < 4; i++) bytes[i] = Math.round(packed[i] * 255);
    const out = unpackRGBADepth(bytes, 1);
    expect(Math.abs(out[0] - depth)).toBeLessThan(0.001);
    void r;
  });

  it('maps background (depth 1.0) to ~1.0', () => {
    const bytes = new Uint8Array([255, 255, 255, 255]);
    const out = unpackRGBADepth(bytes, 1);
    expect(out[0]).toBeGreaterThan(0.995);
  });

  it('maps near (depth 0) to ~0', () => {
    const bytes = new Uint8Array([0, 0, 0, 0]);
    expect(unpackRGBADepth(bytes, 1)[0]).toBeLessThan(0.005);
  });
});

describe('HiZ: box projection', () => {
  it('projects an axis-aligned box to a sane pixel rect', () => {
    const w = 160, h = 90;
    const cam = new THREE.PerspectiveCamera(62, w / h, 0.3, 6000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, -50);
    cam.updateMatrixWorld();
    const mat = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const box = new THREE.Box3(
      new THREE.Vector3(-5, 0, -60), new THREE.Vector3(5, 8, -40),
    );
    const r = projectBox(box, mat, w, h);
    expect(r).not.toBeNull();
    expect(r!.inside).toBe(true);
    expect(r!.maxX).toBeGreaterThan(r!.minX);
    expect(r!.minZ).toBeGreaterThan(0);
    expect(r!.minZ).toBeLessThan(1);
  });

  it('returns null when any corner is behind the camera', () => {
    const w = 160, h = 90;
    const cam = new THREE.PerspectiveCamera(62, w / h, 0.3, 6000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, -50);
    cam.updateMatrixWorld();
    const mat = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const box = new THREE.Box3(
      new THREE.Vector3(-5, 0, 30), new THREE.Vector3(5, 8, 60), // entirely behind
    );
    expect(projectBox(box, mat, w, h)).toBeNull();
  });
});
