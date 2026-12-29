// MERIDIAN - main.ts
// Bootstrap: rapier -> renderer -> physics world -> vehicle -> game loop.
// Fixed-timestep sim (120 Hz) + per-frame rendering, HUD via DOM overlay.

import * as THREE from 'three';
import { initRapier, PhysicsWorld, DT, MAX_SUBSTEPS } from './physics/world';
import { VehicleEntity, STARTER_HATCH, FLAGSHIP_ROTARY, type VehicleInput, type VehicleSpec } from './physics/vehicle';
import { createRenderer, setSunAngle } from './render/renderer';
import { createVehicleView, type VehicleView } from './render/vehicleMesh';
import { InputState } from './game/input';
import { CameraRig } from './game/camera';

function el(id: string): HTMLElement { return document.getElementById(id)!; }

class Game {
  private rc!: ReturnType<typeof createRenderer>;
  private world!: PhysicsWorld;
  private car!: VehicleEntity;
  private view!: VehicleView;
  private input = new InputState();
  private camRig = new CameraRig();
  private accumulator = 0;
  private worldTimeH = 9.0;
  private lastPerf = performance.now();
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 60;
  private useFlagship = false;

  async start(canvas: HTMLCanvasElement): Promise<void> {
    el('loading').style.display = 'flex';
    const RAPIER = await initRapier();
    this.rc = createRenderer(canvas);
    this.world = new PhysicsWorld(RAPIER);
    this.world.addFlatGround();

    // slice-1 props: crates to feel collisions
    for (let i = 0; i < 8; i++) {
      const x = 30 + i * 9, z = i % 2 ? 6 : -6;
      this.world.addBoxCollider(0.6, 0.6, 0.6, x, 0.6, z);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 1.2, 1.2),
        new THREE.MeshStandardMaterial({ color: 0x8a6d3b, roughness: 0.85 }),
      );
      mesh.position.set(x, 0.6, z);
      mesh.castShadow = true;
      this.rc.scene.add(mesh);
    }

    this.spawnVehicle(false);

    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    this.input.attach();
    this.input.onAction = (a) => {
      if (a === 'camera') this.camRig.mode = this.camRig.mode === 'chase' ? 'hood' : 'chase';
      if (a === 'reset') this.resetCar();
    };

    el('loading').style.display = 'none';
    el('hud').style.display = 'block';
    requestAnimationFrame(this.loop);
  }

  /** Swap the active vehicle (flagship vs starter) — garage system replaces this. */
  spawnVehicle(flagship: boolean): void {
    this.useFlagship = flagship;
    const spec: VehicleSpec = flagship ? FLAGSHIP_ROTARY : STARTER_HATCH;
    if (this.view) {
      this.rc.scene.remove(this.view.root);
      this.view.dispose();
    }
    if (this.car) {
      this.world.world.removeRigidBody(this.car.body);
    }
    this.car = new VehicleEntity(this.world, spec, { x: 0, y: 1.4, z: 0 });
    this.view = createVehicleView(spec, flagship ? 0xc9302c : 0x3a7bd5);
    this.rc.scene.add(this.view.root);
    this.camRig.reset(this.car, this.rc.camera);
    el('vehicle-name').textContent = spec.name;
  }

  private resetCar(): void {
    const p = this.car.position;
    this.car.reset({ x: p.x, y: p.y + 1.2, z: p.z });
  }

  private simInput(): VehicleInput {
    return {
      throttle: this.input.throttle,
      brake: this.input.brake,
      steer: this.input.steer,
      handbrake: this.input.handbrake,
    };
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    let frameDt = (now - this.lastPerf) / 1000;
    this.lastPerf = now;
    frameDt = Math.min(frameDt, 0.1);

    // fixed-timestep simulation with accumulator
    this.accumulator += frameDt;
    let steps = 0;
    const input = this.simInput();
    while (this.accumulator >= DT && steps < MAX_SUBSTEPS) {
      this.car.step(DT, input);
      this.world.step();
      this.accumulator -= DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS && this.accumulator > DT) this.accumulator = 0;

    // world clock (30-min day cycle)
    this.worldTimeH = (this.worldTimeH + frameDt * (24 / 1800)) % 24;
    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    const hh = Math.floor(this.worldTimeH), mm = Math.floor((this.worldTimeH % 1) * 60);
    el('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

    // render
    this.view.update(this.car);
    this.camRig.update(frameDt, this.rc.camera, this.car);
    this.rc.renderer.render(this.rc.scene, this.rc.camera);

    this.updateHud(frameDt);
  };

  private updateHud(frameDt: number): void {
    this.fpsFrames++;
    this.fpsTime += frameDt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0; this.fpsTime = 0;
    }
    const t = this.car.telemetry;
    el('speed').textContent = Math.round(t.speedKmh).toString();
    el('gear').textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);
    el('rpm-bar').style.width = `${Math.min(100, (t.rpm / this.car.spec.engine.redlineRpm) * 100)}%`;
    el('rpm-text').textContent = `${Math.round(t.rpm / 10) * 10} rpm`;
    el('boost').textContent = t.boost > 0.05 ? `+${t.boost.toFixed(2)} bar boost` : '—';
    el('surface').textContent = t.wheelContacts < 4 ? `${t.wheelContacts}/4 wheels on ground` : '';
    el('fps').textContent = `${Math.round(this.fps)} fps · ${this.useFlagship ? 'Kagayaki RS-9' : 'Tern C40'}`;
  }
}

const game = new Game();
game.start(document.querySelector<HTMLCanvasElement>('#app')!);

// temporary debug hotkey (until garage UI exists)
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyK') game.spawnVehicle(!(game as unknown as { useFlagship: boolean }).useFlagship);
});
