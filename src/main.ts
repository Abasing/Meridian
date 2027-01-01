// MERIDIAN - main.ts
// Game orchestration: renderer + physics + world + careers + races + UI +
// persistence. Fixed-timestep sim (120 Hz) with per-frame rendering.

import * as THREE from 'three';
import { initRapier, PhysicsWorld, DT, MAX_SUBSTEPS } from './physics/world';
import { VehicleEntity, type VehicleInput } from './physics/vehicle';
import { STARTER_HATCH, FLAGSHIP_ROTARY, PICKUP, RALLY_AWD, MUSCLE, SUPERCAR, EXPEDITION_TRUCK, applyUpgrades, type VehicleSpec } from './sim/vehicleCatalog';
import { createRenderer, setSunAngle } from './render/renderer';
import { createVehicleView, type VehicleView } from './render/vehicleMesh';
import { InputState } from './game/input';
import { CameraRig } from './game/camera';
import { AudioSystem, engineAudioParams } from './audio/engine';
import { buildWorldModel, WorldModel, DISCOVERIES, AIRFIELDS, type EventDef, type ContractDef } from './sim/worldgen';
import { makeSurfaceState, SurfaceType } from './sim/surface';
import { clamp, yawFor } from './sim/math';
import { AIRCRAFT, AIRCRAFT_ECONOMY } from './sim/aircraftCatalog';
import { AircraftEntity, type FlightInput } from './physics/aircraft';
import { createAircraftView, type AircraftView } from './render/aircraftMesh';
import { makeWeatheringMaps } from './render/weathering';
import { ZENITH_FX } from './sim/aircraftCatalog';
import { WeatherSystem } from './sim/weather';
import { TerrainStreamer } from './world/terrain';
import { SnowField } from './sim/snow';
import { TrackRenderer } from './world/tracks';
import { RoadRenderer } from './world/roads';
import { PropsWorld } from './world/props';
import { WeatherFx } from './render/weatherFx';
import { WaterRenderer } from './render/water';
import { RaceSession, type RacerState } from './sim/racing';
import { advanceChampionships, claimChampionship } from './sim/championships';
import { evaluateAchievements } from './sim/achievements';
import { repaintVehicle, buyEquipment, EQUIPMENT_SHOP } from './sim/progression';
import {
  buyProperty, collectPropertyRent, accruePropertyRent, PROPERTIES,
} from './sim/progression';
import { WildlifeSystem, FLOCK_COUNT, FLOCK_BIRDS, ANIMAL_CAP } from './sim/wildlife';
import { AirTrafficSystem } from './sim/airTraffic';
import { FormationLeader, FormationSession, evaluateFormationEvent, FORMATION_NEAR_M, FORMATION_FAR_M } from './sim/formation';
import { WildlifeRenderer } from './render/wildlifeMesh';
import { createAmbientPlane, type AmbientPlaneView } from './render/airTrafficMesh';
import { HiZOccluder } from './render/occlusion';
import { createPostFx, tierForQuality, type PostFx } from './render/postfx';
import { createCascadeShadows, type CascadeShadows } from './render/csm';
import { isSoftwareRenderer } from './render/clouds';
import { startContract, tickContract, contractPayout, contractObjective, type ContractSession } from './sim/contracts';
import { buildGateCourse, tickGateCourse, gateScore, makeLandingChallenge, scoreLanding, type GateCourse, type LandingChallenge } from './sim/flight';
import { SaveManager } from './sim/save';
import { CloudLayer } from './render/clouds';
import { TrafficSystem, parkedCars, pedestrians, WalkingCrowd } from './sim/traffic';
import { TrafficRenderer } from './render/trafficMeshes';
import { ImpactFx } from './render/impactFx';
import { SmokeFx } from './render/smokeFx';
import { DriftSession, grade, evaluateDriftEvent, type DriftEventDef } from './sim/drift';
import { CharacterRig } from './game/character';
import { ReplayRecorder, ReplayPlayer } from './sim/replay';
import { BenchmarkHud, type PerfProbe } from './game/benchmark';
import {
  applyQuality, loadQuality, loadQualityFrom, saveQuality,
  PRESETS, DEFAULT_QUALITY, type QualitySettings,
} from './game/settings';
import {
  freshProfile, addXp, addReputation, eventPayout, buyUpgrade,
  repairVehicle, sellVehicle, buyVehicle, grantLicense, applyWear,
  type Profile,
} from './sim/progression';
import { UI, type UIScreen } from './game/ui';

function el(id: string): HTMLElement { return document.getElementById(id)!; }

const CATALOG: ReadonlyMap<string, VehicleSpec> = new Map(
  [STARTER_HATCH, FLAGSHIP_ROTARY, PICKUP, RALLY_AWD, MUSCLE, SUPERCAR, EXPEDITION_TRUCK].map((v) => [v.id, v]),
);
const AI_PAINTS = [0x2f6f4f, 0x7a3f9d, 0xc2701e, 0x3d6fa8, 0x9d2f45, 0x8a8f98];

/** Settings UI label -> quality field + clamp bounds (matches ui.ts fields). */
const SettingsFieldMap: Record<string, keyof QualitySettings> = {
  'Shadows': 'shadowRes',
  'View distance': 'viewDistance',
  'Cloud steps': 'cloudSteps',
  'Particles': 'particles',
  'Vegetation': 'vegetation',
  'Pixel ratio': 'pixelRatio',
  'Chunk budget': 'terrainBudget',
};
const SETTINGS_BOUNDS: Partial<Record<keyof QualitySettings, [number, number]>> = {
  shadowRes: [0, 4096], viewDistance: [1000, 4000], cloudSteps: [0, 64],
  particles: [0.05, 1], vegetation: [0.4, 1.4], pixelRatio: [0.75, 2], terrainBudget: [1, 10],
};

function rivalSpec(tier: number): VehicleSpec {
  if (tier >= 3) return SUPERCAR;
  if (tier === 2) return MUSCLE;
  return STARTER_HATCH;
}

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
  private weather = new WeatherSystem(20261230n);
  private weatherFx!: WeatherFx;
  private water!: WaterRenderer;
  private props!: PropsWorld;
  private audio = new AudioSystem();
  private snowField!: SnowField;
  private tracks!: TrackRenderer;
  private lastTrackPos: { x: number; z: number } | null = null;
  private snowAccum = 0;

  // quality + benchmark
  private clouds: CloudLayer | null = null;
  private bench = new BenchmarkHud();
  private quality: QualitySettings = { ...DEFAULT_QUALITY };
  private physicsMs = 0;
  private trafficCount = 0;

  // ambient world life + drift scoring
  private traffic!: TrafficSystem;
  private trafficView!: TrafficRenderer;
  private impactFx!: ImpactFx;
  private smokeFx!: SmokeFx;
  private prevSpeedMs = 0;
  private crowd!: WalkingCrowd;
  private parked: Array<{ x: number; z: number; headingRad: number; kind: string; colorIdx: number }> = [];
  private drift = new DriftSession();
  private driftHud: HTMLDivElement | null = null;
  private lastDriftBank = 0;
  private driftEvent: EventDef | null = null;
  private driftTimerS = 0;

  // replay
  private replay = new ReplayRecorder(45000);
  private replayPlayer: ReplayPlayer | null = null;
  private replayActive = false;
  private replayOrbitAngle = 0;
  private replayRate = 1;
  private replayHud: HTMLDivElement | null = null;

  // career + persistence
  private profile: Profile = freshProfile();
  private saves: SaveManager | null = null;
  private ui!: UI;
  private screen: UIScreen = 'none';
  private kmSinceLastWear = 0;

  // aviation
  private mode: 'drive' | 'fly' | 'foot' = 'drive';
  private foot: CharacterRig | null = null;
  private footstepAcc = 0;
  private activeAircraftId: string | null = null;
  private aircraft: AircraftEntity | null = null;
  private aircraftView: AircraftView | null = null;
  private aircraftThrottle = 0;
  private aircraftGearDown = true;
  private aircraftPropAngle = 0;
  private playerAircraftWeathering: ReturnType<typeof makeWeatheringMaps> | null = null;
  /** smoothed control axes (analog ramping — raw keys are binary) */
  private flightCtl = { pitch: 0, roll: 0, rudder: 0 };

  // wingman cinematic flyby
  private wingman: { pos: THREE.Vector3; vel: THREE.Vector3; active: boolean; nextIn: number } | null = null;
  private wingmanView: AircraftView | null = null;
  private wingmanWeathering = makeWeatheringMaps(0x51ce3d1, 0.8);

  // ambient wildlife + civilian air traffic (spec §4 world life)
  private wildlife!: WildlifeSystem;
  private wildlifeView!: WildlifeRenderer;
  private airTraffic!: AirTrafficSystem;
  private airTrafficViews: AmbientPlaneView[] = [];

  // HiZ occlusion culling (mirage-inspired; queued since session 3)
  private hiz: HiZOccluder | null = null;
  private hizChunkRegen = 0;

  // post-processing composer (established `postprocessing` lib; null on
  // software rasterizers which get the verified direct-render path)
  private postfx: PostFx | null = null;

  // cascaded sun shadows (three's established CSM addon; spec §9 four cascades)
  private csmShadows: CascadeShadows | null = null;

  // formation flight event (spec §3B)
  private formationLeader: FormationLeader | null = null;
  private formation = new FormationSession();
  private formationView: AircraftView | null = null;
  private formationEvent: EventDef | null = null;
  private formationHud: HTMLDivElement | null = null;

  // expedition contracts + flight challenges
  private contract: ContractSession | null = null;
  private gateCourse: GateCourse | null = null;
  private gateMeshes: THREE.Mesh[] = [];
  private landing: LandingChallenge | null = null;
  private wasAirborne = false;
  private flightEvent: EventDef | null = null;

  // racing
  private race: RaceSession | null = null;
  private raceEvent: EventDef | null = null;
  private aiViews: Array<{ view: VehicleView; racer: RacerState }> = [];

  async start(canvas: HTMLCanvasElement): Promise<void> {
    el('loading').style.display = 'flex';
    const RAPIER = await initRapier();
    this.rc = createRenderer(canvas);
    this.worldModel = buildWorldModel();
    this.world = new PhysicsWorld(RAPIER);
    this.world.addFlatGround(6000, -80, 0.8);
    this.terrain = new TerrainStreamer(this.worldModel, this.rc.scene, this.world.world, RAPIER);
    new RoadRenderer(this.worldModel, this.rc.scene).buildAll();
    this.props = new PropsWorld(this.worldModel, this.rc.scene);
    this.props.build();
    // HiZ occlusion culling: terrain chunks register as they stream; solid
    // structures (city, airfields, landmarks) are static occluders
    this.hiz = new HiZOccluder(this.rc.renderer, this.rc.scene, this.rc.camera);
    for (const m of this.props.solidMeshes()) this.hiz.register(m);
    // ambient traffic (kinematic scenery around the player) + parked cars + walkers
    this.traffic = new TrafficSystem(this.worldModel);
    this.trafficView = new TrafficRenderer(this.rc.scene);
    this.impactFx = new ImpactFx(this.rc.scene);
    this.smokeFx = new SmokeFx(this.rc.scene);
    for (const p of parkedCars(this.worldModel)) this.parked.push(p);
    this.crowd = new WalkingCrowd(this.worldModel, pedestrians(this.worldModel));
    // ambient wildlife (birds over landmarks, ground animals that flee) +
    // civilian aircraft living on the airfield network (spec §4)
    this.wildlife = new WildlifeSystem(0x5171eedn, {
      groundY: (x, z) => this.worldModel.terrainHeight(x, z),
      biomeAt: (x, z) => (Math.hypot(x, z) < 1300 ? 'city' : 'wild'),
    });
    this.wildlife.setAnchorGround((x, z) => this.worldModel.terrainHeight(x, z));
    this.wildlifeView = new WildlifeRenderer(this.rc.scene, FLOCK_COUNT * FLOCK_BIRDS, ANIMAL_CAP);
    this.airTraffic = new AirTrafficSystem(0x41ed1eedn, {
      groundY: (x, z) => this.worldModel.terrainHeight(x, z),
    });
    this.weatherFx = new WeatherFx(this.rc.scene, this.rc.scene.fog as THREE.Fog);
    this.water = new WaterRenderer(this.rc.scene, 0, 612);
    this.water.buildRiver(this.worldModel);
    // persistent snow over the Cinderpeak region (physics grip + visual tracks)
    this.snowField = new SnowField({ minX: -2600, minZ: 1800, maxX: 1800, maxZ: 4000, cellSize: 4 });
    this.snowField.addSnowfall(0.16, 0x51ce3d1n);
    this.tracks = new TrackRenderer(this.rc.scene);

    // --- profile: load or create
    this.saves = await SaveManager.create();
    const loaded = await this.saves.load();
    this.profile = loaded?.profile ?? freshProfile();
    this.worldTimeH = this.profile.worldTimeH;

    // --- quality: persisted settings -> renderer/clouds/particles/vegetation
    this.quality = loadQuality(await loadQualityFrom(this.saves));
    // post-processing composer (real GPUs only — SwiftShader keeps direct render)
    this.postfx = createPostFx(this.rc.renderer, this.rc.scene, this.rc.camera);
    if (this.postfx) this.postfx.setTier(tierForQuality(this.quality.pixelRatio));
    // cascaded sun shadows (four cascades on hardware; SwiftShader gets two
    // smaller cascades so the E2E exercises the same path at playable speed)
    if (this.quality.shadowRes > 0) {
      const soft = isSoftwareRenderer(this.rc.renderer);
      this.csmShadows = createCascadeShadows(this.rc.scene, this.rc.camera,
        this.rc.skyUniforms.sunPosition.value as THREE.Vector3, {
          cascades: soft ? 2 : 4,
          shadowMapSize: soft ? 1024 : Math.min(this.quality.shadowRes, 2048),
          maxFar: Math.max(1200, this.quality.viewDistance),
        });
      this.rc.scene.remove(this.rc.sun); // cascade lights replace the single map
      if (soft) this.flashToast('Cascaded shadows active (2-cascade software mode)');
    }
    this.clouds = new CloudLayer(this.rc.scene, { steps: this.quality.cloudSteps, segments: 48 }, this.rc.renderer);
    // terrain shares the cloud uniforms -> moving cloud shadows align with the sky
    this.terrain.enableCloudShadows(this.clouds.coverageUniform, this.clouds.windUniform);
    applyQuality(this.quality, {
      rc: this.rc,
      clouds: this.clouds,
      setParticleDensity: (f) => this.weatherFx.setDensity(f),
      setVegetationDensity: (f) => this.props.setDensity(f),
    });

    this.setupUI();
    this.spawnFromProfile();

    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    // shadow frustum follows the player — shadows exist everywhere, not just
    // at the origin; PMREM environment tracks time-of-day sky
    {
      const sunDir = (this.rc.skyUniforms.sunPosition.value as THREE.Vector3).clone().normalize();
      const px = this.mode === 'fly' && this.aircraft ? this.aircraft.position : this.car.position;
      this.rc.sun.position.set(px.x + sunDir.x * 400, px.y + sunDir.y * 400 + 80, px.z + sunDir.z * 400);
      this.rc.sun.target.position.set(px.x, px.y, px.z);
      this.rc.sun.target.updateMatrixWorld();
      const dayF2 = Math.max(0, Math.min(1, sunDir.y * 2.2));
      const skyCol = 0x9db8d2, groundCol = dayF2 > 0.25 ? 0x6a6f4a : 0x2a2d38;
      this.rc.updateEnvironment(skyCol, groundCol, sunDir);
    }
    this.input.attach();
    this.input.onAction = (a) => {
      if (this.screen !== 'none') {
        // Escape closes whatever screen is open (menu, garage, settings…)
        if (a === 'pause') this.resume();
        return;
      }
      if (a === 'camera') this.camRig.mode = this.camRig.mode === 'chase' ? 'hood' : 'chase';
      if (a === 'reset') this.resetCar();
      if (a === 'pause') {
        if (this.photoMode) this.togglePhotoMode();
        else this.openMenu();
      }
      if (a === 'gear') this.aircraftGearDown = !this.aircraftGearDown;
      if (a === 'photo') {
        if (this.contract && this.contract.def.type === 'photo') this.takePhoto();
        else this.togglePhotoMode();
      }
      if (a === 'exit-vehicle') {
        if (this.mode === 'fly') this.exitFlyMode();
        else if (this.mode === 'drive') this.exitToFoot();
        else this.enterNearbyVehicle();
      }
      if (a === 'replay') this.toggleReplay();
      if (a === 'capture' && this.photoMode) this.photoCaptureRequested = true;
    };

    window.addEventListener('keydown', () => this.audio.ensure(), { once: true });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F3') { e.preventDefault(); this.bench.toggle(); }
    });
    window.addEventListener('beforeunload', () => void this.persist());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.persist();
    });

    el('loading').style.display = 'none';
    el('hud').style.display = 'block';
    requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------------ UI

  private setupUI(): void {
    this.ui = new UI({
      onStartContract: (c) => this.startContract(c),
      onRepaint: (paint) => {
        if (repaintVehicle(this.profile, this.profile.activeVehicle, paint)) {
          this.spawnFromProfile(); // mesh color refresh
          this.renderScreen();
        }
      },
      onBuyEquipment: (id) => {
        if (buyEquipment(this.profile, id)) {
          this.foot && (this.foot as unknown as { refresh?: () => void }).refresh?.();
          this.renderScreen();
          const item = EQUIPMENT_SHOP.find((e) => e.id === id);
          if (item) this.flashToast(`${item.name} acquired`);
        }
      },
      onClaimChampionship: (id) => {
        const pay = claimChampionship(this.profile, id);
        if (pay) {
          addReputation(this.profile, 'racer', pay.rep);
          this.renderScreen();
          this.flashToast(`Championship purse: +₡${pay.credits.toLocaleString()} · +${pay.rep} rep`);
          void this.persist();
        }
      },
      onResume: () => this.resume(),
      onBuyVehicle: (id) => {
        if (buyVehicle(this.profile, id)) {
          this.spawnFromProfile();
          this.renderScreen();
        }
      },
      onSellVehicle: (i) => {
        if (sellVehicle(this.profile, i)) {
          this.spawnFromProfile();
          this.renderScreen();
        }
      },
      onRepairVehicle: (i) => {
        if (repairVehicle(this.profile, i)) {
          this.renderScreen();
          this.syncBodyDamage();
        }
      },
      onUpgrade: (vi, key) => {
        if (buyUpgrade(this.profile, vi, key as never)) {
          this.spawnFromProfile();
          this.renderScreen();
        }
      },
      onSelectVehicle: (i) => {
        this.profile.activeVehicle = i;
        this.spawnFromProfile();
        this.renderScreen();
      },
      onStartEvent: (e) => { if (e.type === 'flight') this.startFlightEvent(e); else this.startEvent(e); },
      onBuyAircraft: (id) => {
        const eco = AIRCRAFT_ECONOMY.get(id);
        if (!eco || this.profile.credits < eco.price) return;
        if (!(this.profile.licenses as Record<string, boolean>)[eco.licenseReq]) return;
        if (this.profile.aircraft.some((a) => a.id === id)) return;
        this.profile.credits -= eco.price;
        this.profile.aircraft.push({ id, hours: 0, condition: 1 });
        this.renderScreen();
      },
      onFly: (id) => {
        if (!this.profile.aircraft.some((a) => a.id === id)) return;
        this.enterFlyMode(id);
      },
      onBuyLicense: (id) => {
        grantLicense(this.profile, id);
        this.renderScreen();
      },
      onToggleAudio: () => {
        this.audio.ensure();
        this.audio.enabled = !this.audio.enabled;
        this.renderScreen();
      },
      onQuitToMenu: () => void this.persist().then(() => this.resume()),
      onOpenSettings: () => {
        this.screen = 'settings';
        this.ui.renderSettings(this.quality);
      },
      onSetQualityPreset: (preset) => {
        this.quality = { ...PRESETS[preset] };
        this.applyAndPersistQuality();
        this.ui.renderSettings(this.quality);
        this.flashToast(`Quality: ${preset}`);
      },
      onSetQualityField: (label, delta) => {
        const field = SettingsFieldMap[label];
        if (!field) return;
        const cur = this.quality[field] as number;
        const [min, max] = SETTINGS_BOUNDS[field] ?? [0, 1e9];
        const v = Math.round((Math.max(min, Math.min(max, cur + delta)) + Number.EPSILON) * 1000) / 1000;
        this.quality = { ...this.quality, [field]: v, preset: 'custom' };
        this.applyAndPersistQuality();
        this.ui.renderSettings(this.quality);
      },
      onToggleBenchmark: () => {
        this.bench.toggle();
        this.ui.renderSettings(this.quality);
      },
      onWatchReplay: () => {
        this.resume();
        this.toggleReplay();
      },
      onBuyProperty: (id) => {
        const def = PROPERTIES.find((pr) => pr.id === id);
        if (buyProperty(this.profile, id)) {
          this.renderScreen();
          this.flashToast(`${def?.name ?? 'Facility'} acquired — repair discount + rent active`);
          void this.persist();
        }
      },
      onTravelProperty: (id) => {
        this.fastTravelProperty(id);
      },
      onShowSaves: () => {
        this.screen = 'saves';
        void this.renderSavesScreen();
      },
      onSaveNow: () => {
        void this.persist().then(() => {
          this.flashToast('Saved');
          return this.renderSavesScreen();
        });
      },
      onExportSave: () => {
        const json = this.saves ? this.saves.exportJson(this.profile) : '';
        const blob = new Blob([json], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `meridian-save-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        this.flashToast('Save exported');
      },
      onImportSave: (file) => {
        void file.text().then(async (text) => {
          if (!this.saves) return;
          const res = await this.saves.importJson(text);
          if (!res.ok) {
            this.flashToast(`Import failed: ${res.error}`);
            return;
          }
          await this.reloadFromSaves();
          this.flashToast('Save imported — progression restored');
          void this.renderSavesScreen();
        });
      },
      onRestoreBackup: (n) => {
        void this.saves?.restoreBackup(n).then((p) => {
          if (p) {
            void this.reloadFromSaves();
            this.flashToast(`Backup ${n} restored`);
            void this.renderSavesScreen();
          } else {
            this.flashToast(`Backup ${n} is corrupt or missing`);
          }
        });
      },
      onWipeSave: () => {
        void this.saves?.wipe().then(async () => {
          await this.reloadFromSaves();
          this.flashToast('Save wiped — fresh start (backup 1 keeps the old data)');
          void this.renderSavesScreen();
        });
      },
    });
  }

  private async renderSavesScreen(): Promise<void> {
    if (!this.saves) return;
    const info = await this.saves.currentInfo();
    const backups = await this.saves.backupCount();
    this.ui.renderSaves({
      savedAt: info?.savedAt ?? null,
      valid: info ? info.valid : null,
      backups,
      hasSave: !!info,
    });
  }

  private applyAndPersistQuality(): void {
    if (!this.rc) return;
    if (this.postfx) this.postfx.setTier(tierForQuality(this.quality.pixelRatio));
    if (this.csmShadows) {
      this.csmShadows.setShadowsEnabled(this.quality.shadowRes > 0);
      this.csmShadows.csm.maxFar = Math.max(1200, this.quality.viewDistance);
      this.csmShadows.update();
    }
    applyQuality(this.quality, {
      rc: this.rc,
      clouds: this.clouds,
      setParticleDensity: (f) => this.weatherFx.setDensity(f),
      setVegetationDensity: (f) => this.props.setDensity(f),
    });
    if (this.saves) void saveQuality(this.saves, this.quality);
  }

  private openMenu(): void {
    this.screen = 'menu';
    this.profile.pos = { x: this.car.position.x, z: this.car.position.z };
    this.ui.renderMenu(this.profile, true);
  }

  private resume(): void {
    this.screen = 'none';
    this.ui.show('none');
    this.ui.hideRaceHud();
    this.lastPerf = performance.now();
  }

  private renderScreen(): void {
    if (this.screen === 'menu') this.ui.renderMenu(this.profile, true);
    else if (this.screen === 'garage') this.ui.renderGarage(this.profile);
    else if (this.screen === 'hangar') this.ui.renderHangar(this.profile);
    else if (this.screen === 'events') this.ui.renderEvents(this.profile);
    else if (this.screen === 'licenses') this.ui.renderLicenses(this.profile);
    else if (this.screen === 'map') this.ui.renderMap(this.profile);
    else if (this.screen === 'journal') this.ui.renderJournal(this.profile);
    else if (this.screen === 'contracts') this.ui.renderContracts(this.profile);
    else if (this.screen === 'championships') this.ui.renderChampionships(this.profile);
    else if (this.screen === 'achievements') this.ui.renderAchievements(this.profile);
    else if (this.screen === 'outfitter') this.ui.renderOutfitter(this.profile);
    else if (this.screen === 'properties') this.ui.renderProperties(this.profile);
    else if (this.screen === 'saves') void this.renderSavesScreen();
    else if (this.screen === 'settings') this.ui.renderSettings(this.quality);
  }

  // ------------------------------------------------------------------ vehicles

  /** Spawn the active profile vehicle with upgrades applied. */
  private spawnFromProfile(at?: { x: number; y: number; z: number; heading?: number }): void {
    // garage actions while on foot: board the (possibly new) car directly
    if (this.mode === 'foot') {
      this.disposeFoot();
      this.mode = 'drive';
    }
    const owned = this.profile.vehicles[this.profile.activeVehicle];
    const base = CATALOG.get(owned.id);
    if (!base) return;
    const spec = applyUpgrades(base, owned.upgrades);
    if (this.view) {
      this.rc.scene.remove(this.view.root);
      this.view.dispose();
    }
    if (this.car) this.world.world.removeRigidBody(this.car.body);
    const pos = at ?? { x: this.profile.pos.x, y: this.profile.pos.z ? 30 : 20, z: this.profile.pos.z };
    this.car = new VehicleEntity(this.world, spec, { x: pos.x, y: pos.y, z: pos.z });
    if (at?.heading !== undefined) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.heading);
      this.car.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }
    this.view = createVehicleView(spec, owned.paint);
    this.rc.scene.add(this.view.root);
    this.csmShadows?.register(this.view.root);
    this.syncBodyDamage();
    this.camRig.reset(this.car, this.rc.camera);
    el('vehicle-name').textContent = spec.name;
    this.audio.setEngineProfile(engineAudioParams(spec.engine, spec.engine.peakTorqueNm));
  }

  /** Take control of an owned aircraft at Meridian Intl. */
  private enterFlyMode(id: string): void {
    const cfg = AIRCRAFT.get(id);
    if (!cfg) return;
    this.mode = 'fly';
    this.activeAircraftId = id;
    const af = AIRFIELDS[0]; // Meridian Intl
    const yaw = yawFor(Math.sin(af.heading), Math.cos(af.heading));
    const elev = this.worldModel.terrainHeight(af.center.x, af.center.y);
    const px = af.center.x - Math.sin(af.heading) * af.lengthM * 0.35;
    const pz = af.center.y - Math.cos(af.heading) * af.lengthM * 0.35;
    this.aircraft = new AircraftEntity(this.world, cfg, { x: px, y: elev + 2.55, z: pz, heading: yaw });
    // service-history weathering: per-aircraft seed keeps wear patterns distinct
    this.playerAircraftWeathering = makeWeatheringMaps(
      (0x51ce3d1 + id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) >>> 0,
      0.55,
    );
    this.aircraftView = createAircraftView(cfg, 0xdfe3e8, this.playerAircraftWeathering);
    this.rc.scene.add(this.aircraftView.root);
    this.csmShadows?.register(this.aircraftView.root);
    this.resume();
    this.flashToast(`${cfg.name} — Meridian Intl. Full throttle (W), rotate at speed (↑).`);
  }

  private exitFlyMode(): void {
    if (this.mode !== 'fly' || !this.aircraft || !this.aircraftView) return;
    const p = this.aircraft.position;
    const h = this.worldModel.terrainHeight(p.x, p.z);
    if (this.aircraft.telemetry.altitudeM - h > 4) {
      this.flashToast('Land first (X only works on the ground).');
      return;
    }
    // leaving the aircraft mid-event ends it with the current score
    if (this.formationEvent) this.finishFormationEvent();
    this.profile.pos = { x: p.x, z: p.z };
    this.rc.scene.remove(this.aircraftView.root);
    this.aircraftView.dispose();
    this.world.world.removeRigidBody(this.aircraft.body);
    this.aircraft = null;
    this.aircraftView = null;
    this.activeAircraftId = null;
    this.mode = 'drive';
    this.spawnFromProfile({ x: p.x, y: h + 1.2, z: p.z, heading: 0 });
    this.resume();
  }

  // ------------------------------------------------------------------ on foot

  /** X while driving: park the car and step out. The body stays in the world. */
  private exitToFoot(): void {
    if (this.mode !== 'drive' || this.foot) return;
    const p = this.car.position;
    const fwd = this.car.forwardVec();
    const heading = Math.atan2(-fwd.z, fwd.x);
    // stand beside the driver door (left side of the car)
    const sideX = -Math.sin(heading) * 2.1;
    const sideZ = -Math.cos(heading) * 2.1;
    const fx = p.x + sideX, fz = p.z + sideZ;
    this.mode = 'foot';
    this.foot = new CharacterRig(this.rc.scene, fx, fz, heading + Math.PI / 2);
    this.profile.pos = { x: fx, z: fz };
    this.resume();
    this.flashToast('On foot — WASD walk, SHIFT run, X to get back in');
  }

  /** X while on foot: get into the parked car if close enough. */
  private enterNearbyVehicle(): void {
    if (this.mode !== 'foot' || !this.foot) return;
    const fp = this.foot.position;
    const cp = this.car.position;
    if (Math.hypot(fp.x - cp.x, fp.z - cp.z) > 5) {
      this.flashToast(`No vehicle nearby (car is ${Math.round(Math.hypot(fp.x - cp.x, fp.z - cp.z))}m away)`);
      return;
    }
    this.disposeFoot();
    this.mode = 'drive';
    this.profile.pos = { x: cp.x, z: cp.z };
    this.resume();
    this.flashToast(`Back in the ${this.car.spec.name}`);
  }

  private disposeFoot(): void {
    if (!this.foot) return;
    this.foot.dispose(this.rc.scene);
    this.foot = null;
  }

  /** Visual dents track body condition (repairs restore exactly) — and the
   *  physics feels them: dented bodies drag up to +28%. */
  private syncBodyDamage(): void {
    const v = this.profile.vehicles[this.profile.activeVehicle];
    if (!v) return;
    const level = Math.max(0, Math.min(1, 1 - v.condition.body));
    if (this.view) this.view.setBodyDamage(level);
    this.car?.setBodyDamage(level);
  }

  private resetCar(): void {
    const p = this.car.position;
    const h = this.worldModel.terrainHeight(p.x, p.z);
    this.car.reset({ x: p.x, y: Math.max(p.y, h) + 1.0, z: p.z });
  }

  // ------------------------------------------------------------------ racing

  private startEvent(event: EventDef): void {
    if (event.type === 'drift') this.startDriftEvent(event);
    else this.startRaceEvent(event);
  }

  private startDriftEvent(event: EventDef): void {
    const road = this.worldModel.roads.get(event.routeId);
    if (!road) return;
    this.driftEvent = event;
    this.drift = new DriftSession();
    this.lastDriftBank = 0;
    this.driftTimerS = event.durationS ?? 75;
    const s0 = road.spline.length * 0.3;
    const p = road.spline.pointAt(s0);
    const heading = yawFor(road.spline.tangentAt(s0).x, road.spline.tangentAt(s0).y);
    const spacing = road.spline.length / Math.max(1, road.spline.sampleCount - 1);
    const elev = road.elev[Math.min(road.elev.length - 1, Math.round(s0 / spacing))];
    this.spawnFromProfile({ x: p.x, y: elev + 1.1, z: p.y, heading });
    this.resume();
    this.ui.showRaceHud();
    this.flashToast(`${event.name}: ${event.targetScore} pts in ${event.durationS}s. Slide!`);
  }

  private finishDriftEvent(): void {
    const event = this.driftEvent!;
    this.drift.finish();
    const def: DriftEventDef = {
      id: event.id, name: event.name,
      targetScore: event.targetScore ?? 1000,
      rewardTier: event.rewardTier,
    };
    const res = evaluateDriftEvent(this.drift, def);
    if (res.passed) {
      this.profile.credits += res.credits;
      addXp(this.profile, 'ground', res.xp);
      addReputation(this.profile, 'racer', Math.round(res.xp * 0.6));
      applyWear(this.profile.vehicles[this.profile.activeVehicle], 6, 1.4);
    }
    const prev = this.profile.records[event.id];
    const score = Math.round(this.drift.total);
    const newRecord = !prev || score > prev.bestTimeMs;
    if (newRecord && score > 0) {
      this.profile.records[event.id] = { bestTimeMs: score, bestPos: res.passed ? 1 : 0 };
    }
    void this.persist();
    this.ui.hideRaceHud();
    this.ui.renderResults({
      eventName: event.name,
      position: res.passed ? 1 : 0, total: 1, timeMs: Math.round((event.durationS ?? 75) * 1000),
      credits: res.passed ? res.credits : 0, xp: res.passed ? res.xp : 0, rep: res.passed ? Math.round(res.xp * 0.6) : 0,
      newRecord,
      scoreLine: `${score} pts · target ${def.targetScore} · grade ${grade(score)}${res.passed ? ' · PASSED' : ' · FAILED'}`,
    });
    this.screen = 'results';
    this.driftEvent = null;
  }

  private startRaceEvent(event: EventDef): void {
    const road = this.worldModel.roads.get(event.routeId);
    if (!road) return;
    this.raceEvent = event;
    const s0 = road.spline.length * 0.02;
    const p = road.spline.pointAt(s0);
    const heading = yawFor(road.spline.tangentAt(s0).x, road.spline.tangentAt(s0).y);
    const spacing = road.spline.length / Math.max(1, road.spline.sampleCount - 1);
    const elev = road.elev[Math.min(road.elev.length - 1, Math.round(s0 / spacing))];
    this.race = new RaceSession({ event, route: road.spline, routeElev: road.elev });
    this.spawnFromProfile({ x: p.x, y: elev + 1.1, z: p.y, heading });
    this.resume();
    this.clearAiViews();
    const spec = rivalSpec(event.rewardTier);
    for (const r of this.race.racers) {
      if (!r.ai) continue;
      const view = createVehicleView(spec, AI_PAINTS[parseInt(r.id.slice(3), 10) % AI_PAINTS.length]);
      this.rc.scene.add(view.root);
      this.csmShadows?.register(view.root);
      this.aiViews.push({ view, racer: r });
    }
    this.ui.showRaceHud();
  }

  private startContract(c: ContractDef): void {
    this.contract = startContract(c);
    this.resume();
    this.flashToast(`Contract accepted: ${c.title}`);
  }

  private takePhoto(): void {
    if (!this.contract || this.contract.def.type !== 'photo') return;
    const r = tickContract(this.contract, this.car.position.x, this.car.position.z, 0, 1, 0);
    if (r === 'photo') {
      const payout = contractPayout(this.contract);
      this.profile.credits += payout.credits;
      addXp(this.profile, 'expedition', payout.xp);
      addReputation(this.profile, 'explorer', Math.round(payout.xp * 0.5));
      this.flashToast(`Shot delivered: +\u20a1${payout.credits.toLocaleString()}`);
      this.contract = null;
      void this.persist();
    } else {
      this.flashToast('Get closer to the subject first.');
    }
  }

  private startFlightEvent(event: EventDef): void {
    const road = this.worldModel.roads.get(event.routeId);
    if (!road) return;
    this.flightEvent = event;
    this.resume();
    if (event.formation) { this.startFormationEvent(event); return; }
    if (event.id === 'intl_landing') {
      const af = AIRFIELDS[0];
      this.landing = makeLandingChallenge({ x: af.center.x, z: af.center.y });
      this.enterFlyMode('sparrow_152');
      this.flashToast('Circuit the field and land back in the zone. Gentle touchdown pays.');
    } else {
      this.clearGateMeshes();
      this.gateCourse = buildGateCourse(road.spline, road.elev, 12, 120);
      const gateMat = new THREE.MeshStandardMaterial({ color: 0xe0a13a, emissive: 0xe0a13a, emissiveIntensity: 0.55, transparent: true, opacity: 0.7 });
      for (const gate of this.gateCourse.gates) {
        const m = new THREE.Mesh(new THREE.TorusGeometry(gate.radius, 2.5, 8, 24), gateMat.clone());
        m.position.set(gate.x, gate.y, gate.z);
        const idx = clamp(Math.round(gate.index * (road.spline.length / (this.gateCourse.gates.length + 1)) / (road.spline.length / Math.max(1, road.spline.sampleCount - 1))), 0, road.spline.sampleCount - 1);
        m.rotation.y = road.spline.headingAt(road.spline.sampleS(idx));
        this.rc.scene.add(m);
        this.gateMeshes.push(m);
      }
      this.enterFlyMode('sparrow_152');
      this.flashToast(`Gate run: ${this.gateCourse.gates.length} gates. Fly through the rings!`);
    }
  }

  private clearGateMeshes(): void {
    for (const m of this.gateMeshes) this.rc.scene.remove(m);
    this.gateMeshes = [];
    this.gateCourse = null;
    this.landing = null;
    this.flightEvent = null;
  }

  private finishFlightEvent(): void {
    const event = this.flightEvent;
    if (!event) return;
    const score = this.gateCourse ? gateScore(this.gateCourse) : 900;
    const payout = { credits: Math.round(score * (event.rewardTier >= 3 ? 2.4 : 1.4)), xp: Math.round(score / 6) };
    this.profile.credits += payout.credits;
    addXp(this.profile, 'air', payout.xp);
    addReputation(this.profile, 'pilot', Math.round(payout.xp * 0.6));
    void this.persist();
    this.clearGateMeshes();
    this.flashToast(`${event.name} complete: +\u20a1${payout.credits.toLocaleString()} \u00b7 +${payout.xp} XP`);
  }

  private clearAiViews(): void {
    for (const a of this.aiViews) {
      this.rc.scene.remove(a.view.root);
      a.view.dispose();
    }
    this.aiViews = [];
  }

  private finishRace(): void {
    const race = this.race!;
    const event = this.raceEvent!;
    const position = race.playerFinishPosition();
    const payout = eventPayout(event, position);
    const prevRecord = this.profile.records[event.id];
    const timeMs = race.player.finishTimeMs;
    const newRecord = !prevRecord || timeMs < prevRecord.bestTimeMs;
    this.profile.credits += payout.credits;
    addXp(this.profile, 'ground', payout.xp);
    addReputation(this.profile, 'racer', Math.round(payout.xp * 0.6));
    this.profile.records[event.id] = {
      bestTimeMs: newRecord ? timeMs : prevRecord!.bestTimeMs,
      bestPos: Math.min(position, prevRecord?.bestPos ?? 99),
    };
    applyWear(this.profile.vehicles[this.profile.activeVehicle], 8 + event.rewardTier * 4, event.type === 'rally' ? 2.2 : 1.2);
    // championship series advance + unlock toasts
    for (const c of advanceChampionships(this.profile, event.id)) {
      const pay = claimChampionship(this.profile, c.id);
      if (pay) {
        this.profile.credits += 0; // bonus already credited by claim
        addReputation(this.profile, 'racer', pay.rep);
        this.flashToast(`CHAMPIONSHIP WON: ${c.name} · +₡${pay.credits.toLocaleString()}`);
      }
    }
    for (const a of evaluateAchievements(this.profile)) {
      this.profile.achievements.push(a);
      this.flashToast(`Achievement: ${a.replace(/_/g, ' ')}`);
    }
    void this.persist();
    void this.persist();
    this.clearAiViews();
    this.ui.hideRaceHud();
    this.race = null;
    this.raceEvent = null;
    this.ui.renderResults({
      eventName: event.name, position, total: race.racers.length, timeMs,
      credits: payout.credits, xp: payout.xp, rep: Math.round(payout.xp * 0.6), newRecord,
    });
    this.screen = 'results';
  }

  // ------------------------------------------------------------------ discoveries

  /** Lay persistent track ribbons on snow/sand/dirt/mud surfaces. */
  private emitTracks(): void {
    const p = this.car.position;
    const h = this.worldModel.terrainHeight(p.x, p.z);
    const surface = this.worldModel.surfaceAt(p.x, p.z, h);
    const deformable = surface === SurfaceType.FreshSnow || surface === SurfaceType.PackedSnow ||
      surface === SurfaceType.Sand || surface === SurfaceType.Dirt || surface === SurfaceType.Mud ||
      surface === SurfaceType.Gravel || this.snowField.sample(p.x, p.z).depth > 0.01;
    if (!deformable || this.car.telemetry.speedKmh < 2 || this.car.telemetry.wheelContacts < 2) {
      this.lastTrackPos = null;
      this.tracks.resetTrail();
      return;
    }
    if (this.lastTrackPos && Math.hypot(p.x - this.lastTrackPos.x, p.z - this.lastTrackPos.z) > 0.35) {
      const snowDepth = this.snowField.sample(p.x, p.z).depth;
      const col: [number, number, number] = surface === SurfaceType.Sand
        ? [0.55, 0.47, 0.33]
        : snowDepth > 0.01 ? [0.62, 0.67, 0.74]   // compacted snow ruts
        : surface === SurfaceType.Mud ? [0.22, 0.17, 0.12]
        : [0.30, 0.26, 0.20];
      this.tracks.addSegment(p.x, h, p.z, col, this.car.spec.halfExtents.z * 0.72);
      this.lastTrackPos = { x: p.x, z: p.z };
    } else if (!this.lastTrackPos) {
      this.lastTrackPos = { x: p.x, z: p.z };
    }
  }

  private tickContractAndFlight(dtS: number): void {
    // contracts work on foot near the parked car too (KNOWN ISSUE (d) sweep):
    // the delivery radius check uses the active position, the cargo wears on
    // the vehicle either way
    if (this.contract && this.mode !== 'fly') {
      const p = this.mode === 'foot' && this.foot ? this.foot.position : this.car.position;
      const ev = tickContract(this.contract, p.x, p.z, dtS, this.profile.vehicles[this.profile.activeVehicle].condition.body, this.car.telemetry.speedKmh);
      if (ev === 'arrived') {
        if (this.contract.phase === 'toDropoff' && this.contract.def.type !== 'photo') {
          this.flashToast('Cargo secured. Deliver it!');
        } else if (this.contract.phase === 'done') {
          if (this.profile.equipment.fuelTank) this.contract.damagePenalty *= 0.7;
          const payout = contractPayout(this.contract);
          this.profile.credits += payout.credits;
          addXp(this.profile, 'expedition', payout.xp);
          addReputation(this.profile, 'explorer', Math.round(payout.xp * 0.5));
          this.flashToast(`Contract complete: +\u20a1${payout.credits.toLocaleString()}${payout.penalized ? ' (damage docked)' : ''}`);
          this.contract = null;
          void this.persist();
        }
      }
    }
    if (this.gateCourse && this.aircraft && this.mode === 'fly') {
      const ap = this.aircraft.position;
      const res = tickGateCourse(this.gateCourse, ap.x, ap.y, ap.z, this.aircraft.telemetry.airspeedKmh / 3.6, dtS);
      if (res === 'gate' || res === 'finished') {
        const idx = Math.min(this.gateCourse.nextGate, this.gateMeshes.length - 1);
        this.gateMeshes.forEach((m, i) => {
          (m.material as THREE.MeshStandardMaterial).emissiveIntensity = i === idx ? 1.1 : 0.35;
        });
        if (res === 'gate') this.flashToast(`Gate ${this.gateCourse.nextGate}/${this.gateCourse.gates.length}`);
        if (res === 'finished') this.finishFlightEvent();
      }
    }
    if (this.landing && this.aircraft && this.mode === 'fly') {
      const agl = this.aircraft.position.y - this.worldModel.terrainHeight(this.aircraft.position.x, this.aircraft.position.z);
      const onGround = this.aircraft.telemetry.onGround;
      if (!onGround && agl > 8) this.wasAirborne = true;
      if (this.wasAirborne && onGround && agl < 3) {
        const p = this.aircraft.position;
        const score = scoreLanding(this.landing, Math.abs(this.aircraft.telemetry.vspeedMs), p.x, p.z);
        if (this.landing.centerDist < this.landing.radius * 2.5) {
          this.profile.credits += score;
          addXp(this.profile, 'air', Math.round(score / 4));
          addReputation(this.profile, 'pilot', Math.round(score / 8));
          this.flashToast(`Landing scored ${score} (VS ${this.landing.touchdownVsMs.toFixed(1)} m/s, ${Math.round(this.landing.centerDist)}m off)`);
          void this.persist();
        }
        this.wasAirborne = false;
        this.landing = null;
        this.flightEvent = null;
      }
    }
    // objective HUD
    const obj = this.contract ? contractObjective(this.contract) : null;
    let objEl = document.getElementById('objective');
    if (!objEl) {
      objEl = document.createElement('div');
      objEl.id = 'objective';
      objEl.style.cssText = 'position:fixed;top:130px;left:50%;transform:translateX(-50%);z-index:14;color:#e8e6e0;background:rgba(12,15,20,0.8);border:1px solid rgba(255,255,255,0.1);padding:6px 16px;border-radius:6px;font-size:12px;letter-spacing:0.1em';
      document.body.appendChild(objEl);
    }
    if (obj && this.mode === 'drive') {
      const p = this.car.position;
      const dist = Math.hypot(p.x - obj.x, p.z - obj.z);
      const bearing = Math.atan2(obj.z - p.z, obj.x - p.x) * 180 / Math.PI;
      objEl.textContent = `${obj.label}: ${Math.round(dist)}m \u00b7 bearing ${Math.round((bearing + 360) % 360)}\u00b0`;
      objEl.style.display = 'block';
    } else if (this.gateCourse && this.mode === 'fly') {
      objEl.textContent = `Gates ${this.gateCourse.nextGate}/${this.gateCourse.gates.length} \u00b7 ${this.gateCourse.elapsedS.toFixed(1)}s`;
      objEl.style.display = 'block';
    } else if (this.landing) {
      objEl.textContent = 'Land back at Meridian Intl \u2014 inside the zone, gentle vertical speed';
      objEl.style.display = 'block';
    } else {
      objEl.style.display = 'none';
    }
  }

  private checkDiscoveries(): void {
    // works on foot too: track the ACTIVE position (character or car)
    const p = this.mode === 'foot' && this.foot
      ? this.foot.position
      : this.car.position;
    for (const d of DISCOVERIES) {
      if (this.profile.discoveries.includes(d.id)) continue;
      if (Math.hypot(p.x - d.pos.x, p.z - d.pos.y) < d.radius) {
        this.profile.discoveries.push(d.id);
        this.profile.credits += d.rewardCredits;
        addXp(this.profile, 'expedition', d.rewardXp);
        addReputation(this.profile, 'explorer', Math.round(d.rewardXp * 0.5));
        this.flashToast(`Discovery: ${d.name} · +₡${d.rewardCredits}`);
      }
    }
  }

  private toastUntil = 0;
  private flashToast(msg: string): void {
    let t = document.getElementById('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.style.cssText = 'position:fixed;top:88px;left:50%;transform:translateX(-50%);z-index:18;background:rgba(12,15,20,0.9);border:1px solid rgba(224,161,58,0.5);color:#e0a13a;padding:10px 20px;border-radius:6px;font-size:13px;letter-spacing:0.08em;transition:opacity 0.5s';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    this.toastUntil = performance.now() + 4200;
  }

  // ------------------------------------------------------------------ photo mode

  private photoMode = false;
  private photoOrbit = { angle: 0.6, height: 3.2, dist: 9 };
  private photoHint: HTMLDivElement | null = null;
  private photoCaptureRequested = false;

  /** P in free roam: freeze the world and orbit a cinematic camera. */
  private togglePhotoMode(): void {
    this.photoMode = !this.photoMode;
    if (this.photoMode) {
      el('hud').style.display = 'none';
      if (!this.photoHint) {
        this.photoHint = document.createElement('div');
        this.photoHint.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:40;color:#c8d2dc;background:rgba(8,11,15,0.7);border:1px solid rgba(255,255,255,0.1);padding:7px 16px;border-radius:6px;font-size:11px;letter-spacing:0.14em;pointer-events:none';
        document.body.appendChild(this.photoHint);
      }
      this.photoHint.textContent = 'PHOTO MODE — ← → orbit · ↑ ↓ height · W/S zoom · ENTER capture · P / ESC done';
      this.photoHint.style.display = 'block';
      const fwd = this.car.forwardVec();
      this.photoOrbit.angle = Math.atan2(-fwd.z, fwd.x) + Math.PI * 0.75;
    } else {
      el('hud').style.display = 'block';
      if (this.photoHint) this.photoHint.style.display = 'none';
      this.lastPerf = performance.now();
    }
  }

  /** Grab the rendered frame into the journal (downscaled JPEG). */
  private capturePhoto(): void {
    try {
      const src = this.rc.renderer.domElement;
      const w = 384;
      const h = Math.round((src.height / src.width) * w);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(src, 0, 0, w, h);
      const data = c.toDataURL('image/jpeg', 0.72);
      const p = this.car.position;
      const label = `${this.worldModel.regionAt(p.x, p.z)?.name ?? 'Vantara'}`;
      this.profile.photos.push({ data, x: Math.round(p.x), z: Math.round(p.z), timeH: this.worldTimeH, label });
      while (this.profile.photos.length > 24) this.profile.photos.shift();
      this.flashToast('Shot saved to the journal (Menu → Journal)');
      void this.persist();
    } catch {
      this.flashToast('Capture failed (canvas unavailable)');
    }
  }

  // ------------------------------------------------------------------ replay

  /** T: play back the last ~45s of driving with a slow cinematic orbit. */
  private toggleReplay(): void {
    if (this.photoMode) this.togglePhotoMode();
    if (this.replayActive) {
      this.replayActive = false;
      this.replayPlayer = null;
      if (this.replayHud) this.replayHud.style.display = 'none';
      el('hud').style.display = 'block';
      this.lastPerf = performance.now();
      return;
    }
    if (this.mode === 'foot' || this.replay.count < 2) {
      this.flashToast('Not enough flying/driving recorded yet.');
      return;
    }
    this.replayPlayer = new ReplayPlayer(this.replay.snapshot());
    this.replayOrbitAngle = Math.PI * 0.4;
    this.replayActive = true;
    el('hud').style.display = 'none';
    if (!this.replayHud) {
      this.replayHud = document.createElement('div');
      this.replayHud.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:40;color:#c8d2dc;background:rgba(8,11,15,0.7);border:1px solid rgba(255,255,255,0.1);padding:7px 16px;border-radius:6px;font-size:11px;letter-spacing:0.14em;pointer-events:none';
      document.body.appendChild(this.replayHud);
    }
    this.replayHud.textContent = 'REPLAY 1.00x · ↑↓ speed · T / ESC exit';
    this.replayHud.style.display = 'block';
  }

  // ------------------------------------------------------------------ persistence

  private async persist(): Promise<void> {
    if (!this.saves) return;
    this.profile.pos = { x: this.car.position.x, z: this.car.position.z };
    this.profile.worldTimeH = this.worldTimeH;
    await this.saves.save(this.profile);
  }

  // ------------------------------------------------------------------ loop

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

    const paused = this.screen !== 'none' || this.photoMode || this.replayActive;

    if (!paused && this.mode === 'fly' && this.aircraft) {
      this.accumulator += frameDt;
      let steps = 0;
      // throttle ramps with W/S held
      if (this.input.throttleUp) this.aircraftThrottle = Math.min(1, this.aircraftThrottle + frameDt * 0.6);
      if (this.input.throttleDown) this.aircraftThrottle = Math.max(0, this.aircraftThrottle - frameDt * 0.6);
      const flightInput: FlightInput = {
        throttle: this.aircraftThrottle,
        elevator: this.flightCtl.pitch,
        aileron: this.flightCtl.roll,
        rudder: this.flightCtl.rudder,
        flaps: 0,
        gearDown: this.aircraftGearDown,
        brake: this.input.brakes ? 1 : 0,
      };
      // analog ramping: exponential ease toward the raw key axes (~0.3s)
      {
        const k = Math.min(1, frameDt * 3.2);
        this.flightCtl.pitch += (this.input.pitch - this.flightCtl.pitch) * k;
        this.flightCtl.roll += (this.input.roll - this.flightCtl.roll) * k;
        this.flightCtl.rudder += (this.input.rudder - this.flightCtl.rudder) * k;
      }
      const ap = this.aircraft.position;
      const wind = this.weather.gustWind(this.profile.playtimeS, ap.y);
      const phStart = performance.now();
      while (this.accumulator >= DT && steps < MAX_SUBSTEPS) {
        const agl = this.aircraft.position.y - this.worldModel.terrainHeight(this.aircraft.position.x, this.aircraft.position.z);
        this.aircraft.step(this.world, flightInput, DT, agl, wind);
        this.world.step();
        this.accumulator -= DT;
        steps++;
      }
      if (steps === MAX_SUBSTEPS && this.accumulator > DT) this.accumulator = 0;
      this.physicsMs = performance.now() - phStart;

      // hours accumulate while flying
      const flown = this.profile.aircraft.find((a) => a.id === this.activeAircraftId);
      if (flown) flown.hours += frameDt / 3600;
      this.audio.updateGame(frameDt, {
        aircraft: {
          jet: this.aircraft.cfg.jet, spool: this.aircraft.telemetry.rpmOrSpool,
          throttle: this.aircraftThrottle, vol: 1,
        },
        wind: { speedMs: this.aircraft.telemetry.airspeedKmh / 3.6, weatherWindMs: this.weather.params.windSpeed },
      });
      this.aircraftPropAngle += (this.aircraft.cfg.jet ? 30 : 40 + this.aircraftThrottle * 120) * frameDt;
      // formation flight challenge (leader runs its course while you hold the band)
      if (this.formationEvent) this.tickFormation(frameDt);
      // replay ring buffer works in the air too
      this.profile.playtimeS += frameDt;
      {
        const aq = this.aircraft.body.rotation();
        const ap2 = this.aircraft.position;
        this.replay.record({
          tMs: Math.round(this.profile.playtimeS * 1000),
          x: ap2.x, y: ap2.y, z: ap2.z,
          qx: aq.x, qy: aq.y, qz: aq.z, qw: aq.w,
        });
      }
    } else if (!paused && this.mode === 'drive') {
      this.accumulator += frameDt;
      let steps = 0;
      const input = this.simInput();
      const phStart = performance.now();
      while (this.accumulator >= DT && steps < MAX_SUBSTEPS) {
        const cp = this.car.position;
        const h = this.worldModel.terrainHeight(cp.x, cp.z);
        const st = makeSurfaceState(this.worldModel.surfaceAt(cp.x, cp.z, h));
        st.wetness = this.weather.wetness;
        st.temperatureC = this.weather.params.temperatureC;
        // river immersion: hydrodynamic drag + buoyancy (see vehicle step)
        const riW = this.worldModel.riverInfo(cp.x, cp.z);
        if (riW && riW.dist < 7 && cp.y < riW.waterY + 0.3) {
          st.waterImmersion = Math.max(0, Math.min(1, (riW.waterY - (cp.y - 0.3)) / 1.2));
        }
        // snow field feeds grip: depth + fresh fraction under the car
        const snowSample = this.snowField.sample(cp.x, cp.z);
        if (snowSample.depth > 0.005 && st.base !== SurfaceType.Concrete) {
          st.snowDepthM = snowSample.depth;
          st.freshFraction = snowSample.fresh;
        }
        this.car.setSurfaceState(st);
      // all-terrain tire set: grip bonus on soft/rough surfaces
      this.car.gripMultiplier = this.profile.equipment.tires &&
        (st.base === SurfaceType.Gravel || st.base === SurfaceType.Dirt ||
         st.base === SurfaceType.Mud || st.base === SurfaceType.Sand) ? 1.12 : 1;
        this.car.step(DT, input);
        this.world.step();
        // wheel-by-wheel snow compaction + persistent track ribbons
        const snowOnRoad = snowSample.depth > 0.005;
        if (snowOnRoad || this.car.wheelState(0).contact) {
          for (let wi = 0; wi < 4; wi++) {
            const ws = this.car.wheelState(wi);
            if (!ws.contact) continue;
            const worldQ = new THREE.Quaternion(this.car.rotationQuat.x, this.car.rotationQuat.y, this.car.rotationQuat.z, this.car.rotationQuat.w);
            const local = new THREE.Vector3(ws.conn.x, ws.conn.y - ws.suspLen - ws.radius + 0.05, ws.conn.z).applyQuaternion(worldQ);
            const wx = cp.x + local.x, wz = cp.z + local.z;
            if (snowOnRoad) this.snowField.wheelRoll(wx, wz, this.car.spec.massKg / 4, this.car.telemetry.slipRatio * 0.5);
          }
        }
        this.accumulator -= DT;
        steps++;
      }
      if (steps === MAX_SUBSTEPS && this.accumulator > DT) this.accumulator = 0;
      this.physicsMs = performance.now() - phStart;

      // hard-impact detection: sudden speed drop = wall/object slam
      const nowMs = this.car.telemetry.speedKmh / 3.6;
      const drop = this.prevSpeedMs - nowMs;
      if (drop > 3.5) {
        const intensity = Math.min(1.5, drop / 8);
        const fwdV = this.car.forwardVec();
        const cpv = this.car.position;
        this.impactFx.spawn(cpv.x + fwdV.x * 1.6, cpv.y, cpv.z + fwdV.z * 1.6, intensity, fwdV.x, fwdV.z);
        this.audio.playCrunch(intensity);
        const v0 = this.profile.vehicles[this.profile.activeVehicle];
        v0.condition.body = Math.max(0.05, v0.condition.body - intensity * 0.035);
        this.syncBodyDamage();
      }
      this.prevSpeedMs = nowMs;

      // engine smoke scales with engine damage
      const veh0 = this.profile.vehicles[this.profile.activeVehicle];
      const engDamage = 1 - veh0.condition.engine;
      if (engDamage > 0.45) {
        const f2 = this.car.forwardVec();
        const c2 = this.car.position;
        this.smokeFx.setEmitter(c2.x + f2.x * 1.0, c2.y, c2.z + f2.z * 1.0, (engDamage - 0.45) / 0.55, engDamage);
      } else {
        this.smokeFx.setEmitter(0, 0, 0, 0, 0);
      }
    } else if (!paused && this.mode === 'foot' && this.foot) {
      // on foot: character walks, car stays parked in the world
      const dist = this.foot.step(frameDt, {
        forward: this.input.footForward,
        turn: this.input.footTurn,
        sprint: this.input.sprint,
      }, (x, z) => this.worldModel.terrainHeight(x, z));
      const fp = this.foot.position;
      this.profile.pos = { x: fp.x, z: fp.z };
      this.profile.playtimeS += frameDt;
      this.traffic.update(fp.x, fp.z, frameDt, 0);
      // footsteps: one sound per stride, tone by surface
      if (dist > 0) {
        this.footstepAcc += dist;
        const stride = this.input.sprint ? 1.9 : 1.45;
        if (this.footstepAcc >= stride) {
          this.footstepAcc = 0;
          const surf = this.worldModel.surfaceAt(fp.x, fp.z, this.worldModel.terrainHeight(fp.x, fp.z));
          const hard = surf === SurfaceType.DryAsphalt || surf === SurfaceType.WetAsphalt
            || surf === SurfaceType.Concrete || surf === SurfaceType.Ice;
          this.audio.playFootstep(hard, this.input.sprint ? 1.15 : 0.9);
        }
      }
      void this.saves?.maybeAutosave(this.profile, this.profile.playtimeS);
    }

    // ambient world life (all modes): wildlife + civilian air traffic +
    // property rent economy — runs every unpaused frame
    if (!paused) {
      const ap = this.activePlayerPos();
      const aglPlayer = ap.y - this.worldModel.terrainHeight(ap.x, ap.z);
      this.wildlife.update(frameDt, {
        x: ap.x, y: ap.y, z: ap.z,
        airborne: this.mode === 'fly' && aglPlayer > 8,
        fast: this.mode === 'drive' && this.car.telemetry.speedKmh > 40,
      });
      this.wildlifeView.update(this.wildlife.flocks(), this.wildlife.animals());
      // ambient bird calls: occasional chirp when a flock is nearby
      for (const f of this.wildlife.flocks()) {
        const d = Math.hypot(ap.x - f.anchorX, ap.z - f.anchorZ);
        if (d < 420 && Math.random() < frameDt * (0.5 * (1 - d / 420))) {
          this.audio.playBirdChirp(Math.max(0.25, 1 - d / 420));
          break;
        }
      }
      this.airTraffic.update(frameDt);
      this.syncAirTrafficViews();
      if (this.mode === 'drive') {
        // property rent: accrues with distance, collected by visiting
        accruePropertyRent(this.profile, (this.car.telemetry.speedKmh * frameDt) / 3600);
        const rent = collectPropertyRent(this.profile, ap.x, ap.z);
        if (rent > 0) {
          this.flashToast(`Rent collected: +₡${rent.toLocaleString()}`);
          void this.persist();
        }
      }
    }

    // drive-mode gameplay: race session, wear, tracks, contracts, drift, economy
    if (!paused && this.mode === 'drive') {
      // race session
      if (this.race) {
        this.race.stepAI(frameDt);
        const cp = this.car.position;
        this.race.updatePlayer(cp.x, cp.z, frameDt * 1000);
        for (const a of this.aiViews) {
          const t = this.race.aiTransform(a.racer);
          if (t) {
            const ay = this.worldModel.terrainHeight(t.x, t.z);
            a.view.updateKinematic(t.x, ay + 0.05, t.z, t.heading + Math.PI / 2);
          }
        }
        this.ui.updateRaceHud({
          phase: this.race.phase, countdown: this.race.countdown,
          pos: this.race.playerPosition(), total: this.race.racers.length,
          lap: Math.min(this.race.player.lap, this.race.totalLaps), laps: this.race.totalLaps,
          timeMs: this.race.elapsedMs,
        });
        if (this.race.phase === 'finished') this.finishRace();
      }

      // wear + odometer
      this.kmSinceLastWear += this.car.telemetry.speedKmh * frameDt / 3600;
      if (this.kmSinceLastWear > 1) {
        const vehicle = this.profile.vehicles[this.profile.activeVehicle];
        const harsh = this.worldModel.surfaceAt(this.car.position.x, this.car.position.z, this.worldModel.terrainHeight(this.car.position.x, this.car.position.z)) === SurfaceType.DryAsphalt ? 0.8 : 1.6;
        applyWear(vehicle, this.kmSinceLastWear, harsh);
        this.kmSinceLastWear = 0;
        this.syncBodyDamage();
      }

      this.emitTracks();
      this.tickContractAndFlight(frameDt);
      this.checkDiscoveries();
      this.profile.playtimeS += frameDt;
      // replay ring buffer (drive mode, unpaused)
      {
        const q = this.car.rotationQuat;
        const cpv = this.car.position;
        this.replay.record({
          tMs: Math.round(this.profile.playtimeS * 1000),
          x: cpv.x, y: cpv.y, z: cpv.z,
          qx: q.x, qy: q.y, qz: q.z, qw: q.w,
        });
      }
      void this.saves?.maybeAutosave(this.profile, this.profile.playtimeS);

      // ambient traffic advance + free-roam drift scoring
      this.traffic.update(this.car.position.x, this.car.position.z, frameDt, this.car.telemetry.speedKmh);
      // traffic collision: kinematic fleet absorbs the hit — repel the player,
      // crunch audio + body damage on hard contact (KNOWN ISSUE (e) sweep)
      for (const agent of this.traffic.active()) {
        const cp = this.car.position;
        const dx = cp.x - agent.x, dz = cp.z - agent.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 10.2) continue; // ~3.2 m contact radius
        const d = Math.max(0.4, Math.sqrt(d2));
        const closing = Math.abs(this.car.telemetry.speedKmh - agent.speedKmh) / 3.6;
        if (closing < 1) continue;
        const nx = dx / d, nz = dz / d;
        const impulse = Math.min(3.2, closing * 0.45);
        this.car.body.applyImpulse({ x: nx * impulse * this.car.spec.massKg, y: 0, z: nz * impulse * this.car.spec.massKg }, true);
        const intensity = Math.min(1.2, closing / 9);
        this.audio.playCrunch(intensity);
        const fv = this.profile.vehicles[this.profile.activeVehicle];
        fv.condition.body = Math.max(0.05, fv.condition.body - intensity * 0.02);
        this.syncBodyDamage();
        this.flashToast('Watch the traffic!');
        break; // one contact per frame is enough
      }
      const driftGrip = this.snowField.sample(this.car.position.x, this.car.position.z).depth > 0.01 ? 0.55
        : (1 - this.weather.wetness * 0.35);
      const bankedBefore = this.drift.total;
      this.drift.step(frameDt, {
        speedKmh: this.car.telemetry.speedKmh,
        slipAngleDeg: this.car.telemetry.slipAngle,
        surfaceGrip: driftGrip,
      });
      if (this.driftEvent) {
        this.driftTimerS -= frameDt;
        this.ui.updateRaceHud({
          phase: 'racing', countdown: 0,
          pos: 1, total: 1, lap: 1, laps: 1,
          timeMs: Math.max(0, this.driftTimerS) * 1000,
        });
        if (this.driftTimerS <= 0) this.finishDriftEvent();
      } else if (this.drift.total > bankedBefore && this.drift.total > this.lastDriftBank) {
        this.lastDriftBank = this.drift.total;
        const rec = this.profile.records['drift_freeroam'];
        if (!rec || this.lastDriftBank > rec.bestTimeMs) {
          this.profile.records['drift_freeroam'] = { bestTimeMs: Math.round(this.lastDriftBank), bestPos: 0 };
          this.flashToast(`Drift banked ${Math.round(this.lastDriftBank - bankedBefore)} — new record ${grade(this.lastDriftBank)} (${Math.round(this.lastDriftBank)})`);
        }
      }
    }

    // world streaming (always)
    const cp2 = this.car.position;
    this.terrain.update(cp2.x, cp2.z, paused ? 1 : this.quality.terrainBudget);

    // day/night + weather visuals
    if (!paused) this.worldTimeH = (this.worldTimeH + frameDt * (24 / 1800)) % 24;
    setSunAngle(this.rc, this.worldTimeH, this.rc.scene);
    const biome = this.worldModel.biomeClassAt(cp2.x, cp2.z);
    const carAlt = this.worldModel.terrainHeight(cp2.x, cp2.z);
    const wSample = this.weather.step(paused ? 0 : frameDt, biome, carAlt, this.worldTimeH);
    if (!paused && wSample.snowfallRateMPerHour > 0 && carAlt > 350) {
      // live accumulation in the mountains during blizzards
      this.snowAccum += wSample.snowfallRateMPerHour * (frameDt / 3600);
      if (this.snowAccum > 0.008) { this.snowField.addSnowfall(this.snowAccum, 0x51ce3d1n); this.snowAccum = 0; }
    }
    const hh = Math.floor(this.worldTimeH), mm = Math.floor((this.worldTimeH % 1) * 60);
    el('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${wSample.temperatureC.toFixed(0)}°C · ${wSample.precipRate > 0.3 ? (wSample.temperatureC <= 1 ? 'SNOW' : 'RAIN') : 'CLEAR'}`;

    const dayF = Math.max(0, Math.min(1, Math.sin((this.worldTimeH - 6) / 24 * Math.PI * 2) * 1.25));
    this.props.setNight(1 - dayF);
    this.props.updateTreeLOD(cp2.x, cp2.z);
    this.props.updateGrass(cp2.x, cp2.z);
    const sunDir = (this.rc.skyUniforms.sunPosition.value as THREE.Vector3).clone();
    this.water.update(frameDt, cp2.x, cp2.z, sunDir, (this.rc.scene.fog as THREE.Fog).color);
    const fwd = this.car.forwardVec();
    this.weatherFx.update(frameDt, this.rc.camera, wSample,
      { pos: new THREE.Vector3(cp2.x, cp2.y, cp2.z), fwd: new THREE.Vector3(fwd.x, fwd.y, fwd.z) }, 1 - dayF);

    // volumetric clouds follow the camera; overcast modulates direct sun
    if (!paused && this.clouds) {
      const nightF = 1 - dayF;
      const dusk = new THREE.Color(0xffc489), noon = new THREE.Color(0xfff2dc);
      const sunCol = dusk.clone().lerp(noon, Math.min(1, dayF * 1.4));
      this.clouds.update(frameDt, { x: cp2.x, y: cp2.y, z: cp2.z }, sunDir, sunCol,
        (this.rc.scene.fog as THREE.Fog).color,
        {
          coverage: Math.max(wSample.cloudiness, wSample.precipRate > 0.3 ? 0.75 : 0),
          stormMul: 1 + Math.min(1.8, wSample.precipRate * 0.14),
          windMs: wSample.windSpeed, windDirRad: wSample.windDirRad,
        }, nightF);
      const cloudF = CloudLayer.cloudShadowFactor(wSample.cloudiness);
      if (this.csmShadows) {
        // dayF-driven base mirrors setSunAngle's formula; cascade lights own
        // direction+intensity from here on
        this.csmShadows.setSunState(sunDir, (0.15 + 3.1 * dayF) * cloudF, sunCol.getHex());
        this.csmShadows.update();
      } else {
        this.rc.sun.intensity *= cloudF;
      }
    }

    // ambient traffic + parked cars + walking crowd (visual sync, runs always)
    {
      const agents = this.traffic.active();
      this.trafficCount = agents.length;
      this.trafficView.update(agents, (x, z) => this.worldModel.terrainHeight(x, z), this.parked);
      const playerPos = this.mode === 'foot' && this.foot ? this.foot.position : this.car.position;
      if (!paused) this.crowd.update(frameDt, playerPos.x, playerPos.z);
      this.trafficView.syncPedestrians(this.crowd.walkers, (x, z) => this.worldModel.terrainHeight(x, z));
      this.impactFx.update(paused ? 0 : frameDt);
      this.smokeFx.update(paused ? 0 : frameDt, this.weather.params.windSpeed * Math.cos(this.weather.params.windDirRad) * 0.2 + 0.5, this.weather.params.windSpeed * Math.sin(this.weather.params.windDirRad) * 0.2 + 0.3);
    }

    // render
    if (this.replayActive && this.replayPlayer) {
      // playback: pose from the recorder, slow cinematic orbit camera,
      // speed ramp with up/down (0.25x .. 2x) — slow-mo for the good bits,
      // A/D or arrows scrub through the recording
      this.replayRate = Math.max(0.25, Math.min(2, this.replayRate + this.input.photoHeight * frameDt * 0.9));
      const scrub = this.input.steer;
      const res = scrub !== 0
        ? this.replayPlayer.seek(this.replayPlayer.seekMs() + scrub * frameDt * this.replayPlayer.durationMs * 0.06)
        : this.replayPlayer.update(frameDt * 1000 * this.replayRate);
      const { pose, progress, done } = res;
      const airborneReplay = this.mode === 'fly' && this.aircraftView;
      if (airborneReplay && this.aircraftView) {
        this.aircraftView.update(pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw, this.aircraftPropAngle, 1);
      } else {
        this.view.applyPose(pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw);
      }
      if (this.replayHud) {
        this.replayHud.textContent = `REPLAY ${this.replayRate.toFixed(2)}x · ↑↓ speed · A/D scrub · ${Math.round(progress * 100)}% · T exit`;
      }
      this.replayOrbitAngle += frameDt * 0.22;
      const rp = pose;
      const dist = airborneReplay ? 17 : 11;
      const height = airborneReplay ? 5.5 : 4.2;
      this.rc.camera.position.set(
        rp.x + Math.cos(this.replayOrbitAngle) * dist,
        rp.y + height,
        rp.z - Math.sin(this.replayOrbitAngle) * dist,
      );
      this.rc.camera.lookAt(rp.x, rp.y + (airborneReplay ? 0.3 : 0.8), rp.z);
      if (done) this.toggleReplay();
    } else if (this.photoMode) {
      // frozen world, orbiting cinematic camera around the car
      const orb = this.photoOrbit;
      orb.angle += this.input.photoOrbit * frameDt * 1.3;
      orb.height = Math.max(0.6, Math.min(30, orb.height + this.input.photoHeight * frameDt * 6));
      orb.dist = Math.max(3.5, Math.min(40, orb.dist + this.input.photoZoom * frameDt * 9));
      const cp3 = this.car.position;
      this.rc.camera.position.set(
        cp3.x + Math.cos(orb.angle) * orb.dist,
        cp3.y + orb.height,
        cp3.z - Math.sin(orb.angle) * orb.dist,
      );
      this.rc.camera.lookAt(cp3.x, cp3.y + 0.8, cp3.z);
    } else if (this.mode === 'fly' && this.aircraft && this.aircraftView) {
      const p = this.aircraft.position;
      const q = this.aircraft.body.rotation();
      this.aircraftView.update(p.x, p.y, p.z, q.x, q.y, q.z, q.w, this.aircraftPropAngle, this.aircraftGearDown ? 1 : 0);
      // chase camera behind aircraft
      const fwd = this.aircraft.forwardVec();
      const dist = 14 + this.aircraft.telemetry.airspeedKmh * 0.02;
      const camTarget = new THREE.Vector3(p.x - fwd.x * dist, p.y + 4.5, p.z - fwd.z * dist);
      const t = 1 - Math.exp(-frameDt * 4);
      this.rc.camera.position.lerp(camTarget, t);
      this.rc.camera.lookAt(p.x + fwd.x * 10, p.y, p.z + fwd.z * 10);
    } else if (this.mode === 'foot' && this.foot) {
      const fp = this.foot.position;
      const ch = this.foot.heading;
      // third-person follow behind the character
      const camTarget = new THREE.Vector3(fp.x - Math.cos(ch) * 5.2, fp.y + 2.9, fp.z + Math.sin(ch) * 5.2);
      const t = 1 - Math.exp(-frameDt * 5);
      this.rc.camera.position.lerp(camTarget, t);
      this.rc.camera.lookAt(fp.x, fp.y + 1.35, fp.z);
    } else {
      this.view.update(this.car);
      this.camRig.update(frameDt, this.rc.camera, this.car);
    }
    // HiZ occlusion: depth pre-pass + conservative chunk culling, then render
    if (this.hiz) {
      this.hizChunkRegen--;
      if (this.hizChunkRegen <= 0) {
        this.hizChunkRegen = 90;
        for (const m of this.terrain.occluderMeshes()) this.hiz.register(m);
        this.hiz.sync();
      }
      this.hiz.update();
    }
    // far-city impostor swap + billboard update
    this.props.updateCityImpostors(this.rc.camera.position.x, this.rc.camera.position.z);
    if (this.postfx) {
      // DoF focus tracks whatever the player controls
      const fp = this.activePlayerPos();
      const cam = this.rc.camera;
      const d = Math.hypot(fp.x - cam.position.x, fp.y - cam.position.y, fp.z - cam.position.z);
      this.postfx.setFocusDistance((d - cam.near) / Math.max(1, cam.far - cam.near));
      this.postfx.render(frameDt);
    } else {
      this.rc.renderer.render(this.rc.scene, this.rc.camera);
    }

    // photo capture must happen in the same frame as the render (no
    // preserveDrawingBuffer) — canvas would read back blank otherwise
    if (this.photoCaptureRequested) {
      this.photoCaptureRequested = false;
      this.capturePhoto();
    }

    // benchmark overlay
    if (this.bench.visible) {
      const probe: PerfProbe = {
        physicsMs: this.physicsMs,
        bodies: (this.world.world.bodies as unknown as { len(): number }).len(),
        chunks: this.terrain.chunkCount(),
        traffic: this.trafficCount,
        occluded: this.hiz?.stats.occluded,
      };
      this.bench.frame(frameDt, this.rc.renderer, probe,
        this.mode === 'fly' && this.aircraft ? this.aircraft.cfg.name : `${this.car.spec.name} @ ${Math.round(this.car.telemetry.speedKmh)} km/h`);
    }

    // wingman cinematic flyby: a jet passes at ~900 km/h every minute or so
    if (!paused) this.tickWingman(frameDt);

    // toast fade
    const toast = document.getElementById('toast');
    if (toast && performance.now() > this.toastUntil) toast.style.opacity = '0';

    this.updateHud(frameDt, cp2);
  };

  private tickWingman(dt: number): void {    const listenerPos = this.mode === 'fly' && this.aircraft
      ? this.aircraft.position
      : this.car.position;
    const listener = new THREE.Vector3(listenerPos.x, listenerPos.y, listenerPos.z);

    if (!this.wingman) {
      this.wingman = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), active: false, nextIn: 20 };
      return;
    }
    const wm = this.wingman;
    if (!wm.active) {
      wm.nextIn -= dt;
      if (wm.nextIn <= 0) {
        // launch a pass: start 2.5 km behind, offset to one side, 160m AGL
        const fwd = this.car.forwardVec();
        const sideZ = (Math.random() > 0.5 ? 1 : -1);
        const back = new THREE.Vector3(-fwd.x, 0, -fwd.z).normalize();
        const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize().multiplyScalar(140 * sideZ);
        const speed = 250; // ~900 km/h
        wm.pos.set(
          listener.x + back.x * 2600 + right.x,
          0,
          listener.z + back.z * 2600 + right.z,
        );
        wm.pos.y = Math.max(this.worldModel.terrainHeight(wm.pos.x, wm.pos.z) + 160, 200);
        wm.vel.set(fwd.x * speed, 0, fwd.z * speed);
        wm.active = true;
        if (!this.wingmanView) {
          this.wingmanView = createAircraftView(ZENITH_FX, 0x9aa2ad, this.wingmanWeathering);
          this.rc.scene.add(this.wingmanView.root);
          this.csmShadows?.register(this.wingmanView.root);
        }
        this.wingmanView.root.visible = true;
      }
      return;
    }
    // active pass
    wm.pos.addScaledVector(wm.vel, dt);
    const ground = this.worldModel.terrainHeight(wm.pos.x, wm.pos.z);
    wm.pos.y = Math.max(ground + 150, wm.pos.y);
    const ahead = new THREE.Vector3(wm.pos.x - listener.x, 0, wm.pos.z - listener.z);
    const behind = ahead.dot(new THREE.Vector3(wm.vel.x, 0, wm.vel.z).normalize()) < 0;
    if (wm.pos.distanceTo(listener) > 3600 || (!behind && ahead.length() > 2600)) {
      wm.active = false;
      wm.nextIn = 45 + Math.random() * 40;
      if (this.wingmanView) this.wingmanView.root.visible = false;
      return;
    }
    if (this.wingmanView) {
      const heading = Math.atan2(-wm.vel.z, wm.vel.x);
      this.wingmanView.updateKinematic(wm.pos.x, wm.pos.y, wm.pos.z, heading);
    }
    // spatial audio: relative position/velocity to listener
    const relPos = new THREE.Vector3(wm.pos.x - listener.x, wm.pos.y - listener.y, wm.pos.z - listener.z);
    this.audio.updateFlyby(
      { x: relPos.x, y: relPos.y, z: relPos.z },
      { x: wm.vel.x, y: 0, z: wm.vel.z },
      0.85,
    );
  }

  /** Position of whatever the player currently controls (car / plane / feet). */
  private activePlayerPos(): { x: number; y: number; z: number } {
    if (this.mode === 'foot' && this.foot) return this.foot.position;
    if (this.mode === 'fly' && this.aircraft) return this.aircraft.position;
    return this.car.position;
  }

  /** Keep the pooled civilian-plane views in sync with the sim state. */
  private syncAirTrafficViews(): void {
    const planes = this.airTraffic.active();
    for (let i = 0; i < planes.length; i++) {
      let view = this.airTrafficViews[i];
      if (!view) {
        view = createAmbientPlane(planes[i].kind);
        this.airTrafficViews.push(view);
        this.rc.scene.add(view.root);
        this.csmShadows?.register(view.root);
      }
      view.update(planes[i]);
    }
    for (let i = planes.length; i < this.airTrafficViews.length; i++) {
      this.airTrafficViews[i].root.visible = false;
    }
    for (let i = 0; i < planes.length; i++) this.airTrafficViews[i].root.visible = true;
  }

  // ------------------------------------------------------------ properties

  /** Map-screen fast travel to an owned facility. */
  private fastTravelProperty(id: string): void {
    const def = PROPERTIES.find((pr) => pr.id === id);
    if (!def || !this.profile.properties.includes(id)) return;
    const h = this.worldModel.terrainHeight(def.pos.x, def.pos.z);
    if (this.mode === 'fly') this.exitFlyMode();
    this.spawnFromProfile({ x: def.pos.x, y: h + 1.2, z: def.pos.z, heading: 0 });
    this.resume();
    this.flashToast(`Arrived at ${def.name}. Rent collects while you're here.`);
  }

  /** Re-load the profile from the save store (import / restore / wipe). */
  private async reloadFromSaves(): Promise<void> {
    const loaded = await this.saves?.load();
    this.profile = loaded?.profile ?? freshProfile();
    this.worldTimeH = this.profile.worldTimeH;
    if (this.mode === 'fly') this.exitFlyMode();
    this.spawnFromProfile();
    this.resume();
  }

  // ---------------------------------------------------- formation flight

  private startFormationEvent(event: EventDef): void {
    const road = this.worldModel.roads.get(event.routeId);
    if (!road) return;
    this.formationEvent = event;
    // leader path: Meridian Intl threshold → along the route spine at a
    // fixed AGL band, sampled across ~70% of the route
    const af = AIRFIELDS[0];
    const dirX = Math.sin(af.heading), dirZ = Math.cos(af.heading);
    const elevAf = this.worldModel.terrainHeight(af.center.x, af.center.y);
    const path: Array<{ x: number; y: number; z: number }> = [{
      x: af.center.x + dirX * (af.lengthM / 2 + 350),
      y: elevAf + 40,
      z: af.center.y + dirZ * (af.lengthM / 2 + 350),
    }];
    const n = 14;
    for (let i = 1; i <= n; i++) {
      const s = (road.spline.length * i) / n * 0.7;
      const p = road.spline.pointAt(s);
      const spacing = road.spline.length / Math.max(1, road.spline.sampleCount - 1);
      const elev = road.elev[Math.min(road.elev.length - 1, Math.round(s / spacing))];
      path.push({ x: p.x, y: Math.max(elev + 110, elevAf + 60 + i * 8), z: p.y });
    }
    this.formationLeader = new FormationLeader(path, 92);
    this.formation.begin(event.durationS ?? 100);
    // the leader flies the flagship jet; it shares the wingman's weathering
    if (!this.formationView) {
      this.formationView = createAircraftView(ZENITH_FX, 0x9aa2ad, this.wingmanWeathering);
      this.rc.scene.add(this.formationView.root);
      this.csmShadows?.register(this.formationView.root);
    }
    this.formationView.root.visible = true;
    this.enterFlyMode('vanguard_t2');
    this.showFormationHud();
    this.flashToast(`${event.name}: stay ${FORMATION_NEAR_M}–${FORMATION_FAR_M} m off the leader. Streak builds score.`);
  }

  private showFormationHud(): void {
    if (!this.formationHud) {
      this.formationHud = document.createElement('div');
      this.formationHud.style.cssText = 'position:fixed;top:130px;left:50%;transform:translateX(-50%);z-index:14;color:#e8e6e0;background:rgba(12,15,20,0.8);border:1px solid rgba(255,255,255,0.1);padding:6px 16px;border-radius:6px;font-size:12px;letter-spacing:0.1em';
      document.body.appendChild(this.formationHud);
    }
    this.formationHud.style.display = 'block';
  }

  private tickFormation(frameDt: number): void {
    if (!this.formationLeader || !this.formationEvent) return;
    const leader = this.formationLeader;
    leader.update(frameDt);
    if (this.formationView && leader.pose) {
      const p = leader.pose;
      // yaw=atan2(dx,dz) matches the sim's convention; convert to view quat
      const e = new THREE.Euler(-p.pitch, p.yaw, p.bank, 'YXZ');
      const q = new THREE.Quaternion().setFromEuler(e);
      this.formationView.update(p.x, p.y, p.z, q.x, q.y, q.z, q.w, 0, 1);
    }
    const ap = this.aircraft ? this.aircraft.position : null;
    if (ap) {
      const tick = this.formation.update(frameDt, ap.x, ap.y, ap.z, leader.pose);
      if (this.formationHud) {
        const mm = Math.floor(tick.timeLeftS / 60);
        const ss = Math.floor(tick.timeLeftS % 60);
        this.formationHud.textContent =
          `FORMATION ${Math.round(tick.distM)}m ${tick.inBand ? '· IN BAND' : '· out'} · streak ×${tick.streak.toFixed(2)} · ${Math.round(tick.score)} pts · ${mm}:${String(ss).padStart(2, '0')}`;
        this.formationHud.style.borderColor = tick.inBand ? 'rgba(127,208,112,0.6)' : 'rgba(208,96,80,0.5)';
      }
      if (tick.done || leader.done) this.finishFormationEvent();
    }
  }

  private finishFormationEvent(): void {
    const event = this.formationEvent;
    if (!event) return;
    this.formationEvent = null;
    if (this.formationHud) this.formationHud.style.display = 'none';
    if (this.formationView) this.formationView.root.visible = false;
    this.formationLeader = null;
    const res = evaluateFormationEvent(this.formation, event.targetScore ?? 3000);
    if (res.passed) {
      const credits = Math.round(res.score * 0.55 * (event.rewardTier >= 4 ? 1.25 : 1));
      const xp = Math.round(res.score / 8);
      this.profile.credits += credits;
      addXp(this.profile, 'air', xp);
      addReputation(this.profile, 'pilot', Math.round(xp * 0.6));
      applyWear(this.profile.vehicles[this.profile.activeVehicle], 4, 1.2);
      void this.persist();
      const prev = this.profile.records[event.id];
      const score = Math.round(res.score);
      const newRecord = !prev || score > prev.bestTimeMs;
      if (newRecord) this.profile.records[event.id] = { bestTimeMs: score, bestPos: 1 };
      this.ui.renderResults({
        eventName: event.name,
        position: 1, total: 2, timeMs: Math.round((event.durationS ?? 100) * 1000),
        credits, xp, rep: Math.round(xp * 0.6),
        newRecord,
        scoreLine: `${score} pts · target ${event.targetScore} · grade ${res.grade} · PASSED`,
      });
    } else {
      this.ui.renderResults({
        eventName: event.name,
        position: 0, total: 2, timeMs: Math.round((event.durationS ?? 100) * 1000),
        credits: 0, xp: 0, rep: 0, newRecord: false,
        scoreLine: `${Math.round(res.score)} pts · target ${event.targetScore} · grade ${res.grade} · FAILED — hold the band to score`,
      });
    }
    this.screen = 'results';
  }

  private updateHud(frameDt: number, pos: { x: number; y: number; z: number }): void {
    this.fpsFrames++;
    this.fpsTime += frameDt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0; this.fpsTime = 0;
    }
    if (this.mode === 'foot' && this.foot) {
      const fp = this.foot.position;
      el('speed').textContent = '—';
      el('gear').textContent = '🚶';
      el('rpm-bar').style.width = '0%';
      el('rpm-text').textContent = 'on foot · WASD walk · SHIFT run · X board';
      el('boost').textContent = '—';
      el('surface').textContent = this.worldModel.regionAt(fp.x, fp.z)?.name ?? 'Vantara';
    } else if (this.mode === 'fly' && this.aircraft) {
      const f = this.aircraft.telemetry;
      el('speed').textContent = Math.round(f.airspeedKmh).toString();
      el('gear').textContent = this.aircraftGearDown ? 'GR' : 'UP';
      el('rpm-bar').style.width = `${Math.round(this.aircraftThrottle * 100)}%`;
      el('rpm-text').textContent = `ALT ${Math.round(f.altitudeM)}m · VS ${f.vspeedMs.toFixed(1).replace('-', '')}${f.vspeedMs < 0 ? '↓' : '↑'} · HDG ${Math.round(f.headingDeg)}°`;
      el('boost').textContent = f.stallFactor > 0.05 ? '⚠ STALL' : `THR ${Math.round(this.aircraftThrottle * 100)}% · G ${f.gLoad.toFixed(1)}`;
      el('fps').textContent = `${Math.round(this.fps)} fps · ${this.aircraft.cfg.name} · X to exit`;
    } else {
      const t = this.car.telemetry;
      el('speed').textContent = Math.round(t.speedKmh).toString();
      el('gear').textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);
      el('rpm-bar').style.width = `${Math.min(100, (t.rpm / this.car.spec.engine.redlineRpm) * 100)}%`;
      el('rpm-text').textContent = `${Math.round(t.rpm / 10) * 10} rpm`;
      el('boost').textContent = t.boost > 0.05 ? `+${t.boost.toFixed(2)} bar boost` : '—';
    }
    const region = this.worldModel.regionAt(pos.x, pos.z);
    const vehNow = this.profile.vehicles[this.profile.activeVehicle];
    const damaged = vehNow && (vehNow.condition.body < 0.6 || vehNow.condition.engine < 0.6);
    el('surface').textContent = (region ? region.name : 'Vantara') + (damaged && this.mode === 'drive' ? ' · ⚠ DAMAGE — top speed reduced' : '');
    el('fps').textContent = `${Math.round(this.fps)} fps · ₡${this.profile.credits.toLocaleString()} · ESC menu`;

    // drift HUD (drive mode only, shows while a chain is alive or banking)
    if (!this.driftHud) {
      this.driftHud = document.createElement('div');
      this.driftHud.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:64px;z-index:14;pointer-events:none;font-size:20px;font-weight:300;color:#e0a13a;text-shadow:0 1px 4px rgba(0,0,0,0.6);letter-spacing:0.06em';
      document.body.appendChild(this.driftHud);
    }
    if (this.mode === 'drive' && (this.drift.active || this.drift.pending > 0)) {
      this.driftHud.textContent = `DRIFT ${Math.round(this.drift.pending)}  ×${this.drift.multiplier.toFixed(1)}`;
      this.driftHud.style.display = 'block';
    } else if (this.mode === 'drive' && this.drift.total > 0 && this.drift.driftTimeS > 0 && performance.now() - this.toastUntil < 0) {
      this.driftHud.style.display = 'none';
    } else {
      this.driftHud.style.display = 'none';
    }
  }
}

const game = new Game();
(window as unknown as Record<string, unknown>).__game = game;
game.start(document.querySelector<HTMLCanvasElement>('#app')!);

// Offline PWA: register the service worker in production builds only.
// The game never calls the network at runtime; the SW makes first-load
// assets available after the connection is gone.
if (import.meta.env.PROD && 'serviceWorker' in navigator
    && !location.protocol.startsWith('file')) { // no SW on file:// — skipped
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline-first is best-effort; the game still runs without the SW */
    });
  });
}
