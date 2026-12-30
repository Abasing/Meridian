// MERIDIAN - render/vehicleMesh.ts
// Procedural vehicle meshes: chassis composite + wheels, PBR materials.
// The flagship Kagayaki RS-9 uses the parametric lofted high-detail body
// (flagshipMesh.ts) with THREE.LOD; other vehicles use the composite mesh.

import * as THREE from 'three';
import type { VehicleEntity, VehicleSpec } from '../physics/vehicle';
import { buildFlagshipLod, buildFlagshipWheel } from './flagshipMesh';
import { applyDents, dentSitesFor, type Deformable } from './deform';

export interface VehicleView {
  root: THREE.Group;
  wheels: THREE.Group[];
  update(v: VehicleEntity): void;
  /** Kinematic placement for AI/traffic cars (no physics body). */
  updateKinematic(x: number, y: number, z: number, headingRad: number): void;
  /** Full-pose placement (replay playback): position + orientation. */
  applyPose(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): void;
  /** Visual damage: 0 = pristine, 1 = fully dented (repairs restore exactly). */
  setBodyDamage(level: number): void;
  dispose(): void;
}

function buildChassisMesh(spec: VehicleSpec, paint: number): THREE.Group {
  const g = new THREE.Group();
  const he = spec.halfExtents;
  const paintMat = new THREE.MeshStandardMaterial({
    color: paint, metalness: 0.65, roughness: 0.32,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0c141c, metalness: 0.9, roughness: 0.12, transparent: true, opacity: 0.86,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x14161a, metalness: 0.4, roughness: 0.55 });

  // main body
  const body = new THREE.Mesh(new THREE.BoxGeometry(he.x * 2, he.y * 1.15, he.z * 2), paintMat);
  body.position.y = 0;
  body.castShadow = true;
  body.userData.deformable = true;
  g.add(body);

  // lower skirt
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(he.x * 1.86, 0.16, he.z * 1.86), trimMat);
  skirt.position.y = -he.y * 0.75;
  skirt.castShadow = true;
  g.add(skirt);

  // cabin (greenhouse) — tapered via scaled box
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(he.x * 1.0, he.y * 0.85, he.z * 1.62), glassMat);
  cabin.position.set(-he.x * 0.22, he.y * 0.78, 0);
  cabin.castShadow = true;
  g.add(cabin);

  // roof
  const roof = new THREE.Mesh(new THREE.BoxGeometry(he.x * 0.92, 0.09, he.z * 1.5), paintMat);
  roof.position.set(-he.x * 0.22, he.y * 1.16, 0);
  g.add(roof);

  // nose wedge
  const nose = new THREE.Mesh(new THREE.BoxGeometry(he.x * 0.55, he.y * 0.55, he.z * 1.7), paintMat);
  nose.position.set(he.x * 0.85, -he.y * 0.16, 0);
  nose.castShadow = true;
  nose.userData.deformable = true;
  g.add(nose);

  // lights (emissive quads)
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6d8, emissiveIntensity: 1.4 });
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.26), headMat);
    hl.position.set(he.x * 1.12, 0.02, s * he.z * 0.62);
    g.add(hl);
  }
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xd02010, emissiveIntensity: 1.1 });
  for (const s of [-1, 1]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.3), tailMat);
    tl.position.set(-he.x * 1.12, 0.05, s * he.z * 0.6);
    g.add(tl);
  }

  return g;
}

function buildWheelMesh(spec: VehicleSpec): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc4, metalness: 0.9, roughness: 0.28 });
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(spec.wheel.radius, spec.wheel.radius, spec.wheel.width, 24), tireMat);
  tire.rotation.z = Math.PI / 2; // cylinder axis -> X (wheel spin axis = local Z)
  tire.castShadow = true;
  g.add(tire);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(spec.wheel.radius * 0.58, spec.wheel.radius * 0.58, spec.wheel.width * 1.02, 16), rimMat);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);
  // spokes
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(spec.wheel.width * 0.4, spec.wheel.radius * 1.02, 0.03), rimMat);
    spoke.rotation.x = (i / 5) * Math.PI;
    g.add(spoke);
  }
  return g;
}

/** Shared rigid placement: root transform + wheels at spec conn points. */
function applyPoseImpl(
  x: number, y: number, z: number,
  quat: THREE.Quaternion,
  tmpPos: THREE.Vector3,
  root: THREE.Group,
  wheels: THREE.Group[],
  spec: VehicleSpec,
): void {
  tmpPos.set(x, y, z);
  root.position.copy(tmpPos);
  root.quaternion.copy(quat);
  const conn = spec.wheelConns;
  for (let i = 0; i < 4; i++) {
    const local = new THREE.Vector3(conn[i][0], conn[i][1] - spec.wheel.radius + 0.06, conn[i][2]);
    local.applyQuaternion(quat).add(tmpPos);
    wheels[i].position.copy(local);
    wheels[i].quaternion.copy(quat);
  }
}

/** Physics local axes: forward +X, up +Y. Three.js meshes match directly. */
export function createVehicleView(spec: VehicleSpec, paint = 0xc23b22): VehicleView {
  const root = new THREE.Group();
  const flagship = spec.id === 'kagayaki_rs9';
  if (flagship) {
    const { lod } = buildFlagshipLod(paint, spec);
    root.add(lod);
  } else {
    root.add(buildChassisMesh(spec, paint));
  }
  const wheels: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) {
    const w = flagship ? buildFlagshipWheel(spec) : buildWheelMesh(spec);
    wheels.push(w);
    root.add(w);
  }

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);

  // damage deformation: mark paint meshes, cache originals + seeded dent sites
  const deformables: Deformable[] = [];
  const deformMeshes: THREE.Mesh[] = [];
  const scratch: Float32Array[] = [];
  let partIdx = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.userData.deformable) {
      const pos = m.geometry.getAttribute('position');
      deformMeshes.push(m);
      deformables.push({ orig: (pos.array as Float32Array).slice(), sites: dentSitesFor(spec.id, partIdx++) });
      scratch.push(new Float32Array(pos.array.length));
    }
  });
  let bodyDamage = -1;
  const applyDamage = () => {
    if (bodyDamage < 0) return;
    for (let i = 0; i < deformMeshes.length; i++) {
      const posAttr = deformMeshes[i].geometry.getAttribute('position');
      applyDents(deformables[i].orig, deformables[i].sites, bodyDamage, scratch[i]);
      (posAttr.array as Float32Array).set(scratch[i]);
      posAttr.needsUpdate = true;
      deformMeshes[i].geometry.computeVertexNormals();
    }
  };

  return {
    setBodyDamage(level: number) {
      if (level === bodyDamage || !deformMeshes.length) return;
      bodyDamage = level;
      applyDamage();
    },
    root, wheels,
    update(v: VehicleEntity) {
      const p = v.position;
      const q = v.rotationQuat;
      tmpPos.set(p.x, p.y, p.z);
      tmpQuat.set(q.x, q.y, q.z, q.w);
      root.position.copy(tmpPos);
      root.quaternion.copy(tmpQuat);

      for (let i = 0; i < 4; i++) {
        const ws = v.wheelState(i);
        // wheel world position: chassis-space conn + suspension drop
        const local = new THREE.Vector3(ws.conn.x, ws.conn.y - ws.suspLen, ws.conn.z);
        local.applyQuaternion(tmpQuat).add(tmpPos);
        const w = wheels[i];
        w.position.copy(local);
        w.quaternion.copy(tmpQuat);
        // steering around Y, spin around Z (wheel spin axis after cylinder rotation)
        if (i < 2) w.rotateOnWorldAxis(yAxis, -ws.steering);
        qSpin.setFromAxisAngle(zAxis, -ws.spin);
        w.quaternion.multiply(qSpin);
      }
    },
    updateKinematic(x: number, y: number, z: number, headingRad: number) {
      // physics forward is +X: heading measured from +X around +Y
      tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), headingRad);
      applyPoseImpl(x, y, z, tmpQuat, tmpPos, root, wheels, spec);
    },
    applyPose(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number) {
      tmpQuat.set(qx, qy, qz, qw);
      applyPoseImpl(x, y, z, tmpQuat, tmpPos, root, wheels, spec);
    },
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
    },
  };
}
