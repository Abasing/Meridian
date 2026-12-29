// Minimal Jolt probe: does a plain dynamic box fall? (isolate vehicle vs world)
async function main() {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(0, 1);
  objectFilter.EnableCollision(1, 1);
  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(0, new Jolt.BroadPhaseLayer(0));
  bpInterface.MapObjectToBroadPhaseLayer(1, new Jolt.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
  const jolt = new Jolt.JoltInterface(settings);
  const physics = jolt.GetPhysicsSystem();
  const bi = physics.GetBodyInterface();

  const groundCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(200, 0.5, 80)),
    new Jolt.RVec3(0, -0.5, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Static, 0);
  const ground = bi.CreateBody(groundCS);
  bi.AddBody(ground.GetID(), Jolt.EActivation_DontActivate);

  const boxCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(1, 1, 1)),
    new Jolt.RVec3(0, 5, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Dynamic, 1);
  boxCS.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  boxCS.mMassPropertiesOverride = new Jolt.MassProperties();
  boxCS.mMassPropertiesOverride.mMass = 100;
  const box = bi.CreateBody(boxCS);
  bi.AddBody(box.GetID(), Jolt.EActivation_Activate);

  for (let i = 0; i < 180; i++) {
    jolt.Step(1 / 60, 1);
    if (i % 30 === 0) console.log(`step=${i} y=${box.GetPosition().GetY().toFixed(3)} active=${bi.IsActive(box.GetID())}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
// variant B: chassis + vehicle constraint, no inputs — does it settle on suspension?
async function probeVehicle() {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(0, 1); objectFilter.EnableCollision(1, 1);
  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(0, new Jolt.BroadPhaseLayer(0));
  bpInterface.MapObjectToBroadPhaseLayer(1, new Jolt.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
  const jolt = new Jolt.JoltInterface(settings);
  const physics = jolt.GetPhysicsSystem();
  const bi = physics.GetBodyInterface();

  const groundCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(200, 0.5, 80)),
    new Jolt.RVec3(0, -0.5, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Static, 0);
  bi.AddBody(bi.CreateBody(groundCS).GetID(), Jolt.EActivation_DontActivate);

  const chassisCS = new Jolt.BodyCreationSettings(
    new Jolt.BoxShape(new Jolt.Vec3(2.1, 0.35, 0.9)),
    new Jolt.RVec3(0, 1.0, 0), Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Dynamic, 1);
  chassisCS.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  chassisCS.mMassPropertiesOverride = new Jolt.MassProperties();
  chassisCS.mMassPropertiesOverride.mMass = 1300;
  const chassis = bi.CreateBody(chassisCS);
  bi.AddBody(chassis.GetID(), Jolt.EActivation_Activate);

  const vs = new Jolt.VehicleConstraintSettings();
  vs.mMaxPitchRollAngle = 0.6;
  vs.mWheels.clear();
  for (const [x, y, z] of [[1.4, -0.15, -0.8], [1.4, -0.15, 0.8], [-1.4, -0.15, -0.8], [-1.4, -0.15, 0.8]]) {
    const w = new Jolt.WheelSettingsWV();
    w.mPosition = new Jolt.Vec3(x, y, z);
    w.mRadius = 0.33; w.mWidth = 0.25;
    w.mSuspensionMinLength = 0.3; w.mSuspensionMaxLength = 0.5;
    vs.mWheels.push_back(w);
  }
  const ctrl = new Jolt.WheeledVehicleControllerSettings();
  ctrl.mEngine.mMaxTorque = 600;
  ctrl.mTransmission.mClutchStrength = 10;
  ctrl.mDifferentials.clear();
  const diff = new Jolt.VehicleDifferentialSettings();
  diff.mLeftWheel = 2; diff.mRightWheel = 3;
  diff.mEngineTorqueRatio = 1.0; diff.mLimitedSlipRatio = 3.0;
  ctrl.mDifferentials.push_back(diff);
  vs.mController = ctrl;
  const constraint = new Jolt.VehicleConstraint(chassis, vs);
  physics.AddConstraint(constraint);
  physics.AddStepListener(new Jolt.VehicleConstraintStepListener(constraint));
  constraint.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterRay(1));
  const controller = Jolt.castObject(constraint.GetController(), Jolt.WheeledVehicleController);
  const gears = ctrl.mTransmission.mGearRatios;
  console.log(`[diag] gearRatios.size=${gears.size()} mode=${ctrl.mTransmission.mMode} maxTorque=${ctrl.mEngine.mMaxTorque} diffs=${ctrl.mDifferentials.size()}`);

  for (let i = 0; i < 180; i++) {
    controller.SetDriverInput(1.0, 0, 0, 0);
    jolt.Step(1 / 60, 1);
    if (i % 30 === 0) {
      const p = chassis.GetPosition();
      const v = chassis.GetLinearVelocity();
      const eng = controller.GetEngine();
      console.log(`[vehicle] step=${i} y=${p.GetY().toFixed(3)} vz=${v.GetZ().toFixed(2)} engW=${eng.GetAngularVelocity().toFixed(2)} clutchW=${controller.GetWheelSpeedAtClutch().toFixed(2)} active=${bi.IsActive(chassis.GetID())}`);
    }
  }
}
probeVehicle().catch((e) => { console.error(e); process.exit(1); });
