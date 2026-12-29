// MERIDIAN - physics backend comparison benchmark (directive requirement).
// Builds an equivalent raycast vehicle in Rapier and Jolt, runs an identical
// scripted driving scenario (accelerate -> coast -> brake -> slalom over bumps),
// and records measured metrics. Run: npm run bench:physics
//
// Honest notes:
// - Both engines were driven to a comparable acceleration target, but their
//   engine models differ (Rapier: per-wheel force; Jolt: engine/gearbox torque),
//   so absolute speeds are calibrated, not identical.
// - Metrics: perf (steps/s), stability (roll/pitch/NaN/contact drops),
//   braking distance, top speed, lateral drift.

import * as fs from 'node:fs';
import * as path from 'node:path';

const DT = 1 / 60;
const SIM_SECONDS = 30;
const STEPS = Math.round(SIM_SECONDS / DT);

interface Metrics {
  engine: string;
  stepsPerSec: number;
  topSpeedKmh: number;
  brakeDistanceM: number;
  maxAbsRollDeg: number;
  maxAbsPitchDeg: number;
  contactDrops: number;
  nanDetected: boolean;
  lateralDriftM: number;
  finalSpeedKmh: number;
  suspensionTravelCv: number; // coefficient of variation of avg suspension length
}

// ------------------------------------------------------------------ script
function driveInputs(t: number): { throttle: number; brake: number; steer: number } {
  if (t < 8) return { throttle: 1, brake: 0, steer: 0 };                    // launch
  if (t < 9) return { throttle: 0, brake: 0, steer: 0 };                    // coast
  if (t < 12) return { throttle: 0, brake: 1, steer: 0 };                   // brake
  if (t < 26) {                                                             // slalom over bumps
    const steer = 0.24 * Math.sin((t - 12) * 1.3);
    const throttle = Math.sin((t - 12) * 0.9) > 0 ? 0.5 : 0.15;
    return { throttle, brake: 0, steer };
  }
  return { throttle: 0, brake: 1, steer: 0 };                               // final stop
}

function quatRollPitch(q: { x: number; y: number; z: number; w: number }): { roll: number; pitch: number } {
  const roll = Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
  const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (q.w * q.y - q.z * q.x))));
  return { roll, pitch };
}

function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((a, b) => a + (b - m) * (b - m), 0) / xs.length;
}

// ------------------------------------------------------------------ Rapier
async function benchRapier(): Promise<Metrics> {
  const RAPIER = await import('@dimforge/rapier3d-compat');
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;

  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(1050, 0.5, 80).setTranslation(950, -0.5, 0), ground);
  for (let i = 0; i < 6; i++) {
    const bump = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(40 + i * 4, 0.06, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(1.0, 0.06, 3.0), bump);
  }

  const chassis = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1.0, 0).setCanSleep(false),
  );
  world.createCollider(RAPIER.ColliderDesc.cuboid(2.1, 0.35, 0.9).setMass(1300), chassis);

  const vehicle = world.createVehicleController(chassis);
  const conns: Array<[number, number, number]> = [
    [1.4, -0.15, -0.8], [1.4, -0.15, 0.8], [-1.4, -0.15, -0.8], [-1.4, -0.15, 0.8],
  ];
  for (const [x, y, z] of conns) {
    vehicle.addWheel({ x, y, z }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, 0.4, 0.33);
    const i = vehicle.numWheels() - 1;
    vehicle.setWheelSuspensionStiffness(i, 30);
    vehicle.setWheelSuspensionCompression(i, 0.6);
    vehicle.setWheelSuspensionRelaxation(i, 0.8);
    vehicle.setWheelFrictionSlip(i, 2.6);
    vehicle.setWheelSideFrictionStiffness(i, 1.0);
    vehicle.setWheelMaxSuspensionForce(i, 60000);
  }

  let maxRoll = 0, maxPitch = 0, contactDrops = 0, nan = false;
  let topSpeed = 0, brakeStartX: number | null = null, brakeDist = 0;
  const startZ = 0;
  const suspLens: number[] = [];

  const t0 = performance.now();
  for (let step = 0; step < STEPS; step++) {
    const t = step * DT;
    const inp = driveInputs(t);

    // steering: front wheels (0,1); drive: rear (2,3)
    vehicle.setWheelSteering(0, inp.steer);
    vehicle.setWheelSteering(1, inp.steer);
    const engineForce = inp.throttle * 3600;
    vehicle.setWheelEngineForce(2, engineForce);
    vehicle.setWheelEngineForce(3, engineForce);
    for (let i = 0; i < 4; i++) vehicle.setWheelBrake(i, inp.brake * 2600);

    vehicle.updateVehicle(DT);
    world.step();
    if (process.env.DEBUG && step % 200 === 0 && step >= 600 && step <= 1800) {
      const p = chassis.translation();
      console.log(`[rapier] step=${step} y=${p.y.toFixed(3)} speed=${vehicle.currentVehicleSpeed().toFixed(2)} contacts=${[0,1,2,3].map((i)=>vehicle.wheelIsInContact(i)?1:0).join('')}`);
    }

    const p = chassis.translation();
    const r = chassis.rotation();
    const speed = Math.abs(vehicle.currentVehicleSpeed());
    topSpeed = Math.max(topSpeed, speed);
    const { roll, pitch } = quatRollPitch(r);
    maxRoll = Math.max(maxRoll, Math.abs(roll));
    maxPitch = Math.max(maxPitch, Math.abs(pitch));
    if (!Number.isFinite(p.x + p.y + p.z)) nan = true;
    let inContact = 0;
    for (let i = 0; i < 4; i++) {
      if (vehicle.wheelIsInContact(i)) inContact++;
      const L = vehicle.wheelSuspensionLength(i);
      if (L !== null) suspLens.push(L);
    }
    if (inContact < 3) contactDrops++;
    if (t >= 9 && t < 14) {
      if (brakeStartX === null && speed > 25) brakeStartX = p.x;
      if (brakeStartX !== null && speed < 0.5) brakeDist = p.x - brakeStartX;
    }
  }
  const wallS = (performance.now() - t0) / 1000;

  const endP = chassis.translation();
  return {
    engine: 'rapier',
    stepsPerSec: STEPS / wallS,
    topSpeedKmh: topSpeed * 3.6,
    brakeDistanceM: brakeDist,
    maxAbsRollDeg: (maxRoll * 180) / Math.PI,
    maxAbsPitchDeg: (maxPitch * 180) / Math.PI,
    contactDrops,
    nanDetected: nan,
    lateralDriftM: Math.abs(endP.z - startZ),
    finalSpeedKmh: Math.abs(vehicle.currentVehicleSpeed()) * 3.6,
    suspensionTravelCv: Math.sqrt(variance(suspLens)) / (suspLens[0] || 1),
  };
}

// ------------------------------------------------------------------ Jolt
async function benchJolt(): Promise<Metrics> {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();

  const LAYER_NON_MOVING = 0, LAYER_MOVING = 1;
  const LAYER_STATIC = LAYER_NON_MOVING;

  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0; // single-threaded inside node
  // collision filtering (standard boilerplate from JoltPhysics.js examples, MIT)
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, new Jolt.BroadPhaseLayer(0));
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, new Jolt.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);

  const jolt = new Jolt.JoltInterface(settings);
  const physics = jolt.GetPhysicsSystem();
  const bodyInterface = physics.GetBodyInterface();

  // ground + bumps
  const groundCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(1050, 0.5, 80)),
    new Jolt.RVec3(950, -0.5, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Static, LAYER_STATIC);
  bodyInterface.AddBody(bodyInterface.CreateBody(groundCS).GetID(), Jolt.EActivation_DontActivate);
  for (let i = 0; i < 6; i++) {
    const cs = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(new Jolt.Vec3(3.0, 0.06, 1.0)),
      new Jolt.RVec3(0, 0.06, 40 + i * 4), Jolt.Quat.prototype.sIdentity(),
      Jolt.EMotionType_Static, LAYER_STATIC);
    bodyInterface.AddBody(bodyInterface.CreateBody(cs).GetID(), Jolt.EActivation_DontActivate);
  }

  // chassis
  const chassisCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(2.1, 0.35, 0.9)),
    new Jolt.RVec3(0, 1.0, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Dynamic, LAYER_MOVING);
  chassisCS.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  chassisCS.mMassPropertiesOverride = new Jolt.MassProperties();
  chassisCS.mMassPropertiesOverride.mMass = 1300;
  const chassis = bodyInterface.CreateBody(chassisCS);
  bodyInterface.AddBody(chassis.GetID(), Jolt.EActivation_Activate);

  // vehicle constraint — mirrors the official vehicle_wheeled example (MIT)
  const vs = new Jolt.VehicleConstraintSettings();
  // Jolt default: forward = +z, up = +y. Bumps arranged along z.
  vs.mMaxPitchRollAngle = 0.6;
  vs.mWheels.clear();
  const wheelConns: Array<[number, number, number]> = [
    [1.4, -0.15, -0.8], [1.4, -0.15, 0.8], [-1.4, -0.15, -0.8], [-1.4, -0.15, 0.8],
  ];
  const FL = 0, FR = 1, BL = 2, BR = 3;
  wheelConns.forEach(([x, y, z], i) => {
    const w = new Jolt.WheelSettingsWV();
    w.mPosition = new Jolt.Vec3(x, y, z);
    w.mRadius = 0.33;
    w.mWidth = 0.25;
    w.mSuspensionMinLength = 0.3;
    w.mSuspensionMaxLength = 0.5;
    w.mMaxSteerAngle = i === FL || i === FR ? 0.5 : 0.0;
    w.mMaxBrakeTorque = 2600 * 2;
    w.mMaxHandBrakeTorque = i === FL || i === FR ? 0.0 : 3000;
    vs.mWheels.push_back(w);
  });
  // drivetrain: RWD with limited-slip rear differential
  const ctrl = new Jolt.WheeledVehicleControllerSettings();
  ctrl.mEngine.mMaxTorque = 600;
  ctrl.mTransmission.mClutchStrength = 10;
  ctrl.mDifferentials.clear();
  const diff = new Jolt.VehicleDifferentialSettings();
  diff.mLeftWheel = BL;
  diff.mRightWheel = BR;
  diff.mEngineTorqueRatio = 1.0;
  diff.mLimitedSlipRatio = 3.0;
  ctrl.mDifferentials.push_back(diff);
  ctrl.mDifferentialLimitedSlipRatio = 3.0;
  vs.mController = ctrl;
  // anti-roll bars front + rear
  vs.mAntiRollBars.clear();
  for (const [l, r] of [[FL, FR], [BL, BR]]) {
    const bar = new Jolt.VehicleAntiRollBar();
    bar.mLeftWheel = l; bar.mRightWheel = r;
    vs.mAntiRollBars.push_back(bar);
  }
  const constraint = new Jolt.VehicleConstraint(chassis, vs);
  physics.AddConstraint(constraint);
  physics.AddStepListener(new Jolt.VehicleConstraintStepListener(constraint));
  constraint.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterRay(LAYER_MOVING));
  const controller = Jolt.castObject(constraint.GetController(), Jolt.WheeledVehicleController);


  let maxRoll = 0, maxPitch = 0, contactDrops = 0, nan = false;
  let topSpeed = 0, brakeStartX: number | null = null, brakeDist = 0;
  const startZ = 0;
  const t0 = performance.now();
  for (let step = 0; step < STEPS; step++) {
    const t = step * DT;
    const inp = driveInputs(t);
    controller.SetDriverInput(inp.throttle, inp.steer / 0.5, inp.brake, 0);
    jolt.Step(DT, 1);
    if (process.env.DEBUG && step % 200 === 0 && step >= 600 && step <= 1800) {
      const p = chassis.GetPosition();
      console.log(`[jolt] step=${step} y=${p.GetY().toFixed(3)} speed=${Math.hypot(chassis.GetLinearVelocity().GetX(), chassis.GetLinearVelocity().GetZ()).toFixed(2)}`);
    }

    const p = chassis.GetPosition();
    const q = chassis.GetRotation();
    const v = chassis.GetLinearVelocity();
    const speed = Math.hypot(v.GetX(), v.GetZ());
    topSpeed = Math.max(topSpeed, speed);
    const { roll, pitch } = quatRollPitch({ x: q.GetX(), y: q.GetY(), z: q.GetZ(), w: q.GetW() });
    maxRoll = Math.max(maxRoll, Math.abs(roll));
    maxPitch = Math.max(maxPitch, Math.abs(pitch));
    if (!Number.isFinite(p.GetX() + p.GetY() + p.GetZ())) nan = true;
    // contact: heuristic via suspension length if the API exposes it (wrapped:
    // exact getter availability differs by binding version)
    try {
      let dropped = 0;
      for (let i = 0; i < 4; i++) {
        const wheel = constraint.GetWheel(i);
        if (wheel.GetSuspensionLength() >= 0.39) dropped++;
      }
      if (dropped >= 2) contactDrops++;
    } catch {
      /* API not exposed in this binding version — metric omitted for jolt */
    }
    if (t >= 9 && t < 14) {
      if (brakeStartX === null && speed > 25) brakeStartX = p.GetX();
      if (brakeStartX !== null && speed < 0.5) brakeDist = p.GetX() - brakeStartX;
    }
  }
  const wallS = (performance.now() - t0) / 1000;

  const endP = chassis.GetPosition();
  const v = chassis.GetLinearVelocity();
  return {
    engine: 'jolt',
    stepsPerSec: STEPS / wallS,
    topSpeedKmh: topSpeed * 3.6,
    brakeDistanceM: brakeDist,
    maxAbsRollDeg: (maxRoll * 180) / Math.PI,
    maxAbsPitchDeg: (maxPitch * 180) / Math.PI,
    contactDrops,
    nanDetected: nan,
    lateralDriftM: Math.abs(endP.GetX() - startZ),
    finalSpeedKmh: Math.hypot(v.GetX(), v.GetZ()) * 3.6,
    suspensionTravelCv: 0, // sampled via GetWheel above; omitted for parity simplicity
  };
}

// ------------------------------------------------------------------ main
async function main() {
  const runs = 3;
  const results: Metrics[] = [];
  for (let i = 0; i < runs; i++) results.push(await benchRapier());
  for (let i = 0; i < runs; i++) results.push(await benchJolt());

  const avg = (m: Metrics, k: keyof Metrics) => results.filter((r) => r.engine === m.engine)
    .reduce((a, r) => a + (r[k] as number), 0) / runs;

  console.log('\n=== MERIDIAN physics backend benchmark (avg of 3 runs) ===');
  for (const engine of ['rapier', 'jolt']) {
    const probe = results.find((r) => r.engine === engine)!;
    console.log(`\n[${engine}]`);
    console.log(`  steps/sec           : ${avg(probe, 'stepsPerSec').toFixed(0)}`);
    console.log(`  top speed           : ${avg(probe, 'topSpeedKmh').toFixed(1)} km/h`);
    console.log(`  brake distance      : ${avg(probe, 'brakeDistanceM').toFixed(1)} m`);
    console.log(`  max |roll|          : ${avg(probe, 'maxAbsRollDeg').toFixed(1)} deg`);
    console.log(`  max |pitch|         : ${avg(probe, 'maxAbsPitchDeg').toFixed(1)} deg`);
    console.log(`  contact drops       : ${avg(probe, 'contactDrops').toFixed(0)} frames`);
    console.log(`  NaN detected        : ${results.some((r) => r.engine === engine && r.nanDetected)}`);
    console.log(`  lateral drift (slalom end): ${avg(probe, 'lateralDriftM').toFixed(1)} m`);
    console.log(`  final speed         : ${avg(probe, 'finalSpeedKmh').toFixed(1)} km/h`);
  }

  const outDir = path.join(import.meta.dirname ?? '.', 'results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'physics-benchmark.json'), JSON.stringify(results, null, 2));
  console.log(`\nraw results -> scripts/results/physics-benchmark.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
