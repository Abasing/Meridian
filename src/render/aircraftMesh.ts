// MERIDIAN - render/aircraftMesh.ts
// Procedural aircraft: fuselage, tapered wings, tail surfaces, spinning
// propeller (or jet nacelle), canopy, landing gear with retract animation.

import * as THREE from 'three';
import type { Texture } from 'three';
import type { AircraftConfig } from '../sim/aero';

export interface AircraftView {
  root: THREE.Group;
  update(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, propAngle: number, gearT: number): void;
  /** Kinematic placement for AI/wingman aircraft. */
  updateKinematic(x: number, y: number, z: number, headingRad: number): void;
  dispose(): void;
}

function taperedWing(span: number, chordRoot: number, chordTip: number, thickness: number): THREE.BufferGeometry {
  // simple trapezoid extruded in thickness; span along local Z
  const half = span / 2;
  const shape = new THREE.BoxGeometry(thickness, 1, 1);
  const pos = shape.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), z = pos.getZ(i);
    const t = Math.abs(z) / half;
    const chord = chordRoot + (chordTip - chordRoot) * t;
    pos.setY(i, y * chord);
    pos.setZ(i, z);
  }
  shape.computeVertexNormals();
  return shape;
}

export function createAircraftView(cfg: AircraftConfig, paint = 0xdfe3e8,
  weathering?: { roughnessMap: Texture; map: Texture }): AircraftView {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({
    color: paint, metalness: 0.35, roughness: 0.4,
    roughnessMap: weathering?.roughnessMap, map: weathering?.map,
  });
  const accent = new THREE.MeshStandardMaterial({ color: 0x2f5fa8, metalness: 0.3, roughness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0d1b28, metalness: 0.9, roughness: 0.1, transparent: true, opacity: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x181a1e, metalness: 0.5, roughness: 0.6 });

  // fuselage: capsule along X
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.85, 7.5, 6, 12), skin);
  fus.rotation.z = Math.PI / 2;
  fus.castShadow = true;
  root.add(fus);

  // canopy
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), glass);
  canopy.scale.set(2.2, 0.75, 0.9);
  canopy.position.set(1.6, 0.65, 0);
  root.add(canopy);

  // wings (low wing) — span along Z, root at fuselage
  const wing = new THREE.Mesh(taperedWing(cfg.wingspan, cfg.chord * 1.25, cfg.chord * 0.7, 0.16), skin);
  wing.rotation.x = Math.PI / 2;
  wing.position.set(-0.2, -0.35, 0);
  wing.castShadow = true;
  root.add(wing);

  // wingtip accents
  for (const s of [-1, 1]) {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.5), accent);
    tip.position.set(-0.2, -0.32, s * (cfg.wingspan / 2 - 0.2));
    root.add(tip);
  }

  // horizontal stabilizer
  const htail = new THREE.Mesh(taperedWing(cfg.wingspan * 0.36, cfg.chord * 0.6, cfg.chord * 0.4, 0.1), skin);
  htail.rotation.x = Math.PI / 2;
  htail.position.set(-3.9, 0.25, 0);
  root.add(htail);

  // vertical fin
  const vfin = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.6, 0.1), accent);
  vfin.position.set(-3.9, 1.0, 0);
  vfin.castShadow = true;
  root.add(vfin);

  // engine: propeller or jet intake
  const propGroup = new THREE.Group();
  propGroup.position.set(4.35, 0, 0);
  if (!cfg.jet) {
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 10), accent);
    spinner.rotation.z = -Math.PI / 2;
    propGroup.add(spinner);
    const blades: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, cfg.wingspan * 0.115, 0.16), dark);
      blade.position.set(0.12, 0, 0);
      const holder = new THREE.Group();
      holder.rotation.x = (i / 3) * Math.PI * 2;
      holder.add(blade);
      propGroup.add(holder);
      blades.push(holder as unknown as THREE.Mesh);
    }
    void blades;
  } else {
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.5, 1.2, 12), dark);
    intake.rotation.z = Math.PI / 2;
    propGroup.add(intake);
  }
  root.add(propGroup);

  // landing gear (visible when down)
  const gear = new THREE.Group();
  const strutMat = dark;
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.9 });
  for (const [lx, lz] of [[3.0, 0], [-0.4, -1.7], [-0.4, 1.7]] as const) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.3, 6), strutMat);
    strut.position.set(lx, -0.9, lz);
    gear.add(strut);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12), wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(lx, -1.55, lz);
    gear.add(wheel);
  }
  root.add(gear);

  let propSpin = 0;
  return {
    root,
    update(x, y, z, qx, qy, qz, qw, propAngle, gearT) {
      propSpin = propAngle;
      root.position.set(x, y, z);
      root.quaternion.set(qx, qy, qz, qw);
      propGroup.rotation.x = propAngle;
      gear.visible = gearT > 0.05;
      gear.scale.set(1, gearT, 1);
      gear.position.y = (1 - gearT) * 0.9;
    },
    updateKinematic(x: number, y: number, z: number, headingRad: number) {
      propSpin += 0.9; // idle spin for AI aircraft
      root.position.set(x, y, z);
      root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), headingRad);
      propGroup.rotation.x = propSpin;
      gear.visible = true;
      gear.scale.set(1, 1, 1);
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
