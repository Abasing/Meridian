// MERIDIAN - world/roads.ts
// Road ribbon meshes laid over the (road-flattened) terrain.

import * as THREE from 'three';
import { WorldModel } from '../sim/worldgen';

const SURFACE_TINT: Record<number, number> = {
  0: 0x2e3033, // dry asphalt
  1: 0x2e3033,
  2: 0x5a5148, // gravel
  9: 0xced8e6, // packed snow road
  10: 0x44464a, // concrete
};

export class RoadRenderer {
  private group = new THREE.Group();

  constructor(private worldModel: WorldModel, private scene: THREE.Scene) {}

  buildAll(): void {
    for (const road of this.worldModel.roads.values()) {
      const geom = this.buildRibbon(road.def.id);
      const color = SURFACE_TINT[road.def.surface] ?? 0x33353a;
      const mat = new THREE.MeshStandardMaterial({
        color, roughness: 0.85, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    this.scene.add(this.group);
  }

  private buildRibbon(roadId: string): THREE.BufferGeometry {
    const road = this.worldModel.roads.get(roadId)!;
    const n = road.spline.sampleCount;
    const closed = road.def.closed;
    const halfW = road.def.width * 0.5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < n; i++) {
      const s = road.spline.sampleS(i);
      const p = road.spline.samplePos(i);
      const nrm = road.spline.normalAt(s);
      const y = road.elev[i] + 0.09;
      positions.push(p.x + nrm.x * halfW, y, p.y + nrm.y * halfW);
      positions.push(p.x - nrm.x * halfW, y, p.y - nrm.y * halfW);
      uvs.push(0, s / road.def.width, 1, s / road.def.width);
    }

    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = i * 2 + 1;
      const c = ((i + 1) % n) * 2, d = ((i + 1) % n) * 2 + 1;
      indices.push(a, c, b, b, c, d);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    return geom;
  }
}
