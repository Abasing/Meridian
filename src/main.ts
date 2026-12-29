// MERIDIAN - main.ts
// Bootstrap: rapier -> renderer -> world (terrain streaming + roads) ->
// vehicle -> game loop. Fixed-timestep sim (120 Hz) + per-frame rendering.

import * as THREE from 'three';
import { initRapier, PhysicsWorld, DT, MAX_SUBSTEPS } from './physics/world';
import { VehicleEntity, STARTER_HATCH, FLAGSHIP_ROTARY, type VehicleInput, type VehicleSpec } from './physics/vehicle';
import { createRenderer, setSunAngle } from './render/renderer';
import { createVehicleView, type VehicleView } from './render/vehicleMesh';
import { InputState } from './game/input';
import { CameraRig } from './game/camera';
import { AudioSystem, engineAudioParams } from './audio/engine';
import { buildWorldModel, WorldModel } from './sim/worldgen';
import { makeSurfaceState } from './sim/surface';
import { WeatherSystem } from './sim/weather';
import { TerrainStreamer } from './world/terrain';
import { RoadRenderer } from './world/roads';
import { PropsWorld } from './world/props';
import { WeatherFx } from './render/weatherFx';
import { WaterRenderer } from './render/water';

function el(id: string): HTMLElement { return document.getElementById(id)!; }

class Game {
  private rc!: ReturnType<typeof createRenderer>;
  private world!: PhysicsWorld;
  private worldModel!: WorldModel;
  private terrain!: TerrainStreamer;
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
  private weather = new WeatherSystem(20261230n);
  private weatherFx!: WeatherFx;
  private water!: WaterRenderer;
  private props!: PropsWorld;
  private audio = new AudioSystem();

  async start(canvas: HTMLCanvasElement): Promise<void> {
    el('loading').style.display = 'flex';
    const RAPIER = await initRapier();
    this.rc = createRenderer(canvas);
    this.worldModel = buildWorldModel();
    this.world = new PhysicsWorld(RAPIER);
    // global catch-all plane far below terrain (safety net for falls)
    this.world.addFlatGround(6000, -80, 0.8);
    this.terrain = new TerrainStreamer(this.worldModel, this.rc.scene, this.world.world, RAPIER);
    new RoadRenderer(this.worldModel, this.rc.scene).buildAll();
    this.props = new PropsWorld(this.worldModel, this.rc.scene);
    this.props.build();
    this.weatherFx = new WeatherFx(this.rc.scene, this.rc.scene.fog as THREE.Fog);
    this.water = new WaterRenderer(this.rc.scene, 0, 612);

    // spawn on the city boulevard, facing east along the road
    const road = this.worldModel.roads.get('city_main')!;
    const s0 = road.spline.length / 2;
    const p = road.spline.pointAt(s0);
    const heading = road.spline.headingAt(s0);
    const elev = road.elev[road.spline.nearestS(new THREE.Vector2(p.x, p.y)).s / road.spline.length * (road.spline.sampleCount - 1) | 0];

    this.spawnVehicle(false, { x: p.x, y: elev + 1.2, z: p.y, heading });

    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    this.input.attach();
    window.addEventListener('keydown', () => this.audio.ensure(), { once: true });
    window.addEventListener('pointerdown', () => this.audio.ensure(), { once: true });
    this.input.onAction = (a) => {
      if (a === 'camera') this.camRig.mode = this.camRig.mode === 'chase' ? 'hood' : 'chase';
      if (a === 'reset') this.resetCar();
    };

    el('loading').style.display = 'none';
    el('hud').style.display = 'block';
    requestAnimationFrame(this.loop);
  }

  /** Swap the active vehicle (temporary until garage UI exists). */
  spawnVehicle(flagship: boolean, at?: { x: number; y: number; z: number; heading?: number }): void {
    this.useFlagship = flagship;
    const spec: VehicleSpec = flagship ? FLAGSHIP_ROTARY : STARTER_HATCH;
    if (this.view) {
      this.rc.scene.remove(this.view.root);
      this.view.dispose();
    }
    if (this.car) this.world.world.removeRigidBody(this.car.body);
    const pos = at ?? { x: 0, y: 20, z: 0 };
    this.car = new VehicleEntity(this.world, spec, { x: pos.x, y: pos.y, z: pos.z });
    if (at?.heading) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.heading - Math.PI / 2);
      // physics forward is +X; rotate so forward matches road heading (x=east: heading 0 = +x)
      this.car.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }
    this.view = createVehicleView(spec, flagship ? 0xc9302c : 0x3a7bd5);
    this.rc.scene.add(this.view.root);
    this.camRig.reset(this.car, this.rc.camera);
    el('vehicle-name').textContent = spec.name;
    this.audio.setEngineProfile(engineAudioParams(spec.engine, spec.engine.peakTorqueNm));
  }

  private resetCar(): void {
    // snap up to terrain height + upright at current position
    const p = this.car.position;
    const h = this.worldModel.terrainHeight(p.x, p.z);
    this.car.reset({ x: p.x, y: Math.max(p.y, h) + 1.0, z: p.z });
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
      // surface under the car feeds grip (roads, biome, snow, wetness, temp)
      const cp = this.car.position;
      const h = this.worldModel.terrainHeight(cp.x, cp.z);
      const st = makeSurfaceState(this.worldModel.surfaceAt(cp.x, cp.z, h));
      st.wetness = this.weather.wetness;
      st.temperatureC = this.weather.params.temperatureC;
      this.car.setSurfaceState(st);
      this.car.step(DT, input);
      this.world.step();
      this.accumulator -= DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS && this.accumulator > DT) this.accumulator = 0;

    // world streaming around the car
    const cp = this.car.position;
    this.terrain.update(cp.x, cp.z);

    // world clock (30-min day cycle) + weather simulation
    this.worldTimeH = (this.worldTimeH + frameDt * (24 / 1800)) % 24;
    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    const carP = this.car.position;
    const biome = this.worldModel.biomeClassAt(carP.x, carP.z);
    const carAlt = this.worldModel.terrainHeight(carP.x, carP.z);
    const wSample = this.weather.step(frameDt, biome, carAlt, this.worldTimeH);
    const hh = Math.floor(this.worldTimeH), mm = Math.floor((this.worldTimeH % 1) * 60);
    el('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${wSample.temperatureC.toFixed(0)}°C`;

    // day/night factor for headlights + windows
    const dayF = Math.max(0, Math.min(1, Math.sin((this.worldTimeH - 6) / 24 * Math.PI * 2) * 1.25));
    const nightF = 1 - dayF;
    this.props.setNight(nightF);
    const sunDir = (this.rc.skyUniforms.sunPosition.value as THREE.Vector3).clone();
    this.water.update(frameDt, carP.x, carP.z, sunDir, (this.rc.scene.fog as THREE.Fog).color);
    const fwd = this.car.forwardVec();
    const carPosV = new THREE.Vector3(carP.x, carP.y, carP.z);
    const fwdV = new THREE.Vector3(fwd.x, fwd.y, fwd.z);
    this.weatherFx.update(frameDt, this.rc.camera, wSample, { pos: carPosV, fwd: fwdV }, nightF);

    // render
    this.view.update(this.car);
    this.camRig.update(frameDt, this.rc.camera, this.car);
    this.rc.renderer.render(this.rc.scene, this.rc.camera);

    // audio follows the simulation (rpm/load/turbo, tire slip, wind)
    const t = this.car.telemetry;
    this.audio.updateGame(frameDt, {
      engine: { rpm: t.rpm, load: t.engineLoad, boost: t.boost, vol: 1 },
      tires: { slip: Math.max(t.slipRatio, t.slipAngle / 30), bumpiness: 0.3, speedKmh: t.speedKmh, vol: 1 },
      wind: { speedMs: t.speedKmh / 3.6 + this.weather.params.windSpeed, weatherWindMs: this.weather.params.windSpeed },
    });

    this.updateHud(frameDt, cp);
  };

  private updateHud(frameDt: number, pos: { x: number; y: number; z: number }): void {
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
    const region = this.worldModel.regionAt(pos.x, pos.z);
    el('surface').textContent = region ? region.name : 'Vantara';
    el('fps').textContent = `${Math.round(this.fps)} fps · ${this.useFlagship ? 'Kagayaki RS-9' : 'Tern C40'} · ${Math.round(pos.y)}m`;
  }
}

const game = new Game();
// debug handle (dev tooling + headless testing)
(window as unknown as Record<string, unknown>).__game = game;
game.start(document.querySelector<HTMLCanvasElement>('#app')!);

// temporary debug hotkey (until garage UI exists)
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyK') game.spawnVehicle(!(game as unknown as { useFlagship: boolean }).useFlagship);
});
