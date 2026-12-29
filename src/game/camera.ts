// MERIDIAN - game/camera.ts
// Chase camera with speed-dependent behavior + shake. Cockpit/hood/free/replay
// cameras land with slice 2; the rig interface below is already multi-camera.

import * as THREE from 'three';
import type { VehicleEntity } from '../physics/vehicle';

export type CameraMode = 'chase' | 'hood' | 'cockpit';

export class CameraRig {
  mode: CameraMode = 'chase';
  private pos = new THREE.Vector3();
  private lookAt = new THREE.Vector3();
  private shakeAmp = 0;
  private zoomFov = 62;

  update(dt: number, cam: THREE.PerspectiveCamera, car: VehicleEntity): void {
    const p = car.position;
    const q = car.rotationQuat;
    const fwd = car.forwardVec();
    const speed = car.telemetry.speedKmh;

    // smooth follow with speed pull-back + fov
    const back = 5.2 + speed * 0.012;
    const height = 1.9 + speed * 0.004;
    const target = new THREE.Vector3(p.x, p.y, p.z)
      .add(new THREE.Vector3(-fwd.x * back, height, -fwd.z * back));
    // lerp in a frame-rate independent way
    const t = 1 - Math.exp(-dt * 7);
    this.pos.lerp(target, t);
    this.lookAt.lerp(new THREE.Vector3(p.x + fwd.x * 3.5, p.y + 0.7, p.z + fwd.z * 3.5), 1 - Math.exp(-dt * 10));

    // shake from suspension spikes + speed
    const contactLoss = 4 - car.telemetry.wheelContacts;
    const targetShake = Math.min(0.05, speed * 0.00006 + contactLoss * 0.012 + car.telemetry.slipRatio * 0.008);
    this.shakeAmp += (targetShake - this.shakeAmp) * (1 - Math.exp(-dt * 4));

    const fovTarget = 62 + Math.min(14, speed * 0.1);
    this.zoomFov += (fovTarget - this.zoomFov) * (1 - Math.exp(-dt * 2.5));
    cam.fov = this.zoomFov;
    cam.updateProjectionMatrix();

    cam.position.copy(this.pos);
    if (this.shakeAmp > 0.001) {
      cam.position.x += (Math.random() - 0.5) * this.shakeAmp;
      cam.position.y += (Math.random() - 0.5) * this.shakeAmp;
      cam.position.z += (Math.random() - 0.5) * this.shakeAmp;
    }
    cam.lookAt(this.lookAt);

    void q;
  }

  reset(car: VehicleEntity, cam: THREE.PerspectiveCamera): void {
    const p = car.position;
    this.pos.set(p.x - 6, p.y + 3, p.z);
    this.lookAt.set(p.x, p.y, p.z);
    cam.position.copy(this.pos);
    cam.lookAt(this.lookAt);
  }
}
