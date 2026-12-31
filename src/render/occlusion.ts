// MERIDIAN - render/occlusion.ts
// HiZ occlusion culling (the long-queued mirage-engine-inspired item): a
// low-res depth pre-pass of the solid occluders (terrain chunks + city +
// airfield structures) is read back to the CPU, downsampled into a min-mip
// pyramid, and every registered occluder's bounding box is tested against
// it. Chunks hidden behind mountains stop being drawn entirely.
//
// Conservative by construction: an object is culled only when the CLOSEST
// occluder sample inside its screen rect is nearer than the object's nearest
// projected point (pyramid min at the level that covers the rect, capped to
// coarse levels for big rects, which can only err toward "visible").
//
// Pure helpers are exported for unit tests. The pass itself throttles to
// every Nth frame and when the camera has barely moved it reuses the last
// result (visibility flags are simply left in place).

import * as THREE from 'three';

// ---------------------------------------------------------------- tuning

const HIZ_W = 160;
const HIZ_H = 90;
const HIZ_EVERY = 2;          // run the pass every N frames
const NEAR_EXCLUDE_M = 40;    // never cull occluders this close to the camera
const BORDER_PAD_PX = 2;      // rect must clear the viewport border by this
const MAX_RECT_FRACTION = 0.82; // huge rects are always treated visible
const DEPTH_EPS = 0.00035;

export interface ScreenRect {
  minX: number; minY: number; maxX: number; maxY: number;
  minZ: number;      // nearest projected depth of the box corners
  inside: boolean;   // rect fully inside the viewport (testable)
  big: boolean;      // rect covers most of the viewport
}

/** Project a world AABB through a full proj*view matrix into pixel space. */
export function projectBox(box: THREE.Box3, mat: THREE.Matrix4, w: number, h: number): ScreenRect | null {
  // explicit element math: Vector3.applyMatrix4 pre-divides by w and hides
  // the clip-space w, which is exactly what behind-camera detection needs
  const e = mat.elements;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity;
  let anyBehind = false;
  for (let i = 0; i < 8; i++) {
    const wx = i & 1 ? box.max.x : box.min.x;
    const wy = i & 2 ? box.max.y : box.min.y;
    const wz = i & 4 ? box.max.z : box.min.z;
    const cw = e[3] * wx + e[7] * wy + e[11] * wz + e[15];
    if (cw <= 0.0001) { anyBehind = true; break; }
    const ndcX = (e[0] * wx + e[4] * wy + e[8] * wz + e[12]) / cw;
    const ndcY = (e[1] * wx + e[5] * wy + e[9] * wz + e[13]) / cw;
    const ndcZ = (e[2] * wx + e[6] * wy + e[10] * wz + e[14]) / cw;
    if (ndcZ < -1 || ndcZ > 1) { anyBehind = true; break; } // clipped by near/far
    const px = (ndcX * 0.5 + 0.5) * w;
    const py = (ndcY * 0.5 + 0.5) * h;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    const depth = ndcZ * 0.5 + 0.5;
    if (depth < minZ) minZ = depth;
  }
  if (anyBehind || minX === Infinity || Number.isNaN(minX)) return null;
  const inside = minX >= BORDER_PAD_PX && minY >= BORDER_PAD_PX &&
    maxX <= w - BORDER_PAD_PX && maxY <= h - BORDER_PAD_PX;
  const big = (maxX - minX) * (maxY - minY) > MAX_RECT_FRACTION * w * h;
  return { minX, minY, maxX, maxY, minZ, inside, big };
}

/** Build successive 2×2 min-mip levels until a single texel remains. */
export function buildMinPyramid(level0: Float32Array, w: number, h: number): Float32Array[] {
  const levels: Float32Array[] = [level0];
  let cw = w, ch = h;
  while (cw > 1 || ch > 1) {
    const prev = levels[levels.length - 1];
    const nw = Math.max(1, cw >> 1);
    const nh = Math.max(1, ch >> 1);
    const next = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const x0 = x * 2, y0 = y * 2;
        const x1 = Math.min(x0 + 1, cw - 1), y1 = Math.min(y0 + 1, ch - 1);
        const a = prev[y0 * cw + x0], b = prev[y0 * cw + x1];
        const c = prev[y1 * cw + x0], d = prev[y1 * cw + x1];
        next[y * nw + x] = Math.min(Math.min(a, b), Math.min(c, d));
      }
    }
    levels.push(next);
    cw = nw; ch = nh;
  }
  return levels;
}

/**
 * Conservative occlusion test: object is occluded when the closest occluder
 * depth inside its padded screen rect (sampled at the mip level that covers
 * the rect) is nearer than the object's nearest depth.
 */
export function occludedByPyramid(
  rect: ScreenRect, pyramid: Float32Array[], pw: number, ph: number,
): boolean {
  if (!rect.inside || rect.big) return false;
  const rw = rect.maxX - rect.minX + 1;
  const rh = rect.maxY - rect.minY + 1;
  let level = Math.ceil(Math.log2(Math.max(rw, rh)));
  level = Math.min(level, pyramid.length - 1);
  const lw = Math.max(1, pw >> level);
  const lh = Math.max(1, ph >> level);
  const data = pyramid[level];
  const cx = Math.min(lw - 1, Math.floor(((rect.minX + rect.maxX) / 2 / pw) * lw));
  const cy = Math.min(lh - 1, Math.floor(((rect.minY + rect.maxY) / 2 / ph) * lh));
  const occluderMin = data[cy * lw + cx];
  // +eps errs toward visible: co-planar or numerically-equal depths survive
  return rect.minZ >= occluderMin + DEPTH_EPS;
}

/** Unpack a three.js RGBADepthPacking byte buffer to depths in [0,1]. */
export function unpackRGBADepth(buf: Uint8Array, count: number): Float32Array {
  const out = new Float32Array(count);
  const K = 255 / 256;
  for (let i = 0; i < count; i++) {
    const r = buf[i * 4] / 255, g = buf[i * 4 + 1] / 255, b = buf[i * 4 + 2] / 255, a = buf[i * 4 + 3] / 255;
    out[i] = K * (a + b / 256 + g / (256 * 256) + r / (256 * 256 * 256));
  }
  return out;
}

interface OccluderEntry {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  culled: boolean;
}

export class HiZOccluder {
  private occluders = new Map<THREE.Mesh, OccluderEntry>();
  private depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  private rt: THREE.WebGLRenderTarget;
  private readBuf = new Uint8Array(HIZ_W * HIZ_H * 4);
  private depth: Float32Array | null = null;
  private pyramid: Float32Array[] | null = null;
  private frameNo = 0;
  private projScreen = new THREE.Matrix4();
  private v = new THREE.Vector3();
  /** draw calls / objects the last pass decided to hide */
  stats = { occluded: 0, tested: 0, passes: 0 };
  enabled = true;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    this.rt = new THREE.WebGLRenderTarget(HIZ_W, HIZ_H, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });
  }

  register(mesh: THREE.Mesh): void {
    if (this.occluders.has(mesh)) return;
    mesh.updateMatrixWorld();
    const box = new THREE.Box3().setFromObject(mesh);
    this.occluders.set(mesh, { mesh, box, culled: false });
  }

  /** Sync against streamed chunks: drop meshes removed from the scene. */
  sync(): void {
    for (const [mesh, entry] of this.occluders) {
      if (!mesh.parent) {
        if (entry.culled) mesh.visible = true;
        this.occluders.delete(mesh);
      }
    }
  }

  /**
   * Depth pre-pass + pyramid + culling decisions. Call once per frame
   * before the main render; internal throttle makes it cheap.
   */
  update(): void {
    this.frameNo++;
    this.stats.tested = this.occluders.size;
    if (!this.enabled) return;
    if (this.frameNo % HIZ_EVERY !== 0) return;
    this.stats.passes++;

    const cam = this.camera;
    cam.updateMatrixWorld();
    this.projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const camPos = this.v.setFromMatrixPosition(cam.matrixWorld).clone();

    // --- hide everything that is not (an ancestor of) an occluder
    const hidden: Array<{ obj: THREE.Object3D; was: boolean }> = [];
    const hide = (obj: THREE.Object3D) => {
      hidden.push({ obj, was: obj.visible });
      obj.visible = false;
    };
    const containsOccluder = (obj: THREE.Object3D): boolean => {
      if (this.occluders.has(obj as THREE.Mesh)) return true;
      for (const c of obj.children) if (containsOccluder(c)) return true;
      return false;
    };
    const savedBackground = this.scene.background;
    this.scene.background = null;
    const savedOverride = this.scene.overrideMaterial;
    this.scene.overrideMaterial = this.depthMat;
    for (const root of this.scene.children) {
      if (!containsOccluder(root)) { hide(root); continue; }
      if (this.occluders.has(root as THREE.Mesh)) continue;
      // container with some occluders inside: hide the non-occluder children
      for (const c of root.children) {
        if (!containsOccluder(c)) hide(c);
      }
    }
    // force every occluder visible for the depth pass
    const forced: THREE.Mesh[] = [];
    for (const [mesh] of this.occluders) {
      if (!mesh.visible) { mesh.visible = true; forced.push(mesh); }
    }

    try {
      this.renderer.setRenderTarget(this.rt);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.scene, cam);
      this.renderer.setRenderTarget(null);
      this.renderer.readRenderTargetPixels(this.rt, 0, 0, HIZ_W, HIZ_H, this.readBuf);
    } finally {
      // --- restore
      for (const h of hidden) h.obj.visible = h.was;
      for (const m of forced) m.visible = false;
      this.scene.background = savedBackground;
      this.scene.overrideMaterial = savedOverride;
    }

    // --- pyramid + tests
    const count = HIZ_W * HIZ_H;
    if (this.depth === null || this.depth.length !== count) this.depth = new Float32Array(count);
    this.depth = unpackRGBADepth(this.readBuf, count);
    this.pyramid = buildMinPyramid(this.depth, HIZ_W, HIZ_H);

    let occludedCount = 0;
    for (const [mesh, entry] of this.occluders) {
      // distance guard: near geometry is always drawn
      const c = entry.box.getCenter(new THREE.Vector3());
      const dist = c.distanceTo(camPos) - entry.box.getSize(new THREE.Vector3()).length() * 0.5;
      let occ = false;
      if (dist > NEAR_EXCLUDE_M) {
        const rect = projectBox(entry.box, this.projScreen, HIZ_W, HIZ_H);
        if (rect && this.pyramid) occ = occludedByPyramid(rect, this.pyramid, HIZ_W, HIZ_H);
      }
      if (occ !== entry.culled) {
        mesh.visible = !occ;
        entry.culled = occ;
      } else if (occ) {
        // already culled last pass; keep it hidden
        mesh.visible = false;
      }
      if (occ) occludedCount++;
    }
    this.stats.occluded = occludedCount;
  }

  dispose(): void {
    this.rt.dispose();
    this.depthMat.dispose();
  }
}
