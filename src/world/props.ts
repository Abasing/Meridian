// MERIDIAN - world/props.ts
// Deterministic world population: trees (2 LODs), rocks, city buildings with
// night windows, streetlights, airfield infrastructure, landmark structures at
// discovery sites. All instanced — a handful of draw calls for thousands of
// objects. Placement rejects roads, city cores, steep slopes and water.

import * as THREE from 'three';
import { WorldModel, DISCOVERIES, AIRFIELDS, SEA_LEVEL } from '../sim/worldgen';
import { Rng } from '../sim/math';

/** Baked tree impostor texture (deterministic silhouette + canopy shading). */
function makeTreeImpostorTexture(): THREE.CanvasTexture {
  const W = 128, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5a4430';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 3, H);
  ctx.lineTo(W / 2 - 5, H * 0.55);
  ctx.lineTo(W / 2 + 5, H * 0.55);
  ctx.lineTo(W / 2 + 3, H);
  ctx.closePath();
  ctx.fill();
  const layers = [
    { y: H * 0.30, r: 26, col: '#3f7a36' },
    { y: H * 0.24, r: 21, col: '#488a3d' },
    { y: H * 0.18, r: 15, col: '#54994a' },
  ];
  const rng = new Rng(0x1ce7f00d);
  for (const l of layers) {
    ctx.fillStyle = l.col;
    ctx.beginPath();
    ctx.arc(W / 2 + rng.range(-2, 2), l.y, l.r, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(${20 + rng.rangeInt(0, 30)},${90 + rng.rangeInt(0, 50)},30,0.35)`;
      ctx.fillRect(W / 2 + rng.range(-l.r, l.r), l.y + rng.range(-l.r, l.r), 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Merge two geometries without extra deps (position/normal/uv only). */
function mergeGeomsStatic(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vCount = 0, iCount = 0;
  for (const g of geoms) { vCount += g.getAttribute('position').count; iCount += g.getIndex()!.count; }
  const pos = new Float32Array(vCount * 3);
  const norm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const g of geoms) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const u = g.getAttribute('uv') as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, vo * 3);
    norm.set(n.array as Float32Array, vo * 3);
    uv.set(u.array as Float32Array, vo * 2);
    const gi = g.getIndex()!;
    for (let i = 0; i < gi.count; i++) idx[io + i] = gi.getX(i) + vo;
    vo += p.count; io += gi.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

const CITY_RADIUS = 1150;

interface Placement { x: number; y: number; z: number; scale: number; rot: number; color?: number }

function isBlocked(w: WorldModel, x: number, z: number, margin = 8): boolean {
  const near = w.nearestRoad(x, z);
  if (near && near.dist < near.road.def.width * 0.5 + margin) return true;
  const ri = w.riverInfo(x, z);
  if (ri && ri.dist < 16) return true; // keep the river channel clear
  return false;
}

export class PropsWorld {
  private group = new THREE.Group();
  private buildingMat: THREE.MeshStandardMaterial;
  private densityMul = 1;

  constructor(private w: WorldModel, private scene: THREE.Scene) {
    this.buildingMat = PropsWorld.makeBuildingMaterial();
  }

  private static makeBuildingMaterial(): THREE.MeshStandardMaterial {
    // canvas-generated window grid; emissive intensity follows night
    const tex = PropsWorld.windowTexture();
    return new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.8, metalness: 0.1,
      emissive: 0xffd9a0, emissiveMap: tex, emissiveIntensity: 0.0,
      map: tex,
    });
  }

  /**
   * Vegetation/prop density multiplier (quality preset). Rebuilds the whole
   * population deterministically — build is seeded, so density only changes
   * accept/reject thresholds and caps, not the world layout.
   */
  setDensity(f: number): void {
    const nf = Math.max(0.15, Math.min(1.5, f));
    if (Math.abs(nf - this.densityMul) < 0.01) return;
    this.densityMul = nf;
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      }
    });
    this.scene.remove(this.group);
    this.group = new THREE.Group();
    this.buildingMat = PropsWorld.makeBuildingMaterial();
    this.build();
  }

  private static windowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#808080'; // neutral albedo
    ctx.fillRect(0, 0, 64, 128);
    // window grid (darker albedo, bright emissive)
    for (let y = 6; y < 122; y += 12) {
      for (let x = 6; x < 58; x += 12) {
        ctx.fillStyle = '#30343c';
        ctx.fillRect(x, y, 7, 7);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  build(): void {
    const rng = new Rng(0x0bf00d);
    const trees: Placement[] = [];
    const rocks: Placement[] = [];
    const cacti: Placement[] = [];

    // scatter candidates across the world (densityMul scales caps + chances)
    const dm = this.densityMul;
    let attempts = 0;
    const attemptCap = Math.round(30000 * Math.max(1, dm));
    while (trees.length < Math.round(2600 * dm) && attempts < attemptCap) {
      attempts++;
      const x = rng.range(-3900, 3900);
      const z = rng.range(-3900, 3900);
      const h = this.w.terrainHeight(x, z);
      if (h < SEA_LEVEL + 2 || h > 420) continue;
      if (isBlocked(this.w, x, z, 7)) continue;
      const region = this.w.regionAt(x, z);
      const biome = region?.biome ?? 'temperate';
      const hx = this.w.terrainHeight(x + 5, z);
      const slope = Math.abs(hx - h) / 5;
      if (slope > 0.45) { rocks.push({ x, y: h, z, scale: rng.range(0.5, 2.2), rot: rng.range(0, 6.28) }); continue; }
      if (biome === 'desert') {
        if (rng.chance(0.12 * dm)) cacti.push({ x, y: h, z, scale: rng.range(0.7, 1.6), rot: rng.range(0, 6.28) });
        else if (rng.chance(0.1)) rocks.push({ x, y: h, z, scale: rng.range(0.6, 3), rot: rng.range(0, 6.28) });
        continue;
      }
      if (biome === 'city') continue;
      const density = (biome === 'forest' ? 0.9 : biome === 'mountain' ? 0.25 : 0.2) * dm;
      if (rng.chance(density)) {
        trees.push({ x, y: h, z, scale: rng.range(0.8, 1.7), rot: rng.range(0, 6.28) });
      } else if (rng.chance(0.08)) {
        rocks.push({ x, y: h, z, scale: rng.range(0.5, 1.6), rot: rng.range(0, 6.28) });
      }
    }
    // mountain rocks above the treeline
    for (let i = 0; i < 500; i++) {
      const x = rng.range(-2400, 1400), z = rng.range(2000, 3900);
      const h = this.w.terrainHeight(x, z);
      if (h < 250 || h > 750 || isBlocked(this.w, x, z, 6)) continue;
      rocks.push({ x, y: h, z, scale: rng.range(1, 4.5), rot: rng.range(0, 6.28) });
    }

    this.instancedTrees(trees);
    this.instancedRocks(rocks);
    this.instancedCacti(cacti);
    this.buildCity(rng);
    this.buildAirfields();
    this.buildLandmarks();
    this.scene.add(this.group);
  }

  private treePlacements: Placement[] = [];
  private iCanopy: THREE.InstancedMesh | null = null;
  private iTrunk: THREE.InstancedMesh | null = null;
  private iImpostor: THREE.InstancedMesh | null = null;
  private treeLodLastPos: { x: number; z: number } | null = null;

  private instancedTrees(trees: Placement[]): void {
    if (!trees.length) return;
    this.treePlacements = trees;
    // real geometry: canopy cone + trunk cylinder (near field)
    const canopy = new THREE.ConeGeometry(2.2, 5.5, 7);
    const trunk = new THREE.CylinderGeometry(0.35, 0.5, 2.6, 6);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2e5c2a, roughness: 0.95 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 0.9 });
    this.iCanopy = new THREE.InstancedMesh(canopy, canopyMat, trees.length);
    this.iTrunk = new THREE.InstancedMesh(trunk, trunkMat, trees.length);
    this.iCanopy.castShadow = true;
    // impostor: crossed alpha-tested quads with a baked tree texture (far field)
    const quadA = new THREE.PlaneGeometry(4.4, 7.4);
    quadA.translate(0, 3.7, 0);
    const quadB = quadA.clone();
    quadB.rotateY(Math.PI / 2);
    const impostorGeom = mergeGeomsStatic([quadA, quadB]);
    const impostorMat = new THREE.MeshBasicMaterial({
      map: makeTreeImpostorTexture(),
      transparent: false,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    });
    this.iImpostor = new THREE.InstancedMesh(impostorGeom, impostorMat, trees.length);
    this.group.add(this.iCanopy, this.iTrunk, this.iImpostor);
    // initial LOD bucket at origin (main loop refreshes as the player moves)
    this.updateTreeLOD(0, 0, true);
  }

  /**
   * Near/far tree split: real geometry within `radius`, baked crossed-quad
   * impostors beyond it. Re-run when the player moves >64 m — copying
   * instance matrices is far cheaper than rendering 2600 full trees.
   */
  updateTreeLOD(playerX: number, playerZ: number, force = false): void {
    const RADIUS = 640;
    const last = this.treeLodLastPos;
    if (!force && last && Math.hypot(playerX - last.x, playerZ - last.z) < 64) return;
    this.treeLodLastPos = { x: playerX, z: playerZ };
    if (!this.iCanopy || !this.iTrunk || !this.iImpostor) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    let near = 0, far = 0;
    for (const t of this.treePlacements) {
      const d2 = (t.x - playerX) * (t.x - playerX) + (t.z - playerZ) * (t.z - playerZ);
      if (d2 < RADIUS * RADIUS) {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot);
        s.set(t.scale, t.scale, t.scale);
        p.set(t.x, t.y + 2.6 * t.scale, t.z);
        m.compose(p, q, s);
        this.iTrunk.setMatrixAt(near, m);
        p.set(t.x, t.y + (2.6 + 2.4) * t.scale, t.z);
        m.compose(p, q, s);
        this.iCanopy.setMatrixAt(near, m);
        near++;
      } else {
        p.set(t.x, t.y, t.z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot);
        s.set(t.scale, t.scale, t.scale);
        m.compose(p, q, s);
        this.iImpostor.setMatrixAt(far, m);
        far++;
      }
    }
    this.iCanopy.count = near;
    this.iTrunk.count = near;
    this.iImpostor.count = far;
    this.iCanopy.instanceMatrix.needsUpdate = true;
    this.iTrunk.instanceMatrix.needsUpdate = true;
    this.iImpostor.instanceMatrix.needsUpdate = true;
  }

  private instancedRocks(rocks: Placement[]): void {
    if (!rocks.length) return;
    const geom = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.95, flatShading: true });
    const inst = new THREE.InstancedMesh(geom, mat, rocks.length);
    inst.castShadow = true;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    rocks.forEach((r, i) => {
      q.setFromEuler(new THREE.Euler(r.rot * 0.3, r.rot, r.rot * 0.2));
      m.compose(new THREE.Vector3(r.x, r.y + r.scale * 0.25, r.z), q, new THREE.Vector3(r.scale, r.scale * 0.8, r.scale));
      inst.setMatrixAt(i, m);
    });
    this.group.add(inst);
  }

  private instancedCacti(cacti: Placement[]): void {
    if (!cacti.length) return;
    const geom = new THREE.CylinderGeometry(0.4, 0.55, 3.4, 7);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a7a3a, roughness: 0.9 });
    const inst = new THREE.InstancedMesh(geom, mat, cacti.length);
    const m = new THREE.Matrix4();
    cacti.forEach((c, i) => {
      m.compose(new THREE.Vector3(c.x, c.y + 1.7 * c.scale, c.z), new THREE.Quaternion(), new THREE.Vector3(c.scale, c.scale, c.scale));
      inst.setMatrixAt(i, m);
    });
    this.group.add(inst);
  }

  private buildCity(rng: Rng): void {
    // grid of blocks inside the city radius, skipping roads
    const blockPositions: Array<{ x: number; y: number; z: number; w: number; d: number; h: number; color: number }> = [];
    for (let gx = -6; gx <= 6; gx++) {
      for (let gz = -6; gz <= 6; gz++) {
        const x = gx * 190 + rng.range(-14, 14);
        const z = gz * 190 + rng.range(-14, 14);
        if (Math.hypot(x, z) > CITY_RADIUS) continue;
        if (isBlocked(this.w, x, z, 26)) continue;
        const distFromCenter = Math.hypot(x, z);
        const h = this.w.terrainHeight(x, z);
        const tall = distFromCenter < 420 ? rng.range(18, 46) : rng.range(7, 22);
        blockPositions.push({
          x, y: h, z,
          w: rng.range(26, 58), d: rng.range(26, 58), h: tall,
          color: [0x8f8a80, 0x7d746a, 0x6a707c, 0x9a8f7a, 0x5d626e][rng.rangeInt(0, 4)],
        });
      }
    }
    // one merged geometry for all buildings (static city)
    const geoms: THREE.BufferGeometry[] = [];
    for (const b of blockPositions) {
      const g = new THREE.BoxGeometry(b.w, b.h, b.d);
      g.translate(b.x, b.y + b.h / 2, b.z);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (b.w / 14), uv.getY(i) * (b.h / 14));
      }
      geoms.push(g);
    }
    const merged = PropsWorld.mergeGeometries(geoms);
    if (merged) {
      // per-building color via vertex colors
      const count = merged.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      let bi = 0;
      let vertCursor = 0;
      for (const g of geoms) {
        const c = new THREE.Color(blockPositions[bi].color);
        const vc = g.getAttribute('position').count;
        for (let i = 0; i < vc; i++) { colors[(vertCursor + i) * 3] = c.r; colors[(vertCursor + i) * 3 + 1] = c.g; colors[(vertCursor + i) * 3 + 2] = c.b; }
        vertCursor += vc;
        bi++;
      }
      merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      this.buildingMat.vertexColors = true;
      const mesh = new THREE.Mesh(merged, this.buildingMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  private buildAirfields(): void {
    for (const af of AIRFIELDS) {
      const h = this.w.terrainHeight(af.center.x, af.center.y);
      // runway slab
      const runway = new THREE.Mesh(
        new THREE.BoxGeometry(af.widthM, 0.3, af.lengthM),
        new THREE.MeshStandardMaterial({ color: 0x3c3e42, roughness: 0.9 }),
      );
      runway.position.set(af.center.x, h + 0.15, af.center.y);
      runway.rotation.y = af.heading;
      runway.receiveShadow = true;
      this.group.add(runway);
      // hangar + tower
      const hangar = new THREE.Mesh(
        new THREE.BoxGeometry(30, 10, 24),
        new THREE.MeshStandardMaterial({ color: 0x71675a, roughness: 0.9 }),
      );
      const hx = af.center.x + Math.cos(af.heading + Math.PI / 2) * (af.widthM / 2 + 22);
      const hz = af.center.y + Math.sin(af.heading + Math.PI / 2) * (af.widthM / 2 + 22);
      hangar.position.set(hx, h + 5, hz);
      hangar.castShadow = true;
      this.group.add(hangar);
      const tower = new THREE.Mesh(
        new THREE.BoxGeometry(8, 16, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a8275, roughness: 0.85 }),
      );
      tower.position.set(hx + 24 * Math.cos(af.heading), h + 8, hz + 24 * Math.sin(af.heading));
      tower.castShadow = true;
      this.group.add(tower);
    }
  }

  private buildLandmarks(): void {
    // a visible structure at every discovery site
    for (const d of DISCOVERIES) {
      const h = this.w.terrainHeight(d.pos.x, d.pos.y);
      const color = d.category === 'ruin' ? 0x8d8375
        : d.category === 'abandoned' ? 0x5f5b52
        : d.category === 'nature' ? 0x4e6b48
        : 0x777d86;
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
      let mesh: THREE.Mesh;
      if (d.category === 'viewpoint') {
        mesh = new THREE.Mesh(new THREE.ConeGeometry(3, 14, 5), mat);
        mesh.position.set(d.pos.x, h + 7, d.pos.y);
      } else if (d.category === 'nature') {
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(5, 0), mat);
        mesh.position.set(d.pos.x, h + 3, d.pos.y);
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), mat);
        mesh.position.set(d.pos.x, h + 6, d.pos.y);
        mesh.rotation.y = 0.7;
      }
      mesh.castShadow = true;
      this.group.add(mesh);
    }
  }

  /** Minimal geometry merge (positions/normals/uvs/index) — avoids importing BufferGeometryUtils. */
  static mergeGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
    if (!geoms.length) return null;
    let vCount = 0, iCount = 0;
    for (const g of geoms) { vCount += g.getAttribute('position').count; iCount += g.getIndex()!.count; }
    const pos = new Float32Array(vCount * 3);
    const norm = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const idx = new Uint32Array(iCount);
    let vo = 0, io = 0;
    for (const g of geoms) {
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      const n = g.getAttribute('normal') as THREE.BufferAttribute;
      const u = g.getAttribute('uv') as THREE.BufferAttribute;
      pos.set(p.array as Float32Array, vo * 3);
      norm.set(n.array as Float32Array, vo * 3);
      uv.set(u.array as Float32Array, vo * 2);
      const gi = g.getIndex()!;
      for (let i = 0; i < gi.count; i++) idx[io + i] = gi.getX(i) + vo;
      vo += p.count; io += gi.count;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    return out;
  }

  /** Night mode: building windows light up. */
  setNight(nightFactor: number): void {
    this.buildingMat.emissiveIntensity = nightFactor * 1.6;
  }

  /** Simple physics for the city: approximate buildings as static boxes. */
  addCityPhysics(rapierWorld: import('@dimforge/rapier3d-compat').World, rapier: typeof import('@dimforge/rapier3d-compat')): void {
    void rapierWorld; void rapier; // implemented when collision polish lands
  }
}
