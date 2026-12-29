// MERIDIAN - world/tracks.ts
// Persistent tire track rendering: rolling-buffer ribbon mesh laid on the
// terrain. Combined with sim/snow.ts (compaction field) and the surface grip
// model, driving through fresh snow visibly and mechanically changes the world.

import * as THREE from 'three';

const MAX_QUADS = 24000; // ~1.2km of dual-rut track history

export class TrackRenderer {
  private geom: THREE.BufferGeometry;
  private mesh: THREE.Mesh;
  private positions: Float32Array;
  private colors: Float32Array;
  private quads = 0;
  private writeIdx = 0;
  private lastPoint: { x: number; y: number; z: number } | null = null;

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(MAX_QUADS * 6 * 3);
    this.colors = new Float32Array(MAX_QUADS * 6 * 3);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geom.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    const indices = new Uint32Array(MAX_QUADS * 6);
    for (let q = 0; q < MAX_QUADS; q++) {
      const b = q * 6;
      indices.set([b, b + 1, b + 2, b + 2, b + 1, b + 3], q * 6);
    }
    this.geom.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geom.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.72,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.mesh = new THREE.Mesh(this.geom, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  /**
   * Feed wheel contact points as the vehicle moves. Each segment becomes a
   * quad. y values must already sit on the terrain surface.
   */
  addSegment(x: number, y: number, z: number, color: [number, number, number], halfWidth: number, minLength = 0.4): void {
    if (!this.lastPoint) {
      this.lastPoint = { x, y, z };
      return;
    }
    const dx = x - this.lastPoint.x, dz = z - this.lastPoint.z;
    const dist = Math.hypot(dx, dz);
    if (dist < minLength) return;
    // perpendicular in ground plane
    const px = -dz / dist * halfWidth, pz = dx / dist * halfWidth;
    const y0 = this.lastPoint.y, y1 = y;
    const b = this.writeIdx * 18;
    const pos = this.positions;
    // quad: last±perp, now±perp (two triangles, 6 verts)
    pos[b] = this.lastPoint.x + px; pos[b + 1] = y0 + 0.06; pos[b + 2] = this.lastPoint.z + pz;
    pos[b + 3] = this.lastPoint.x - px; pos[b + 4] = y0 + 0.06; pos[b + 5] = this.lastPoint.z - pz;
    pos[b + 6] = x + px; pos[b + 7] = y1 + 0.06; pos[b + 8] = z + pz;
    pos[b + 9] = this.lastPoint.x - px; pos[b + 10] = y0 + 0.06; pos[b + 11] = this.lastPoint.z - pz;
    pos[b + 12] = x - px; pos[b + 13] = y1 + 0.06; pos[b + 14] = z - pz;
    pos[b + 15] = x + px; pos[b + 16] = y1 + 0.06; pos[b + 17] = z + pz;
    const c = this.colors;
    for (let v = 0; v < 6; v++) {
      c[b + v * 3] = color[0]; c[b + v * 3 + 1] = color[1]; c[b + v * 3 + 2] = color[2];
    }
    this.writeIdx = (this.writeIdx + 1) % MAX_QUADS;
    this.quads = Math.min(MAX_QUADS, this.quads + 1);
    this.lastPoint = { x, y, z };
    this.geom.setDrawRange(0, this.quads * 6);
    (this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geom.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  resetTrail(): void {
    this.lastPoint = null;
  }
}
