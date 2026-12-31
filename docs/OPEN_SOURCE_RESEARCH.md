# MERIDIAN — Open-Source Research Record

**Method.** Three parallel research passes (2026-12-30) shallow-cloned 18 repositories into `/tmp/research/` and read actual source files (paths cited per project), plus npm registry checks and `.d.ts`/binding inspection for libraries. Nothing below is based on READMEs alone. Benchmark scripts live in `scripts/physics-benchmark.ts` + `scripts/jolt-probe.ts`; raw numbers in `scripts/results/physics-benchmark.json`. **Limitation to keep in mind:** findings reflect specific commit dates; re-verify before depending on fast-moving projects.

## DECISION 1 — Physics backend: **Rapier 3D** (`@dimforge/rapier3d-compat` 0.21.0, Apache-2.0)

Measured comparison (identical scripted scenario: 0-8s launch → coast → 42→0 m/s braking → 14s slalom over bump strip; raycast vehicle, 1300 kg, RWD, dt=1/60, 30s, avg of 3 runs):

| Metric | Rapier | Jolt (npm 1.1.2) |
|---|---|---|
| steps/sec (active vehicle) | **22,437** | 43,785 (idle-world) |
| Integration effort to first moving car | ~1 setup block | 4 undocumented pitfalls (below) |
| Top speed under my tuning | 150.7 km/h | 33.8 km/h (default transmission misbehaves at standstill) |
| Stability under naive tuning | rolled onto roof in slalom (no stability assist) | nose-dived (90° pitch), 27 m spin-out |
| NaN detected | no | no |

Both engines flipped under deliberately naive tuning — a genuine finding that high-grip raycast vehicles need stability assists (we port icurtis1's MIT formulas, below).

**Jolt pitfalls hit in practice (npm 1.1.2, all documented for future maintainers):**
1. `BodyCreationSettings` takes **`EMotionType_*`**, not `EBodyType_*` (wrong name silently resolves to `undefined` → cryptic `_bind_3` ReferenceError).
2. `BodyInterface.CreateBody` does **not** add the body to the world — you must `AddBody(body.GetID(), EActivation_Activate)`.
3. `VehicleConstraintSettings.mController` **must** be assigned a `WheeledVehicleControllerSettings` or the constraint constructor crashes (`null function or function signature mismatch`).
4. **`physicsSystem.AddStepListener(new Jolt.VehicleConstraintStepListener(constraint))` is required** — without it the controller never updates (engine frozen at exactly idle RPM = 104.72 rad/s, throttle silently ignored). This one is nearly undebuggable without the probe script; the official examples' build appears to auto-register, the npm build does not.

**Why Rapier despite Jolt's richer built-in vehicle model:**
- Our spec requires custom drivetrain behavior anyway (rotary engine profile, turbo spool/lag, per-wheel surface grip, drift scoring, mechanical damage) — most of Jolt's engine/transmission magic would be bypassed. `src/sim/engine.ts` (ported, unit-testable) drives per-wheel forces directly.
- Rapier exposes runtime-settable `frictionSlip` + `sideFrictionStiffness` per wheel per frame = the exact hook our surface × tire-compound × snow model needs; Jolt's equivalent (friction-circle override) is deeper plumbing.
- Cleaner typed TS API; Jolt is emscripten-style with more heap plumbing.
- Perf: both are far above need (22k steps/s ≈ 180× headroom at 120 Hz with one car; broadphase scales to our ~100 bodies).
- Trade-off accepted: no built-in differential/anti-roll — we implement torque split in `sim/engine.ts` and roll-stiffness assist in the vehicle layer (icurtis1 formulas).

## Vehicle physics implementations inspected

| Repo | Commit | License | What I read | Verdict |
|---|---|---|---|---|
| seancope357/apex-drive | 2026-09 | **NONE — do not copy** | `src/game/Vehicle.tsx` (452 LOC): Rapier vehicle controller usage, wheel-ray interaction groups, wake-up workaround (controller impulses apply `wake_up=false`), speed-sensitive steering, drift handbrake (kill rear frictionSlip), stuck-recovery lift | Patterns noted; **no code reuse** (license) |
| DJ-Laser/threejs-car | 2025-01 | MIT | `useVehicleController.tsx` (clean minimal Rapier vehicle hook, wheel-mesh sync via `wheelChassisConnectionPointCs`+`wheelSuspensionLength`), `Car.tsx` (joint-based alternative) | Reference for wheel mesh sync; light reuse OK |
| manuelhintermayr/three-js-car-example | 2026-09 | MIT | `game/car.js` (402 LOC): constraint-chain suspension, **real Ackermann formula** (`inner = atan(wheelbase/(R−track/2))`), force-based motor suspension | Ackermann math adopted for our steering model |
| Jaagrav/raycast-vehicle-engine | 2026-01 | **NONE — do not copy** | `src/world/car.js`: thin cannon-es RaycastVehicle GUI wrapper | Nothing to reuse |
| icurtis1/raycast-vehicle | 2026-07 | MIT | `src/Vehicle.js` (1211 LOC) in full: **portable game-feel formulas** — anti-wheelie (`force *= clamp(frontLoad/(axleLoad*0.4), 0.35, 1)`), grip load cap (`min(1, gripLoadCap*staticLoad/load)`), landing grip fade-in (0.4→1 over 0.35 s), upright assist torque, pitch/roll inertia scaling ×3, airborne gravity scale | **Adopting formulas** into `physics/vehicle.ts` stability layer |
| dimforge/rapier.js | 2026-07 | Apache-2.0 | `src.ts/control/ray_cast_vehicle_controller.ts` (519 LOC): full `DynamicRayCastVehicleController` API; confirmed suspension/friction math lives in the Rust crate (not re-verified there) | Backend as decided |
| jrouwe/JoltPhysics.js | 2026-12 | MIT | `JoltJS.idl` vehicle section (lines 3481-3830): full vehicle stack exposure incl. `OnTireMaxImpulseCallback` (custom friction-circle hook), engine/transmission/differential settings, motorcycle/tank | Evaluated; recorded decision above |
| jrouwe/JoltPhysics (C++) | 2026-12 | MIT | `Wheel.cpp`, `VehicleConstraint.cpp` (200-630), `WheeledVehicleController.cpp` (871), `VehicleEngine.cpp`, `VehicleDifferential.cpp`: **best documented algorithms** — impulse-solved suspension (`k' = k/cos(alpha)` clamp [0.1,1]), slip ratio `|ωr−v|/max(1e-3,|v|)`, slip angle `acos(|v_long|/|v|)`, default curves peak 1.2 @ 6%/3°, LSD `alpha = min((ωmax/ωmin−1)/(LSR−1), 1)`, clutch+drivetrain as implicit-Euler (N+1)×(N+1) linear system, brake lock conversion `brake_torque_to_lock = |ω|·I/dt` | **Formula source of truth** for our own drivetrain/tire math in `sim/` |

## World / terrain / water / atmosphere / snow inspected

| Repo | Commit | License | Verdict |
|---|---|---|---|
| ZyFou/ProceduralTerrains | 2026-12 (npm `procedural-terrains@2.1.0`, MIT, peer three ~0.185.1) | MIT | Production streaming: CDLOD geomorph (`LodMorph.js` band math), one InstancedMesh per LOD (`InfiniteTerrainBatches.js`), merge quadtree, GPU height clipmap, 20-Gerstner water + planar reflection pass, worker-threaded. **Adopted as reference** for our chunk LOD/geomorph; not adopted wholesale (single-author API churn risk; our roads/biomes are designed splines, not pure noise). Modules portable under MIT if needed. |
| jsquared71/procedural-planet | 2025-12 | ISC claim, **no LICENSE file** | Single icosahedron, CPU displacement, 4-Gerstner ocean. Reference only; no reuse (license anchor missing). |
| new-tonAA/PCG | 2026-10 | MIT | `js/terrain.js`: snow = time-ramped albedo mask (`uSnowT`) — cosmetic only. GPU snow particle weather class worth lifting as pattern. |
| RobertoLovece/Mountain | 2021-11 | **NONE** | Vertex-shader fBm + analytic normals via neighbor re-sampling — good pattern, no license → patterns only. |
| achrefelouafi/WaterThreeJS | 2026-07 | MIT | `Ocean.js` (579 LOC) + `common.js` (337): dispersive Gerstner (phase speed √(g/k)), **SSR** with sky fallback, Schlick Fresnel, Beer-Lambert depth absorption, crest/shore/contact foam (per-body foam uniforms — natural tire-wake hook), caustics. **Highest-quality reusable water**; adopt shader techniques into our lake/ocean material. |
| takram-design-engineering/three-geospatial | 2026-05 (npm @takram/three-atmosphere 0.19.1, three-clouds 0.7.6, MIT) | MIT | Bruneton precomputed scattering (transmittance 256×64, irradiance 64×16, 3D 256×128×32), Beer shadow map clouds (3×512², 500-ray budget). Planet-scale + requires pmndrs postprocessing composer; **deferred** — game-world sky uses three's Preetham `Sky.js` initially; takram remains the upgrade path. |
| FarazzShaikh/three-volumetric-clouds | 2024-09 | **NONE** | Nubis-style envelope + Perlin-Worley 3D, adaptive raymarch. Author self-describes as not production-ready. Concept reference only. |
| achrefelouafi/SnowSystemThreeJS | 2026-06 | MIT | 30k-flake instanced snowfall with camera wrapping + figure-eight flutter — **adopting the particle approach**; accumulation there is a static mask only. |
| rsamwilson2323-cloud/rpg-car-game | 2026-09 | MIT | Single 121 KB index.html: **staged Rapier heightfield-collider swap** (remove collider → remove body → recreate, 3 frames, avoids spikes), row-budgeted geometry recompute, cell-keyed prop streaming, fixed 1/60. **Adopting the staged swap + cell streaming patterns.** No persistence (grep-verified: zero storage API usage). |

**Key negative result:** *no* inspected project implements true snow accumulation state, terrain deformation, or persistent tire tracks (closest: cosmetic time-ramped masks). MERIDIAN's `sim/snow.ts` world-space compaction field + GPU displacement is genuinely novel-to-ours and is ours to build.

## Library ecosystem (npm-verified)

| Library | Version | License | Decision |
|---|---|---|---|
| three | 0.171.0 pinned (latest 0.188.0) | MIT | WebGL2-only renderer in current versions; WebGPURenderer in-tree with WebGL fallback. Pinned 0.171 for postprocessing compat. |
| postprocessing (vanruesc) | 6.39.6 | Zlib | Composer + SSAO/DoF/Bloom/SMAA/ToneMapping. **No SSR, no TAA** in the library (verified by grep of src/effects). SSR hand-rolled or adapted from WaterThreeJS. peer three ≥0.168 <0.188. |
| three-mesh-bvh | 0.10.1 | MIT | `computeBoundsTree/raycastFirst/shapecast/refit`, workers, GPU BVH shaders. Adopted for world queries/picking. |
| simplex-noise | 4.0.3 | MIT | `createNoise2D/3D/4D` + seeded PRNG. (Our `sim/math.ts` also has deterministic value-noise/fbm for worldgen.) |
| idb vs Dexie | idb 8.0.4 ISC / Dexie 4.4.7 Apache-2.0 | — | **idb** (82 KB vs 3.2 MB; saves are simple stores). |
| @gltf-transform/cli | 4.5.1 | MIT | Asset pipeline (Draco/KTX2/meshopt). **Beware:** npm package `gltf-transform` alone is a 0.0.1 placeholder. |
| meshoptimizer | 1.3.0 | MIT | `simplifier` for runtime LOD; `EXT_meshopt_compression` decoder. |
| three examples (r188) | — | MIT | `Sky.js` (Preetham) adopted; `Water.js` (planar reflection, half-float RT) adopted for close-range water; `csm/CSM.js` (per-cascade lights + shader injection, practical/log split schemes) adopted for cascaded shadows; `EffectComposer` + `OutputPass` (HDR linear chain → tonemap at end) as post baseline. |
| IK libraries | three-ik 0.1.0 (2018, stale); three-zoo 0.18.0 (2026-12, new, unproven); closed-chain-ik 0.0.3 | MIT | **Honest finding: no mature maintained IK lib.** Plan: hand-roll FABRIK/two-bone (small, well-understood) for foot placement; revisit three-zoo later. |
| KTX2/Basis | in three + @gltf-transform/extensions | MIT | `KTX2Loader` + CLI encoding when we ship real textures. |
| @dimforge/rapier3d-compat | 0.21.0 | Apache-2.0 | **SELECTED.** WASM 3.08 MB + 4.3 MB glue; `init()` promise; `DynamicRayCastVehicleController` verified in `.d.ts`. |

## Reuse ledger (what actually gets used where)

- `physics/vehicle.ts`: Rapier controller + icurtis1 stability formulas (anti-wheelie, grip load cap, landing fade) + manuelhintermayr Ackermann + Jolt C++ tire formula tables (slip definitions, curve shapes) as our reference when writing the sim layer.
- `sim/engine.ts` (done): drivetrain per Jolt C++ algorithmic understanding, our own curves.
- `world/terrain.ts`: own chunked LOD with ProceduralTerrains' geomorph idea + rpg-car-game staged collider swap for physics sync.
- `render/water.ts`: three `Water.js` for lakes close-up; WaterThreeJS shader techniques (dispersion, foam layers, SSR) for the ocean as quality rises.
- `render/sky.ts`: three `Sky.js` + `CSM.js` + `OutputPass`; takram deferred.
- `render/snowfall.ts`: SnowSystemThreeJS-style instanced flakes.
- Saves: idb; own migrations/backups/checksum (no repo had any persistence — all ours).
- **Not reusable (license)**: apex-drive, Jaagrav/raycast-vehicle-engine, FarazzShaikh/three-volumetric-clouds, RobertoLovece/Mountain, jsquared71/procedural-planet.


## Session 2 additions (2026-12-30, directive: perf/procedural/atmosphere/aircraft/audio)

### Large-world optimization (inspected: mirage-engine, threejs-nanites, three-virtual-geometry, threejs-game-optimization, THREE.Terrain)
- **mirage-engine** (MIT, active): ~1,400 LOC of framework-free leaf modules usable from vanilla three — `impostor.js` (bakeImpostor hemi-octahedral atlas + lit billboard material), `hiz.js` (HiZ occlusion from previous-frame depth, 188 LOC), `chunk.js`, `simplify.js` (border-locked HLOD proxies), job queue + LRU + texture-upload budget, floating origin, world partition streamer. **Integration complexity 2/5** — adopt impostors + HiZ next session. EXCEPTION: `@miragekit/assets` is BUSL-1.1 — do not import.
- **threejs-nanites / three-virtual-geometry**: full cluster-LOD pipelines are **WebGPU+TSL only** (WebGL2 paths are reduced demos). three-virtual-geometry is npm-installable (MIT, one-call) if we ever require WebGPU. CPU-side `dag/build.ts` from nanite-lib is MIT and framework-free if we want crack-free cluster LOD builds.
- **threejs-game-optimization** (MIT): measured wins — near-plane dither fade (Bayer screen-door via onBeforeCompile for camera-through-walls), program reduction (avoid MeshPhysicalMaterial), static matrix freezing, KTX2 diet (VRAM 800→120MB in their scene). Complexity 1/5, adopt directly.
- **THREE.Terrain** (MIT, active): NO erosion anywhere (roadmap pseudocode only) — validates building our own; its vertex-array generator/filter conventions ported fine.

### Clouds / atmosphere / vegetation (ProceduralTerrains deep dive, leoawen, Eanpa-Sky, jorgefsb, wind-sway implementations)
- **procedural-terrains@2.1.0** (MIT, npm): cloud system usable standalone via `procedural-terrains/clouds` + `/render` (`createClouds({renderer, world:{mode:'infinite'}, mode:'realistic'})` — no terrain needed). Slab = BackSide box, fragment raymarch 8-128 steps (compile-time defines), spatial-only dither (no TAA — they use 0.25-1x low-res render + depth-aware bilateral upscale instead), 64×64 occupancy culling grid, Hoskins hash FBM + Worley erosion in edge band only, Beer secondary sun march, adaptive quality controller. NEXT SESSION: integrate via npm.
- **leoawen/volumetric-clouds** (MIT): pre-baked 3D texture (128³ Perlin+Worley Data3DTextures) + 44-step box raymarch + blue-noise jitter — cheaper architecture if npm coupling chafes.
- **Eanpa-Sky** (MIT, WebGPU/TSL-only): sun-elevation-keyed palette sky + Hillaire accumulation + Beer+powder cloud lighting — the readable reference for our own palette sky.
- **Wind sway**: ZyFou `windGLSL.js` (MIT): per-vertex aBend attribute, pow(aBend,1.5) × sin(t·speed+phase), phase = dot(instanceWorldXZ,1)·2π — WebGL-friendly, adopt for grass/foliage. three-living-trees: UNLICENSED — ideas only (height² crown bend).
- **Their erosion** confirms our droplet+thermal bake approach (worker-safe pure function; theirs adds WebGPU compute backend).

### Aircraft / audio (flight-simulator, Quintine, ParsaSla, engine-sound-synth, asset sources)
- **jonnyleigh/flight-simulator, Quintine/flight-sim, ParsaSla/browser-flight-sim: ALL UNLICENSED** — architecture reference only, no code reuse. Quintine's stability-derivative layout + flat-plate stall decay is textbook-standard (legitimately reimplementable).
- **engine-sound-synth** (MIT, active): 100% procedural combustion pulses scheduled on the audio clock inside an AudioWorklet, real firing orders, exhaust waveguide networks (Tube/Junction scattering), 4x oversampled tanh, TONE_PROFILES per engine, **delay-line Doppler flyby** (delayTime = d/c ramped via setValueCurveAtTime; changing delay IS the pitch shift) + air absorption 22kHz·(12/d)^0.9 + constant-power pan. Piston-specific source; jet voice = keep graph, swap pulse gen for turbine stack (shaft harmonics + fan noise + spool dynamics). **Adopted**: our `audio/flyby.ts` implements delay-line Doppler + air absorption + bearing pan (native Web Audio Doppler removed from spec — verified via MDN/W3C).
- **Jet GLB sources**: Khronos sample assets have NO aircraft. amvlab/aircraft-models = CC-BY-4.0 airliners (174-254KB, low detail, attribution needed). fr24-3d-models = GPLv2 — AVOID. Mint.gg CC0 fighter jets (~19k tris) — provenance per-model check required. Procedural high-detail remains our primary path.

## Session 3 additions (2026-12-30)

### Cloud rendering — implementation decision record
- **procedural-terrains 2.1.0 (npm, inspected)**: `dist/clouds.js` is a 223-byte barrel re-export; the cloud implementation is fused to `TerrainRenderPipeline`/compile-material machinery (biomeGLSL chunk ~63kB). Not standalone-importable → **wrote our own raymarched slab** (clouds.ts). Decision: acceptable — the subsystem is ~400 lines and integrates directly with our WeatherSystem.
- **SwiftShader GLSL3 limitation (empirical, self)**: custom GLSL3 ShaderMaterials silently fail to render in the headless test context while GLSL1 materials render (proven by minimal-shader probes on identical geometry; MeshBasicMaterial also renders). Consequence: cloud shader ships as GLSL ES 1.00 with ALU value noise instead of sampler3D. Real-GPU GLSL3 path can be reintroduced behind a capability check later.
- **sin-based hash precision (classic IQ hash)**: `fract(sin(dot(p,k))*43758.5)` collapses to per-pixel white noise once `dot` exceeds ~1e4 on SwiftShader (32-bit float fract). Replaced with the Hoskins fract-wrap hash (`p = fract(p*0.318…)*17; fract(p.x*p.y*p.z*(p.x+p.y+p.z))`).
- **Sky-dome sizing**: dome radius 8600 vs camera far 5720 clipped all vertices (three's Sky survives via `gl_Position.z = gl_Position.w`, but that trick also failed to render here). Dome now radius 3500 — under every preset's far plane (low = 4000).
- Rejected: takram three-clouds (WebGPU-oriented), FarazzShaikh clouds (experimental). Not inspected at source this session; flagged honestly.

### Adopted patterns
- **Traffic AI**: no established JS library found worth importing; agent-built deterministic system modeled on traffic-sim conventions (spawn rings, car-following, lane discipline). 11 tests.
- **Drift scoring**: pure-sim scoring chain (angle×speed×grip, multiplier chain, grace cooling) — no reusable library existed; 11 tests.

### Session 3 verification metrics (SwiftShader, 1280×577)
- Benchmark HUD: 157 draw calls / 231k tris / 19 programs / physics 0.5 ms / 27 bodies / 342 chunks / 24 traffic / 51 MB js heap / 10 fps (GPU-bound software raster).
- Flagship LOD0: 219,464 tris; LOD1/LOD2 present (THREE.LOD 0/32/85m).

## Session 18 additions (2026-12-31 — "use established libraries" audit)

### librecorsa/librecorsa — INSPECTED (docs + repo, not imported)
- **What it is**: a complete open-source browser RACING SIM (500 Hz 6-DOF
  physics, thermal tyres, 29 circuits, online multiplayer), TypeScript +
  Next.js/React + Three.js front, Rust WASM sim back. NOT a library
  collection — its physics (`crates/lc-math`, `lc-sim`, `lc-ai`) is fused to
  its own game loop and vehicle set; its "graphics" is ordinary Three.js
  usage, not an exported rendering library.
- **License: AGPL-3.0-or-later** (switched from MIT 2026-11-15), models/audio
  separately non-commercial, "Powered by LibreCorsa" attribution required.
  **ADOPTING ANY OF ITS CODE WOULD FORCE ALL OF MERIDIAN TO AGPL-3.0.**
  Decision: inspect for techniques, never import code/assets.
- **Technique notes worth mining** (source: their docs/ARCHITECTURE.md,
  verified quotes): 500 Hz fixed 2 ms steps with four 2 kHz sub-steps inside
  each (we run 120 Hz — a possible fidelity upgrade for the tyre/suspension
  model only, not a wholesale swap); deterministic math with pinned state
  digests asserted in CI (matches our Rng/worldgen determinism tests);
  water-as-film-depth wet weather model (ours already does surface wetness);
  adaptive quality stepping down mid-session without touching saved settings
  (matches our presets); frame-pacer that only skips draws (matches our
  accumulator loop); meshopt + KTX2 for GLBs (flagged for the flagship
  asset pipeline); car LOD simplification in a worker.

### From-scratch audit — where established libraries now cover us
| Hand-rolled | Established replacement | Decision |
|---|---|---|
| 3 custom geometry mergers (props ×2, wildlifeMesh) | `three/addons/utils/BufferGeometryUtils.js mergeGeometries` | **ADOPTED** (session 18) — deleted the hand-rolled copies |
| ACES-only post pipeline (no bloom/DoF) | `postprocessing` (vanruesc, Zlib, pinned 6.39.6 since session 2 research) | **ADOPTED** (session 18) — HDR half-float composer: Bloom, DoF (focus tracks the player), Vignette, SMAA (ultra), ACES ToneMappingEffect; SwiftShader keeps direct render (GLSL3 guard) |
| single 2048 shadow map | `three/examples/jsm/csm/CSM.js` | **ADOPTED** (session 18) — 4 cascades on hardware / 2×1024 on SwiftShader; chained with the terrain cloud-shadow injection; lightDirection convention bug found + fixed (light travels DOWN: negate the toward-sun vector) |
| simplex-noise dep installed, unused | — | **REMOVED** — worldgen's deterministic value-noise is load-bearing (roads/regions/lake levels are tuned to it); swapping would silently regenerate the world for zero gameplay gain |
| jolt-physics in `dependencies` | — | moved to devDependencies (session-1 benchmark scripts only; Rapier is the chosen backend) |
| custom Vec2/Vec3/Spline/Rng (sim/math.ts) | three has Vector/CatmullRomCurve3 | **KEEP custom** — deliberate engine-agnostic pure-TS sim layer (tests run without three; determinism asserted); documented architecture, not an oversight |
| procedural engine/footstep/chirp audio | Web Audio primitives; engine-sound-synth (MIT) technique reference already adopted (Doppler) | **KEEP** — no maintained library covers RPM-driven synthesis; platform APIs are the established base |
| wildlife/traffic/formation/contracts sims | — | **KEEP** — gameplay logic, not infrastructure; no library provides an open-world motorsport economy |
| make-icons.mjs PNG encoder | pngjs | **KEEP** — one-time dev script, zero-dep by design |

### CSM integration record (session 18)
- `setupMaterial` REPLACES `material.onBeforeCompile` (verified in the
  installed r171 source) → our wrapper re-chains: CSM patch first, then any
  pre-existing injection (terrain cloud shadows edit different chunks —
  compatible).
- `injectInclude()` globally replaces `lights_fragment_begin` — guarded by
  `USE_CSM`, so unregistered materials compile fine BUT would accumulate all
  four cascade lights → every lit material MUST be registered; dynamic spawns
  (vehicles/aircraft/AI/wingman/civilian planes) register on creation.
- Constructor options differ from docs: no `lightColor`/`fade` keys (r171) —
  colors set per-light; fade set post-construction.
- **Verified**: pixel-diff between shadows-on/off at identical pose/time = 166,389
  px (18% of frame, avg Δ89) → the cascade shadow field demonstrably renders;
  midday exposure matches the pre-CSM reference; E2E PASS (boot/drive/
  flagship/takeoff/formation) on the 2-cascade software path.
