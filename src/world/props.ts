// MERIDIAN - world/props.ts
// Deterministic world population: trees (2 LODs), rocks, city buildings with
// night windows, streetlights, airfield infrastructure, landmark structures at
// discovery sites. All instanced — a handful of draw calls for thousands of
// objects. Placement rejects roads, city cores, steep slopes and water.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WorldModel, DISCOVERIES, AIRFIELDS, SEA_LEVEL } from '../sim/worldgen';
import { PROPERTIES } from '../sim/progression';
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
  /** Solid structure meshes suitable as HiZ occluders (city, airfields, landmarks). */
  private occluderList: THREE.Mesh[] = [];
  /** Meshes registered as HiZ occluders; the game layer registers them. */
  solidMeshes(): readonly THREE.Mesh[] { return this.occluderList; }

  private group = new THREE.Group();
  private buildingMat: THREE.MeshStandardMaterial;
  private densityMul = 1;

  // far-city impostors: real merged mesh swaps to camera-facing instanced
  // quads beyond IMPOSTOR_FAR_M (hysteresis back at IMPOSTOR_NEAR_M)
  private cityBuildings: Array<{ x: number; y: number; z: number; w: number; d: number; h: number; color: number }> = [];
  private cityMesh: THREE.Mesh | null = null;
  private cityImpostors: THREE.InstancedMesh | null = null;
  private cityImpostorMats: THREE.Matrix4[] = [];
  private impostorMode = false;
  private lastBillboardPos = { x: NaN, z: NaN };
  private static readonly IMPOSTOR_FAR_M = 1250;
  private static readonly IMPOSTOR_NEAR_M = 1120;

  /** Per-frame impostor swap + billboard update (cheap when near the city). */
  updateCityImpostors(camX: number, camZ: number): void {
    if (!this.cityMesh || !this.cityImpostors) return;
    const d = Math.hypot(camX, camZ); // city grid is centered at the origin
    if (!this.impostorMode && d > PropsWorld.IMPOSTOR_FAR_M) {
      this.impostorMode = true;
      this.cityMesh.visible = false;
      this.cityImpostors.visible = true;
    } else if (this.impostorMode && d < PropsWorld.IMPOSTOR_NEAR_M) {
      this.impostorMode = false;
      this.cityMesh.visible = true;
      this.cityImpostors.visible = false;
    }
    // billboard toward the camera; re-aim when the camera moves (orientation
    // shifts are sub-pixel at 1 km+, so movement is the only trigger)
    if (this.impostorMode &&
      (Math.abs(camX - this.lastBillboardPos.x) > 3 || Math.abs(camZ - this.lastBillboardPos.z) > 3)) {
      this.lastBillboardPos.x = camX;
      this.lastBillboardPos.z = camZ;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const up = new THREE.Vector3(0, 1, 0);
      const pos = new THREE.Vector3();
      const scale = new THREE.Vector3();
      for (let i = 0; i < this.cityBuildings.length; i++) {
        const b = this.cityBuildings[i];
        const yaw = Math.atan2(camX - b.x, camZ - b.z);
        q.setFromAxisAngle(up, yaw);
        pos.set(b.x, b.y + b.h / 2, b.z);
        scale.set(b.w, b.h, 1);
        m.compose(pos, q, scale);
        this.cityImpostorMats[i] = m.clone();
        this.cityImpostors.setMatrixAt(i, m);
      }
      this.cityImpostors.instanceMatrix.needsUpdate = true;
    }
  }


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
    this.initGrass();
    this.buildCity(rng);
    this.buildAirfields();
    this.buildLandmarks();
    this.buildProperties();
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
    const impostorGeom = mergeGeometries([quadA, quadB]);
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
    this.cityBuildings = blockPositions.slice();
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
    const merged = mergeGeometries(geoms);
    for (const g of geoms) g.dispose();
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
      this.occluderList.push(mesh);
      this.cityMesh = mesh;
      this.buildCityImpostor();
    }
  }

  /**
   * Far-city impostors: one camera-facing quad per building with a baked
   * facade texture (albedo windows + separate lit-window emissive map).
   * Visible only beyond ~1.2 km where individual buildings are sub-pixel;
   * the real merged mesh renders inside that ring.
   */
  private buildCityImpostor(): void {
    if (this.cityImpostors) {
      this.cityImpostors.geometry.dispose();
      (this.cityImpostors.material as THREE.Material).dispose();
      this.group.remove(this.cityImpostors);
      this.cityImpostors = null;
    }
    if (!this.cityBuildings.length) return;
    const rng = new Rng(0xfaceade);
    // albedo: facade + dark window grid; emissive: subset of lit windows
    const W = 96, H = 192;
    const albedo = document.createElement('canvas');
    albedo.width = W; albedo.height = H;
    const emissive = document.createElement('canvas');
    emissive.width = W; emissive.height = H;
    const a = albedo.getContext('2d')!;
    const e = emissive.getContext('2d')!;
    a.fillStyle = '#9a9a9a'; a.fillRect(0, 0, W, H);
    e.fillStyle = '#000000'; e.fillRect(0, 0, W, H);
    for (let y = 5; y < H - 8; y += 13) {
      for (let x = 5; x < W - 8; x += 15) {
        a.fillStyle = '#2b3038';
        a.fillRect(x, y, 9, 8);
        if (rng.chance(0.28)) {
          e.fillStyle = rng.chance(0.7) ? '#ffd9a0' : '#cfe4ff';
          e.fillRect(x, y, 9, 8);
        }
      }
    }
    const albedoTex = new THREE.CanvasTexture(albedo);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    const emissiveTex = new THREE.CanvasTexture(emissive);
    emissiveTex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: albedoTex, emissiveMap: emissiveTex, emissive: 0xffffff, emissiveIntensity: 0,
      roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide,
    });
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.translate(0, 0.5, 0); // base-anchored: scale.y = building height
    const inst = new THREE.InstancedMesh(geom, mat, this.cityBuildings.length);
    const colors = new Float32Array(this.cityBuildings.length * 3);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    this.cityImpostorMats = [];
    for (let i = 0; i < this.cityBuildings.length; i++) {
      const b = this.cityBuildings[i];
      // initial orientation: face +Z (re-aimed on the first camera move)
      m.identity().compose(
        new THREE.Vector3(b.x, b.y + b.h / 2, b.z),
        new THREE.Quaternion(),
        new THREE.Vector3(b.w, b.h, 1),
      );
      inst.setMatrixAt(i, m);
      this.cityImpostorMats[i] = m.clone();
      col.setHex(b.color);
      colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    }
    inst.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    inst.visible = false; // impostors appear only when the real mesh is hidden
    inst.frustumCulled = false;
    this.group.add(inst);
    this.cityImpostors = inst;
  }

  /** Night mode: impostor windows follow the real buildings' glow. */
  setImpostorNight(nightFactor: number): void {
    if (this.cityImpostors) {
      (this.cityImpostors.material as THREE.MeshStandardMaterial).emissiveIntensity = nightFactor * 1.6;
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
      this.occluderList.push(runway);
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
      this.occluderList.push(hangar);
      const tower = new THREE.Mesh(
        new THREE.BoxGeometry(8, 16, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a8275, roughness: 0.85 }),
      );
      tower.position.set(hx + 24 * Math.cos(af.heading), h + 8, hz + 24 * Math.sin(af.heading));
      tower.castShadow = true;
      this.group.add(tower);
      this.occluderList.push(tower);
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
      this.occluderList.push(mesh);
    }
  }


  /** Night mode: building windows light up (real mesh + impostors). */
  // ---- grass micro-detail (the biggest 'alive' cue from reference scenes):
  // instanced tufts + flowers on grass surfaces, refreshed near the player
  private grassTufts: THREE.InstancedMesh | null = null;
  private grassFlowers: THREE.InstancedMesh | null = null;
  private grassLastCell: { cx: number; cz: number } | null = null;

  private initGrass(): void {
    const blade = new THREE.ConeGeometry(0.5, 1.6, 4);
    blade.translate(0, 0.8, 0);
    const blade2 = blade.clone(); blade2.rotateY(2.1); blade2.scale(0.8, 1.1, 0.8);
    const blade3 = blade.clone(); blade3.rotateY(4.2); blade3.scale(0.9, 0.9, 0.9);
    const tuft = mergeGeometries([blade, blade2, blade3]);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x4e8a3a, roughness: 0.9 });
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xe8c94a, roughness: 0.8 });
    this.grassTufts = new THREE.InstancedMesh(tuft as THREE.BufferGeometry, tuftMat, 1400);
    this.grassFlowers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.18, 6, 5), flowerMat, 200);
    this.grassTufts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.grassFlowers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.grassTufts.frustumCulled = false;
    this.grassFlowers.frustumCulled = false;
    this.group.add(this.grassTufts, this.grassFlowers);
    this.updateGrass(0, 0, true);
  }

  /**
   * Deterministic per-cell grass scatter: for each 40m world cell within
   * 320m of the player, hash-scatter 10 candidate tufts — no storage,
   * infinite coverage, refreshed only when the player crosses a cell.
   * Filters: grassy biome, above water, off roads, below treeline.
   */
  updateGrass(playerX: number, playerZ: number, force = false): void {
    if (!this.grassTufts || !this.grassFlowers) return;
    const CELL = 40;
    const cx = Math.floor(playerX / CELL), cz = Math.floor(playerZ / CELL);
    const last = this.grassLastCell;
    if (!force && last && last.cx === cx && last.cz === cz) return;
    this.grassLastCell = { cx: cx, cz: cz };

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let nT = 0, nF = 0;
    for (let dz = -8; dz <= 8 && nT < 1400; dz++) {
      for (let dx = -8; dx <= 8 && nT < 1400; dx++) {
        if (dx * dx + dz * dz > 64) continue; // within the radius disc
        const wx = (cx + dx) * CELL, wz = (cz + dz) * CELL;
        const rng = new Rng((BigInt(cx + dx) * 73856093n) ^ (BigInt(cz + dz) * 19349663n) ^ 0x6e776en);
        for (let i = 0; i < 10; i++) {
          const x = wx + rng.range(0, CELL), z = wz + rng.range(0, CELL);
          const region = this.w.regionAt(x, z);
          const biome = region?.biome ?? 'temperate';
          if (biome !== 'temperate' && biome !== 'coast' && biome !== 'forest') continue;
          const h = this.w.terrainHeight(x, z);
          if (h < SEA_LEVEL + 1.5 || h > 380) continue;
          const near = this.w.nearestRoad(x, z);
          if (near && near.dist < near.road.def.width * 0.5 + 2.5) continue;
          const scale = rng.range(0.7, 1.5);
          const rot = rng.range(0, Math.PI * 2);
          const flower = rng.chance(0.12);
          q.setFromAxisAngle(up, rot);
          if (flower && nF < 200) {
            m.compose(new THREE.Vector3(x, h + 0.9 * scale, z), q, new THREE.Vector3(scale, scale, scale));
            this.grassFlowers.setMatrixAt(nF++, m);
          } else if (nT < 1400) {
            m.compose(new THREE.Vector3(x, h, z), q, new THREE.Vector3(scale, scale, scale));
            this.grassTufts.setMatrixAt(nT++, m);
          }
        }
      }
    }
    this.grassTufts.count = nT;
    this.grassFlowers.count = nF;
    this.grassTufts.instanceMatrix.needsUpdate = true;
    this.grassFlowers.instanceMatrix.needsUpdate = true;
  }

  setNight(nightFactor: number): void {
    this.buildingMat.emissiveIntensity = nightFactor * 1.6;
    this.setImpostorNight(nightFactor);
  }

  /** Simple physics for the city: approximate buildings as static boxes. */
  addCityPhysics(rapierWorld: import('@dimforge/rapier3d-compat').World, rapier: typeof import('@dimforge/rapier3d-compat')): void {
    void rapierWorld; void rapier; // implemented when collision polish lands
  }

  /**
   * Physical structures at every property site (Harborview Garage,
   * Verdanwood Outpost, Cinderpeak Chalet, Oskaran Depot, Aldermere
   * Boathouse) so the buyable facilities are real places in the world —
   * fast travel and rent collection land somewhere visible. Distinct
   * silhouette per property; signpost with the name.
   */
  private buildProperties(): void {
    const bodyMat = (hex: number) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.9 });
    for (const prop of PROPERTIES) {
      const h = this.w.terrainHeight(prop.pos.x, prop.pos.z);
      const g = new THREE.Group();
      g.position.set(prop.pos.x, h, prop.pos.z);
      const id = prop.id;
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.y = ry;
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
        if (y > 1.5 && geo.getAttribute('position').count < 500) this.occluderList.push(m);
        return m;
      };
      if (id === 'harbor_garage') {
        // wide dockside workshop: low hall + big door + flat roof
        const wall = bodyMat(0x7d746a);
        add(new THREE.BoxGeometry(18, 7, 12), wall, 0, 3.5, 0);
        add(new THREE.BoxGeometry(18.4, 0.5, 12.4), bodyMat(0x5d626e), 0, 7.2, 0);
        add(new THREE.BoxGeometry(7, 5.2, 0.4), bodyMat(0x3d6fa8), 0, 2.6, 6.1);
        for (const dx of [-6, 0, 6]) add(new THREE.BoxGeometry(0.25, 5.5, 0.25), wall, dx, 2.75, 6.3);
      } else if (id === 'verdanwood_outpost') {
        // log cabin with gabled roof
        const log = bodyMat(0x6b5138);
        add(new THREE.BoxGeometry(11, 4.5, 8), log, 0, 2.25, 0);
        add(new THREE.ConeGeometry(8.2, 3.2, 4), bodyMat(0x4a3826), 0, 6.4, 0, Math.PI / 4);
        add(new THREE.BoxGeometry(1.6, 2.6, 0.3), bodyMat(0x2f6f4f), 0, 1.3, 4.1);
      } else if (id === 'cinderpeak_chalet') {
        // alpine chalet: steep pitched roof, snow-cap windows
        add(new THREE.BoxGeometry(13, 5, 10), bodyMat(0x8a6f52), 0, 2.5, 0);
        add(new THREE.ConeGeometry(9.4, 4.4, 4), bodyMat(0xe8e6e0), 0, 7.2, 0, Math.PI / 4);
        for (const dx of [-4, 4]) {
          add(new THREE.BoxGeometry(2.4, 1.6, 0.3), bodyMat(0xffd9a0), dx, 3.4, 5.1);
        }
        add(new THREE.BoxGeometry(1.8, 2.8, 0.3), bodyMat(0x28282e), 0, 1.4, 5.1);
      } else if (id === 'oskaran_depot') {
        // desert hangar: arched quonset roof + sand berm
        const arch = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 16, 12, 1, false, 0, Math.PI), bodyMat(0xb3591e));
        arch.rotation.set(Math.PI / 2, 0, 0);
        arch.position.set(0, 0, 0);
        arch.castShadow = true;
        g.add(arch);
        this.occluderList.push(arch);
        add(new THREE.BoxGeometry(16, 1.2, 14), bodyMat(0xc2996a), 0, 0.4, 0);
        add(new THREE.BoxGeometry(6, 4.4, 0.4), bodyMat(0x6a523a), 0, 2.2, 6.2);
      } else if (id === 'aldermere_boathouse') {
        // cliffside boathouse: timber shed + slipway
        add(new THREE.BoxGeometry(10, 5.5, 9), bodyMat(0x71675a), 0, 2.75, 0);
        add(new THREE.BoxGeometry(10.8, 0.5, 9.8), bodyMat(0x37414d), 0, 5.7, 0);
        add(new THREE.BoxGeometry(3.4, 4.2, 0.4), bodyMat(0x1f6feb), 0, 2.1, 4.6);
        add(new THREE.BoxGeometry(4.5, 0.4, 12), bodyMat(0x5d5245), 0, 0.3, 11);
      }
      // signpost with a name plate (readable at fast-travel arrival)
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.6, 0.22), bodyMat(0x4a4436));
      post.position.set(8.5, 1.3, 8.5);
      post.castShadow = true;
      g.add(post);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.8, 0.12), bodyMat(0xe0a13a));
      plate.position.set(8.5, 2.3, 8.5);
      g.add(plate);
      this.group.add(g);
    }
  }
}
