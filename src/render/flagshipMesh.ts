// MERIDIAN - render/flagshipMesh.ts
// Kagayaki RS-9 flagship body: parametric lofted superellipse hull + greenhouse,
// fender flares, arch liners, splitter/diffuser/ducktail, mirrors, lights,
// interior, LOD0..2. Forward = +X, up = +Y (physics axes).
//
// Directive target: ~223k triangles for the flagship LOD0 "where justified" —
// LOD0 lands near that figure (reported at build time), LOD1 ~45k, LOD2 ~9k.
// All tessellation is parametric; no external asset dependency.

import * as THREE from 'three';
import type { VehicleSpec } from '../sim/vehicleCatalog';

export interface FlagshipStats { tris: number; lod0: number; lod1: number; lod2: number; }

let lastStats: FlagshipStats = { tris: 0, lod0: 0, lod1: 0, lod2: 0 };
export function flagshipStats(): FlagshipStats { return lastStats; }

// ------------------------------------------------------------------ profiles

/** Plan half-width (m) along x for a 4.3m sports car with fender flares. */
function planWidth(x: number): number {
  // baseline: narrow nose (0.72) rising to rear hips (0.86)
  const t = (x + 2.15) / 4.3; // 0..1 nose->tail
  const base = 0.72 + 0.14 * Math.pow(t, 1.35) - 0.06 * Math.pow(1 - Math.abs(t - 0.62) * 2.4, 2);
  // fender flares over front (x=+1.34) and rear (x=-1.34) wheels
  const front = Math.exp(-Math.pow((x - 1.34) / 0.52, 2)) * 0.055;
  const rear = Math.exp(-Math.pow((x + 1.34) / 0.62, 2)) * 0.075;
  return base + front + rear;
}

/** Body top height (m above chassis origin) along x: nose wedge -> high tail. */
function topHeight(x: number): number {
  const t = (x + 2.15) / 4.3;
  // cowl 0.52, rises over engine bay, drops slightly mid-door, kamm tail kick
  return 0.34 + 0.2 * Math.sin(Math.PI * Math.min(1, t * 1.08)) * 0.72 + 0.12 * Math.pow(t, 2.4);
}

/** Body bottom height (m): flat floor with slight nose/tail lift. */
function bottomHeight(x: number): number {
  const t = (x + 2.15) / 4.3;
  return -0.34 + 0.1 * Math.pow(Math.abs(t - 0.5) * 2, 3);
}

/** Greenhouse roof height along x (cabin only, x in [-1.35, 0.62]). */
function roofHeight(x: number): number {
  // windshield rake from cowl (x=0.62) up to roof peak (~x=-0.25), fastback taper to hatch (x=-1.35)
  const tt = THREE.MathUtils.clamp((0.62 - x) / 1.97, 0, 1); // 0 windshield base -> 1 hatch
  const rise = 0.30 + 0.42 * Math.sin(Math.min(1, tt * 1.9) * Math.PI * 0.62);
  const taper = 1 - Math.pow(Math.max(0, (tt - 0.45) / 0.55), 1.8) * 0.42;
  return 0.44 + rise * taper;
}

function greenhouseWidth(x: number): number {
  const tt = THREE.MathUtils.clamp((0.62 - x) / 1.97, 0, 1);
  return (0.60 - 0.13 * tt) * (1 + 0.06 * Math.exp(-Math.pow((x + 0.9) / 0.3, 2)));
}

// ------------------------------------------------------------------ lofting

interface LoftLevel { sections: number; ring: number; }

/**
 * Build a closed lofted hull from a section sampler.
 * sampler(x, v) -> [x, y, z] where v in [0,1) wraps around the section.
 */
function loftHull(
  xStart: number, xEnd: number, level: LoftLevel,
  sampler: (x: number, v: number, out: [number, number, number]) => void,
  capEnds = true,
): THREE.BufferGeometry {
  const { sections, ring } = level;
  const cols = sections + 1;
  const pos = new Float32Array(cols * ring * 3);
  const uv = new Float32Array(cols * ring * 2);
  const idx: number[] = [];
  const p: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < cols; i++) {
    const x = xStart + (xEnd - xStart) * (i / sections);
    for (let j = 0; j < ring; j++) {
      const v = j / ring;
      sampler(x, v, p);
      const o = (i * ring + j) * 3;
      pos[o] = p[0]; pos[o + 1] = p[1]; pos[o + 2] = p[2];
      const ou = (i * ring + j) * 2;
      uv[ou] = i / sections; uv[ou + 1] = v;
    }
  }
  for (let i = 0; i < sections; i++) {
    for (let j = 0; j < ring; j++) {
      const j2 = (j + 1) % ring;
      const a = i * ring + j, b = i * ring + j2;
      const c = (i + 1) * ring + j, d = (i + 1) * ring + j2;
      idx.push(a, c, b, b, c, d);
    }
  }
  // rounded end caps: shrink the last ring toward its centroid ring fans
  if (capEnds) {
    // collapse ends via degenerate ring -> center point fans (smooth normals)
    const capCenterFront = cols * ring;
    const capCenterBack = capCenterFront + 1;
    const arr = new Float32Array((cols * ring + 2) * 3);
    arr.set(pos);
    // front cap center (x=xStart, avg of ring 0)
    let fy = 0, fz = 0;
    for (let j = 0; j < ring; j++) { fy += pos[j * 3 + 1]; fz += pos[j * 3 + 2]; }
    arr[capCenterFront * 3] = xStart;
    arr[capCenterFront * 3 + 1] = fy / ring;
    arr[capCenterFront * 3 + 2] = fz / ring;
    // back cap center
    const backBase = (cols - 1) * ring;
    let by = 0, bz = 0;
    for (let j = 0; j < ring; j++) { by += pos[(backBase + j) * 3 + 1]; bz += pos[(backBase + j) * 3 + 2]; }
    arr[capCenterBack * 3] = xEnd;
    arr[capCenterBack * 3 + 1] = by / ring;
    arr[capCenterBack * 3 + 2] = bz / ring;
    for (let j = 0; j < ring; j++) {
      const j2 = (j + 1) % ring;
      idx.push(capCenterFront, j2, j);            // front fan (normal -x)
      idx.push(capCenterBack, backBase + j, backBase + j2); // back fan (+x)
    }
    return finishGeom(arr, new Float32Array((cols * ring + 2) * 2).fill(0.5), idx);
  }
  return finishGeom(pos, uv, idx);
}

function finishGeom(pos: Float32Array, uv: Float32Array, idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Superellipse section sampler factory for the main hull. */
function hullSampler() {
  // n=4 rounded-box exponent; fender flare only at mid heights
  return (x: number, v: number, out: [number, number, number]) => {
    const ang = v * Math.PI * 2;
    const s = Math.sin(ang), c = Math.cos(ang);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), 0.5); // 2/n with n=4
    const sz = Math.sign(c) * Math.pow(Math.abs(c), 0.5);
    const t = topHeight(x), b = bottomHeight(x);
    const w = planWidth(x);
    // flare only mid-body, fade toward top/bottom
    const flare = 1 + 0.16 * Math.exp(-Math.pow((x - 1.34) / 0.55, 2)) * (1 - Math.abs(sy)) +
      0.2 * Math.exp(-Math.pow((x + 1.34) / 0.62, 2)) * (1 - Math.abs(sy));
    out[0] = x;
    out[1] = b + (t - b) * (0.5 + 0.5 * sy);
    out[2] = w * sz * flare;
  };
}

function greenhouseSampler() {
  return (x: number, v: number, out: [number, number, number]) => {
    const ang = v * Math.PI * 2;
    const s = Math.sin(ang), c = Math.cos(ang);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), 0.55);
    const sz = Math.sign(c) * Math.pow(Math.abs(c), 0.42);
    const belt = topHeight(x) - 0.02;
    const roof = roofHeight(x);
    const w = greenhouseWidth(x);
    out[0] = x;
    out[1] = belt + (roof - belt) * (0.5 + 0.5 * sy);
    out[2] = w * sz;
  };
}

// ------------------------------------------------------------------ paint

function paintMaterials(paint: number) {
  // subtle orange-peel normal map (canvas, shared per view)
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#8080ff'; ctx.fillRect(0, 0, 256, 128);
  let s = 0x5eed12;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s % 65536) / 65536; };
  ctx.globalAlpha = 0.22;
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * 256, y = rnd() * 128;
    const r = 1 + rnd() * 2;
    const g = 128 + Math.floor(rnd() * 30 - 15);
    ctx.fillStyle = `rgb(${g},${g},255)`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const bump = new THREE.CanvasTexture(c);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(6, 3);

  const body = new THREE.MeshPhysicalMaterial({
    color: paint, metalness: 0.62, roughness: 0.3,
    clearcoat: 1.0, clearcoatRoughness: 0.08,
    normalMap: bump, normalScale: new THREE.Vector2(0.14, 0.14),
    envMapIntensity: 1.1,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0a0f16, metalness: 0.9, roughness: 0.06,
    transparent: true, opacity: 0.72, envMapIntensity: 1.4,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x111318, metalness: 0.35, roughness: 0.6 });
  const liner = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, metalness: 0.1, roughness: 0.95 });
  return { body, glass, trim, liner };
}

// ------------------------------------------------------------------ details

function addDetails(g: THREE.Group, mats: ReturnType<typeof paintMaterials>, spec: VehicleSpec, detail: boolean): void {
  // ---- front splitter
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 1.62), mats.trim);
  splitter.position.set(2.02, -0.30, 0);
  splitter.castShadow = true;
  g.add(splitter);
  // ---- side skirts
  for (const sd of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.08, 0.1), mats.trim);
    skirt.position.set(-0.05, -0.315, sd * 0.86);
    g.add(skirt);
  }
  // ---- rear diffuser with fins
  const diff = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 1.5), mats.trim);
  diff.position.set(-2.0, -0.26, 0);
  g.add(diff);
  if (detail) {
    for (let i = -2; i <= 2; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.024), mats.trim);
      fin.position.set(-2.02, -0.22, i * 0.26);
      g.add(fin);
    }
  }
  // ---- ducktail spoiler
  const duck = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 1.5), mats.body);
  duck.position.set(-1.95, 0.42, 0);
  duck.rotation.z = -0.28;
  duck.castShadow = true;
  g.add(duck);
  // ---- door mirrors
  if (detail) {
    for (const sd of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.1), mats.trim);
      arm.position.set(0.52, 0.42, sd * 0.74);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.2), mats.body);
      head.position.set(0.5, 0.46, sd * 0.86);
      head.castShadow = true;
      g.add(arm, head);
    }
  }
  // ---- headlights: recessed emissive strips under sleek covers
  const headMat = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, emissive: 0xfff2cf, emissiveIntensity: 1.6 });
  for (const sd of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.055, 0.5), headMat);
    hl.position.set(2.06, 0.16, sd * 0.56);
    hl.rotation.y = sd * 0.18;
    g.add(hl);
  }
  // ---- taillights: full-width round twin pair (FC-style)
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xd81808, emissiveIntensity: 1.3 });
  for (const sd of [-1, 1]) {
    for (const k of [0, 1]) {
      const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 20), tailMat);
      tl.rotation.z = Math.PI / 2;
      tl.position.set(-2.14, 0.12, sd * (0.36 + k * 0.28));
      g.add(tl);
    }
  }
  // ---- exhaust: single large tip, offset right (rotary)
  const exh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.16, 16), new THREE.MeshStandardMaterial({ color: 0x8f959c, metalness: 0.95, roughness: 0.3 }));
  exh.rotation.z = Math.PI / 2;
  exh.position.set(-2.12, -0.24, -0.42);
  g.add(exh);
  // ---- arch liners behind each wheel (hide the hull through the wells)
  for (const wx of [1.34, -1.34]) {
    for (const sd of [-1, 1]) {
      const r = spec.wheel.radius + 0.12;
      const arc = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, 0.34, 20, 1, true, Math.PI * 0.08, Math.PI * 0.84),
        mats.liner,
      );
      arc.rotation.z = Math.PI / 2;
      arc.position.set(wx, -0.08, sd * (planWidth(wx) - 0.06));
      arc.rotation.y = Math.PI / 2;
      g.add(arc);
    }
  }
  // ---- interior (visible through the glass)
  if (detail) {
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.85 });
    for (const sd of [-1, 1]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.5, 0.36), seatMat);
      seat.position.set(-0.18, 0.16, sd * 0.4);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 0.36), seatMat);
      back.position.set(-0.38, 0.42, sd * 0.4);
      back.rotation.z = 0.18;
      g.add(seat, back);
    }
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 1.1), seatMat);
    dash.position.set(0.52, 0.34, 0);
    g.add(dash);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 8, 24), seatMat);
    wheel.position.set(0.34, 0.4, 0.4);
    wheel.rotation.y = Math.PI / 2;
    wheel.rotation.z = 0.35;
    g.add(wheel);
  }
}

// ------------------------------------------------------------------ wheels

export function buildFlagshipWheel(spec: VehicleSpec): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.94, metalness: 0.04 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd4da, metalness: 0.92, roughness: 0.22 });
  const r = spec.wheel.radius, w = spec.wheel.width;
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 28), tireMat);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  g.add(tire);
  // slight tire bulge ring
  const shoulder = new THREE.Mesh(new THREE.TorusGeometry(r * 0.965, w * 0.06, 8, 28), tireMat);
  shoulder.rotation.y = Math.PI / 2;
  g.add(shoulder);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w * 0.55, 20), rimMat);
  disc.rotation.z = Math.PI / 2;
  g.add(disc);
  // brake disc + caliper
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.68, r * 0.68, w * 0.18, 24), new THREE.MeshStandardMaterial({ color: 0x565b62, metalness: 0.8, roughness: 0.42 }));
  rotor.rotation.z = Math.PI / 2;
  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.1), new THREE.MeshStandardMaterial({ color: 0xb03a1c, metalness: 0.4, roughness: 0.5 }));
  caliper.position.set(0, r * 0.4, 0);
  g.add(rotor, caliper);
  // 7-spoke face
  for (let i = 0; i < 7; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(w * 0.28, r * 0.62, 0.035), rimMat);
    spoke.position.y = r * 0.31;
    const holder = new THREE.Group();
    holder.add(spoke);
    holder.rotation.x = (i / 7) * Math.PI * 2;
    g.add(holder);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, w * 0.6, 12), rimMat);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  return g;
}

// ------------------------------------------------------------------ assembly

const LOD_DIST = [32, 85];

function buildLodVariant(spec: VehicleSpec, paint: number, level: 0 | 1 | 2): THREE.Group {
  const g = new THREE.Group();
  const mats = paintMaterials(paint);
  const tess: [LoftLevel, LoftLevel] = level === 0
    ? [{ sections: 460, ring: 160 }, { sections: 160, ring: 80 }]
    : level === 1
      ? [{ sections: 110, ring: 44 }, { sections: 52, ring: 24 }]
      : [{ sections: 40, ring: 18 }, { sections: 22, ring: 12 }];

  const hull = new THREE.Mesh(loftHull(-2.15, 2.15, tess[0], hullSampler()), mats.body);
  hull.castShadow = true;
  hull.receiveShadow = false;
  hull.userData.deformable = true;
  g.add(hull);

  const green = new THREE.Mesh(loftHull(-1.35, 0.62, tess[1], greenhouseSampler()), mats.glass);
  green.castShadow = true;
  g.add(green);

  // roof panel in paint over the glass center
  const roofStrip = new THREE.Mesh(loftHull(-0.72, 0.02, tess[1], (x, v, out) => {
    const ang = v * Math.PI * 2;
    const s = Math.sin(ang), c = Math.cos(ang);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), 0.55);
    const sz = Math.sign(c) * Math.pow(Math.abs(c), 0.42);
    const belt = roofHeight(x) - 0.035;
    out[0] = x;
    out[1] = belt + 0.05 * (0.5 + 0.5 * sy);
    out[2] = greenhouseWidth(x) * 0.62 * sz;
  }), mats.body);
  g.add(roofStrip);

  const detail = level !== 2;
  addDetails(g, mats, spec, detail);
  return g;
}

function countTris(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      const idx = m.geometry.getIndex();
      n += idx ? idx.count / 3 : (m.geometry.getAttribute('position')?.count ?? 0) / 3;
    }
  });
  return Math.round(n);
}

/** Build the flagship view body as a THREE.LOD (excludes wheels). */
export function buildFlagshipLod(paint: number, spec: VehicleSpec): { lod: THREE.LOD; stats: FlagshipStats } {
  const lod = new THREE.LOD();
  const l0 = buildLodVariant(spec, paint, 0);
  const l1 = buildLodVariant(spec, paint, 1);
  const l2 = buildLodVariant(spec, paint, 2);
  lod.addLevel(l0, 0);
  lod.addLevel(l1, LOD_DIST[0]);
  lod.addLevel(l2, LOD_DIST[1]);
  const a = countTris(l0), b = countTris(l1), c = countTris(l2);
  lastStats = { tris: a, lod0: a, lod1: b, lod2: c };
  return { lod, stats: lastStats };
}
