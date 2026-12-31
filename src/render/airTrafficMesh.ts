// MERIDIAN - render/airTrafficMesh.ts
// Lightweight civilian aircraft meshes for the ambient air traffic sim
// (spec §4): puddle-jumper and twin-prop freighter. ~8 low-poly meshes per
// plane, prop discs spin with the sim's propPhase. Zero per-frame allocations.

import * as THREE from 'three';
import type { AmbientAircraft, AtKind } from '../sim/airTraffic';

const SKIN = 0xd8dde2;
const ACCENT = 0x9aa2ad;
const DARK = 0x3a3f45;

export interface AmbientPlaneView {
  root: THREE.Group;
  update(p: AmbientAircraft): void;
  dispose(): void;
}

function propDisc(): THREE.Mesh {
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(1.5, 14),
    new THREE.MeshBasicMaterial({ color: 0x20242a, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
  );
  disc.rotation.x = Math.PI / 2; // face forward (+Z)
  return disc;
}

export function createAmbientPlane(kind: AtKind): AmbientPlaneView {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.55, metalness: 0.25 });
  const accent = new THREE.MeshStandardMaterial({ color: ACCENT, roughness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.8 });

  const big = kind === 'freighter';
  const len = big ? 14 : 9;
  const span = big ? 22 : 12;

  // fuselage
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(big ? 1.1 : 0.75, big ? 0.9 : 0.55, len, 10), skin);
  fus.rotation.x = Math.PI / 2;
  root.add(fus);
  // nose (spinner)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(big ? 0.9 : 0.55, 1.6, 10), accent);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = len / 2 + 0.8;
  root.add(nose);
  // wings (shoulder-mounted, slight dihedral)
  const wing = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, big ? 2.6 : 1.8), skin);
  wing.position.set(0, big ? 0.8 : 0.45, len * 0.08);
  root.add(wing);
  // wingtip accents
  for (const s of [-1, 1]) {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, big ? 1.6 : 1.1), accent);
    tip.position.set((span / 2 - 0.3) * s, (big ? 0.8 : 0.45) + 0.14, len * 0.08);
    root.add(tip);
  }
  // tail: fin + stabilizer
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.14, big ? 2.2 : 1.5, 1.3), accent);
  fin.position.set(0, big ? 1.6 : 1.0, -len / 2 + 0.7);
  root.add(fin);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(big ? 7 : 4.6, 0.12, 1.0), skin);
  stab.position.set(0, big ? 1.0 : 0.65, -len / 2 + 0.7);
  root.add(stab);
  // props: 1 nose (puddle) or 2 wing (freighter)
  const props: THREE.Mesh[] = [];
  if (big) {
    for (const s of [-1, 1]) {
      const p = propDisc();
      p.position.set(span * 0.28 * s, 0.8, len * 0.08 + 1.4);
      root.add(p);
      props.push(p);
    }
  } else {
    const p = propDisc();
    p.position.z = len / 2 + 1.6;
    root.add(p);
    props.push(p);
  }
  // fixed gear (puddle jumper look)
  if (!big) {
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), dark);
      leg.position.set(0.9 * s, -0.75, len * 0.1);
      root.add(leg);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 8), dark);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(0.9 * s, -1.1, len * 0.1);
      root.add(wheel);
    }
  }

  return {
    root,
    update(p: AmbientAircraft) {
      root.position.set(p.x, p.y, p.z);
      // rotation order: yaw (heading) then pitch/bank in local frame
      root.rotation.set(0, 0, 0);
      root.rotateY(p.yaw);
      root.rotateX(-p.pitch); // nose-up = negative X rotation for a +Z-nose model
      root.rotateZ(p.bank);
      const spin = p.propPhase;
      for (let i = 0; i < props.length; i++) props[i].rotation.z = spin;
    },
    dispose() {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    },
  };
}
