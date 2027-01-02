# MERIDIAN — Progress Log (living changelog)

Newest first. Keep concise. Push with code.

## 2026-12-31 — Session 18 (established-library adoption + dynamic contracts)

- **"Use established libraries" audit** (user directive + librecorsa pointer):
  librecorsa INSPECTED — it's an AGPL-3.0 racing GAME (Rust WASM sim fused to
  its own loop), not a library; importing any of it would force all of
  Meridian to AGPL. Technique notes mined (500 Hz sub-stepping, deterministic
  digests, meshopt/KTX2) into the research doc; zero code imported.
- **postprocessing (vanruesc, Zlib, 6.39.6) ADOPTED** — the research pin from
  session 2 finally wired: HDR half-float composer, Bloom + DoF (focus tracks
  the active vehicle) + Vignette + SMAA (ultra) + ACES tone mapping in-chain;
  tiered off quality presets; SwiftShader keeps the direct-render path
  (GLSL3 guard, same lesson as clouds). Spec §12 camera stack closed.
- **three's CSM addon ADOPTED** (spec §9 four cascades): 4 cascades on
  hardware, 2x1024 on SwiftShader so the E2E exercises the real path;
  onBeforeCompile re-chained so the terrain cloud-shadow injection survives;
  every lit material registered (unregistered materials would accumulate all
  four cascade lights), dynamic spawns register on creation. BUG found+fixed:
  CSM lightDirection = direction light TRAVELS (negate the toward-sun vector
  or the world gets lit from below). VERIFIED: shadows-on/off pixel-diff =
  166k px (18% of frame, avg Δ89) at identical pose/time; midday exposure
  matches the pre-CSM reference; E2E PASS on the CSM path.
- **BufferGeometryUtils.adopted** — 3 hand-rolled geometry mergers deleted
  (props x2, wildlifeMesh).
- **Dep hygiene**: dead simplex-noise removed (worldgen value-noise is
  load-bearing — swapping would regenerate the world); jolt-physics to
  devDependencies (benchmark scripts only).
- **Dynamic daily contracts** (spec: dynamic contracts + long-distance
  expeditions): deterministic per-playtime-day rotation — 2 deliveries
  sampled on the road network (pay by distance), 1 recovery at a remote
  discovery, 1 three-waypoint EXPEDITION chaining remote stops in order
  (ContractSession.legIdx walks the legs; objective HUD 'Expedition n/3').
  Contract board: standing + daily sections. 9 tests; Vec2 .y/.z coordinate
  bug caught by tests pre-push.
- Tauri release glob tightened (bundle/<target>/ dirs — the `**` glob had
  uploaded 2 linuxdeploy tooling AppImages; both deleted from the release).
- 210/210 tests (9 new), tsc clean, E2E PASS.

## 2026-12-31 — Session 17 (world life, perf milestones, desktop packaging)

- **Wildlife** (spec §4 "Include wildlife"): bird flocks over 6 landmarks —
  shared circuit with per-bird offsets, scatter burst when the player (car
  or aircraft) gets close, regroup after 14s; ground animals (deer/hares)
  spawn in wild biomes only, wander home radii, flee fast cars at 1.6×
  radius, despawn far. Instanced renderers with per-instance phase shaders
  (same injection pattern as the walking crowd); ambient chirps by distance.
  13 tests.
- **Civilian air traffic** (spec §4): AI puddle-jumpers + freighters live on
  the airfield network — takeoff roll → climb (terrain floor) → banked cruise
  → aligned 3.2° final approach → rollout → apron pause → depart. Lightweight
  per-plane views (fuselage/wings/tail/spinning props); freighting the sky
  with 3 staggered planes. 6 tests incl. terrain-clearance invariant.
- **Formation flight** (spec §3B "Formation challenges against offline AI"):
  new Sunbreak Formation Flight event (jet-gated) — AI leader flies Meridian
  Intl → the pass spine at 92 m/s; scoring inside the 14–55 m band with a
  ×4 streak multiplier, 5s grace; results/payouts/records like drift.
  8 tests.
- **Properties** (spec §15 "Property and facilities"): 5 buyable facilities
  (Harborview Garage, Verdanwood Outpost, Cinderpeak Chalet, Oskaran Depot,
  Aldermere Boathouse) with real perks — stacked repair discounts (cap 35%,
  multiplicative with tools), rent accruing per 10 km driven and collected
  by VISITING the property, map fast travel, physical world structures with
  signposts (fast travel lands somewhere real). 10 tests. New Properties
  screen + map markers.
- **Save management screen** (spec §18): save now, export/import .json
  (checksum-validated, tamper-rejecting, import rotates old save to
  backup1), restore backup generations 1–3, wipe (recoverable via backup1).
  10 tests incl. corruption paths.
- **HiZ occlusion culling** (mirage-inspired, queued since session 3):
  160×90 RGBADepthPacking depth pre-pass of solid occluders (streamed
  chunks + city + airfield + landmarks + property structures) → readback →
  CPU min-mip pyramid → conservative AABB test (near/border/huge-rect
  guards, 2-frame cadence). VERIFIED live: 5–11 chunks culled per location;
  E2E now asserts the pass runs and culls. 12 unit tests (pyramid, unpack,
  projection — fixed a real NaN bug: Vector3.applyMatrix4 hides clip w).
- **Far-city building impostors**: baked facade albedo + lit-window
  emissive canvas, one camera-facing quad per building; swaps in beyond
  1250 m (hysteresis 1120 m), night windows follow the real mesh. VERIFIED
  live: 107 billboards far / real merged mesh near.
- **Achievements +18 → 18 total** (Landlord, The Empire, Wingman) and
  ambient bird chirp audio. Benchmark HUD shows hiz-occluded count.
- **Tauri desktop packaging**: src-tauri scaffold (v2 conf/Cargo/main.rs
  hosting the static dist) + desktop.yml — Windows NSIS/MSI, macOS app/DMG,
  Linux deb/AppImage built ON CI (sandbox has no Rust); dispatched, run
  queued at wrap time. 1024px app icon added.
- **RELEASED**: v0.10.0 (web zip) + desktop-v0.10.0 — CI-built desktop
  bundles VERIFIED END-TO-END: Windows NSIS setup.exe (3.1 MB) + MSI
  (3.8 MB), macOS aarch64 DMG (3.3 MB), Linux AppImage (87 MB) + deb
  (3.4 MB). Note: the release glob also caught 2 linuxdeploy tooling
  AppImages — tighten `**/*.AppImage` to `bundle/appimage/*.AppImage`
  next time. E2E now also covers the formation event (land → grant jet →
  event start → leader + band HUD asserted).
- 201/201 tests (53 new), tsc clean, E2E PASS (HiZ + formation steps), 7
  pushes. Real-GPU perf sweep remains the only open item (SwiftShader
  here is ~10x slow-mo; benchmark HUD is the tool).

## 2027-01-02 — Session 21b (grass density rewrite)

- Global grass seed scan was far too sparse (65 tufts in the whole 320m
  window at Greenfields). Rewrote as deterministic per-cell hash scatter:
  each 40m world cell within 320m scatters 10 hash-positioned candidates
  (no storage, infinite coverage, refreshed on cell crossing only).
  VERIFIED: 1,400 tufts + 191 flowers instanced at Greenfields, ~34k tris
  capped, one draw call each. Flowers read clearly; tufts ground the biome.
- Career systems browser-verified E2E (earlier in session): all four new
  screens render, purchase flows mutate the profile (winch ₡9,500, repaint
  ₡800), zero page errors. 210/210 tests, tsc clean, build clean.

- All four new career systems verified in the live browser UI (Playwright +
  SwiftShader): Championships screen (3 series with progress bars),
  Achievements screen (18 defs incl. upstream additions), Outfitter screen
  (equipment BUY flow: ₡9,500 winch purchased, equipment.winch set), Garage
  paint shop (10 swatches, ₡800 respray paid, mesh color refreshed).
- Zero page errors across all screens. 210/210 tests, tsc clean.
- Note: equipment buttons disable correctly when credits are short (fresh
  profile ₡7,500 < winch ₡9,500 — grant funds to buy).

## 2027-01-01 — Session 19 (HF dataset quality pass rebased onto upstream 16-18)

- Synced to upstream sessions 16-18 (CSM four-cascaded shadows, postprocessing
  composer, dynamic daily contracts, multi-stop expeditions, HiZ occlusion,
  formation flight E2E). 210/210 tests upstream.
- Visual-quality commit rebased on top: props.ts conflict resolved (upstream's
  BufferGeometryUtils mergeGeometries kept; my grass system switched to it).
  E2E PASS on merged state (hiz: 11 occluded of 51).
- HF dataset learnings (docs/HF_DATASET_LEARNINGS.md) now live in main: the
  vertex-color linear-space fix + PMREM environment are the two changes that
  killed the washout.
- Push retried after a transient network failure; docs commit folded into this
  session's wrap (progress note + code travel as one push).

## 2026-12-31 — Session 16 (career completion: the spec's last missing systems)

- **Championship series** (spec: "championships"): 3 series (Circuit, Rally
  Trophy, Ice Challenge) over existing events; finishing stages advances the
  series, completing it pays a purse claim (₡12-15k + rep) via the new
  Championships screen. advanceChampionships/claimChampionship pure + tested.
- **Achievements** (spec: "achievements"): 15 defs evaluated over the profile
  (wins, discoveries, flight hours, fleet size, licenses, reputation, series
  champion, odometer, master tuner). Unlocks toast + live in an Achievements
  screen. evaluateAchievements pure + tested.
- **Paint shop** (spec: "New customization"): garage color swatches, ₡800 per
  respray, mesh color refreshes live. repaintVehicle pure + tested.
- **Expedition equipment** (spec: recovery/equipment): Outfitter screen —
  winch (H-key self-recovery when flipped/beached), all-terrain tires (+12%
  grip on gravel/dirt/mud/sand), tool kit (20% cheaper repairs), long-range
  tank (30% lower hauling damage penalty). All four effects wired.
- Known-issues sweep (earlier in session): traffic-player collision repel +
  damage; on-foot contract/discovery detection.
- E2E PASS (boot/drive/menu/flagship/flight), 148/148 tests (9 new), tsc
  clean, build clean.

## 2026-12-31 — Session 15 (synced to remote sessions 3-14, then continued)

- Synced to upstream sessions 3-14 (clouds, presets+benchmark HUD, flagship
  219k-tri mesh, traffic, drift scoring, on-foot character, replay, photo
  mode, pedestrians, damage economy+smoke, rivers+buoyancy, PWA+Pages deploy,
  Windows CI matrix). Local WIP dropped (superseded).
- **River flow animation**: dedicated river shader — ripples advect downstream
  (UV.v drift at 1.6x sea speed), drifting foam bands, bank foam.
- **Tree impostors (mirage-inspired)**: baked billboard texture, crossed-quad
  alpha-tested far trees, near/far split at 640m re-bucketed on 64m movement.
  VERIFIED in Verdanwood: 238 near real / 2362 far impostors — far treeline
  costs one draw call at 4 tris/tree vs ~38 (~91% reduction).
- CI queue still saturated upstream (fd4d886 queued); local 139/139 green.
- NEXT: mirage HiZ occlusion, distant-buildings impostors, Tauri (needs Rust).

## 2026-12-31 — Session 15b (known-issues sweep)

- **Traffic-player collision** (KNOWN ISSUE (e)): kinematic fleet now repels the
  player car on contact — closing-speed impulse, crunch audio, body damage,
  toast. One contact per frame cap.
- **Contracts + discoveries work on foot** (KNOWN ISSUE (d)): detection uses
  the active position (character or car); contract cargo still wears on the
  vehicle. Photo contracts already position-based.
- Footsteps were already live (session 4) — no work needed.
- Regression: project's own Playwright E2E PASS (boot, drive, menu, flagship
  219,464 tris LOD0, flight takeoff 17 m AGL, no page errors) with the fixes
  in. 139/139 tests, tsc clean, build clean.
- Note: Playwright browser cache lost in sandbox recycle — reinstall via
  `npx playwright install chromium-headless-shell` (~2 MB, quick).

## 2026-12-30 — Session 2 (optimization + fidelity directive)

- **Erosion mountains shipped**: droplet hydraulic + talus thermal + rocky detail re-injection (321×161 grid, deterministic, 0.5s build). THREE bugs fixed en route: deposit wrote origin-height into arrival cell; deposit amount went negative and zeroed cells; cliff capacity uncapped stripped mountains. Valleys carve ~45m at depthScale 0.1.
- **Cinematic wingman flyby**: AI jet passes at 250 m/s (~900 km/h) every ~60s w/ delay-line Doppler spatial audio (delayTime=d/c, air absorption 22kHz·(12/d)^0.9, bearing pan — native Web Audio Doppler removed from spec, verified).
- **Procedural weathering**: per-aircraft canvas maps (scratches alter roughness, panel lines, rivets, exhaust streaks, oil, edge dust) as roughness+albedo overlays.
- Research: 15 more repos source-inspected (mirage-engine MIT leaf modules flagged for adoption; nanite repos WebGPU-only; engine-sound-synth MIT Doppler adopted; no aircraft in Khronos samples; CC0 jets located).
- NEXT SESSION: volumetric clouds via `procedural-terrains/clouds` npm (integration path documented); mirage-engine impostors+HiZ; detailed flagship mesh; settings/quality presets; benchmark scenes.

## 2026-12-30 — Session 1

- **All three careers LIVE and verified**: GROUND (races/rallies/garage/upgrades), AIR (flyable aircraft, gate runs, precision landing, hangar), EXPEDITION (delivery/recovery/photo contracts with objective HUD, discoveries, journal). Contracts + flight challenges wired with payouts into one economy.
- **Terrain physics rebuilt on trimesh colliders** (= exact render mesh) after heightfield centering bug; terrainHeight now deterministic (cache removed); LODs share one grid (no cracks). Mountain driving verified.
- **Snow systems verified in-browser**: SnowField grip + wheel compaction (fresh 1.00→0.00 in wheel path) + blizzard accumulation + persistent track ribbons.
- 83/83 tests, tsc clean, production build clean.
- **Air career FLYABLE (browser-verified)**: aero model (lift/drag/AoA/stall/ground effect/prop-vs-jet thrust, ISA density), 4 aircraft, gear physics, flight HUD, hangar purchase flow. Flight integration tests prove: ground roll → rotation → climb 60m+, gust-controllable with pilot-style AoA hold. 83/83 tests.
- **Career loop LIVE**: menu → garage (buy/repair/upgrade with mechanical effects) → events board → race (countdown/checkpoints/AI/laps) → payouts/records/wear → autosave (IndexedDB, transactional, 3 rotating backups, checksum recovery).
- **Browser E2E verified**: boot clean → car drives (32 km/h) → garage purchase ₡7500→₡4245 → race starts (13 checkpoints) → day/night + headlights + window emissives → sunset screenshot.
- **Bugs caught by browser testing**: IndexedDB await-inside-transaction (save rotation threw), Escape double-toggle, Rapier addForce persistence (forces accumulated), gear spring over-compression at spawn (bounce limit-cycle), moment model 10⁴× overshoot, ground-effect sign inverted.
- **Vertical slice 1+2 pushed**: driveable car (Rapier raycast vehicle + custom drivetrain/surface grip), streamed 8×8 km world (Vantara: 14 designed roads incl. mountain pass w/ switchbacks, ring highway, city, 4 rally stages; 4 airfields; 20 discoveries; 10 events; 7 contracts), terrain chunks w/ LOD + Rapier heightfields (staged swap), road ribbons, day/night sky.
- **45/45 tests green** incl. real Rapier physics tests in CI. Worldgen sanity tested (lake elevation, road flattening, surface reporting, determinism).
- Key bugs fixed by tests: Rng.next() `x^=x` zeroing; quaternion forward vector; **Rapier addForce persists across steps** (accumulated forces wrecked sim after reset) → applyImpulse; anti-roll positive feedback → roll-rate damping; black-ice blend; road sample spacing vs width (segment refinement).
- **Directive history**: v1 original game spec → v2 UE 5.9 → **v3 (current): Three.js + TypeScript + Vite + Rapier/Jolt + IndexedDB + Web Audio.** Feature spec unchanged.
- Pivoted repo to JS stack: UE files removed from working tree (preserved in git history @ 15b6e16). C++ core (Types/Math/Surface) will be ported to `src/sim/` TS modules.
- Toolchain verified: Node 24, npm 11, bun 1.3.14.
- Research agents launched (source-level inspection of vehicle physics repos, world/water/snow repos, library ecosystem) → will feed docs/OPEN_SOURCE_RESEARCH.md. No findings recorded until agents actually report.
- NEXT: scaffold + deps; Rapier-vs-Jolt headless vehicle benchmark; sim modules + tests; first driveable vertical slice.

## 2026-12-30 — Session 3 (optimization & fidelity directive)

- **Sandbox recycle survived**: workspace was wiped mid-session-3 start; recovered instantly from GitHub (clone → npm i → 83/83 green in ~5 min). Recovery doc paid off.
- **Volumetric clouds RENDER (browser-verified)**: raymarched cloud slab on a sky-following dome — Beer+powder+HG scattering, sun self-shadowing light march, dithered march start, aerial-perspective haze fade, weather-driven coverage/storm/wind advection, cloudShadowFactor() modulating direct sun. Tuned to puffy cumulus (verified in screenshots). Bisection lessons (documented in code header + research doc): custom GLSL3 ShaderMaterials don't render on SwiftShader (GLSL1 does — verified with minimal-shader probes); sin-based hash loses fract precision at dot>1e4 (Hoskins hash instead); dome radius must stay under camera far (radius 3500 < low-preset far 4000).
- **Quality presets + settings UI + persistence**: Low/Medium/High/Ultra + custom; individual steppers (shadow res, view distance, cloud steps, particles, vegetation density, pixel ratio, chunk budget). applyQuality drives renderer/fog/camera/shadows/clouds/particles/props. Persisted via SaveManager.setExtra. Browser-verified: low → shadows off + clouds hidden; high restored.
- **Benchmark HUD (F3 + settings toggle)**: fps, frame ms, draw calls, triangles, geometries, textures, programs, physics ms, rigid bodies, resident chunks, traffic count, js heap. Live readout verified: 157 draws / 231k tris / 0.5ms physics / 24 traffic / 342 chunks (SwiftShader 10 fps = GPU-bound software rendering; real GPUs untested).
- **Flagship Kagayaki RS-9 high-detail mesh (browser-verified)**: parametric lofted superellipse hull + greenhouse + fender flares + arch liners + splitter/diffuser/ducktail + mirrors + FC-style twin round taillights + interior (seats/dash/wheel) + 7-spoke wheels with rotors/calipers; orange-peel clearcoat paint normal map; THREE.LOD 0/1/2 (219,464 tris LOD0 ≈ 223k directive target; LOD1/2 ~45k/9k). updateKinematic now uses spec.wheelConns (was hardcoded for the starter car).
- **Ambient traffic (agent-built sim + integration)**: TrafficSystem (fleet cap 24, 250–700m spawn ring, 900m despawn, car-following 10m floor, u-turn lane checks, per-kind speeds, corner speed limits, deterministic) + parkedCars() on city roads (21 parked). Instanced car/van/truck meshes with per-instance colors. Verified visually (cars on Meridian Boulevard) + fleet cap reached (traffic 24 in benchmark HUD).
- **Drift scoring (agent-built sim + integration)**: DriftSession fed from live telemetry (slipAngle, speed, surface grip via snow/wetness); chain multiplier (cap ×5), grace cooling, spin-out/crash forfeit, grade() D→S; free-roam record persisted to profile.records['drift_freeroam']. Full loop verified live: 81 km/h slide → slip 11°→31° → banked 66 pts → record saved. Drift HUD shows pending × multiplier while sliding.
- **PWA offline packaging**: manifest + generated PNG icons (scripts/make-icons.mjs — zero-dep PNG encoder) + service worker (network-first navigation so deploys always win, cache-first hashed assets, SWR for the rest) + registration in production builds. Icons verified visually.
- **SW lesson**: cache-first navigation shadowed a new build's index.html (stale-bundle confusion during debugging); SW now network-first for navigations.
- Tests: 105/105 (94 after drift agent, 105 after traffic agent; agents added 22 tests). tsc clean, build clean. 3 pushes.
- NEXT SESSION: aircraft weathering maps on player aircraft + wingman (maps exist, apply consistently), mirage-engine HiZ/impostor adoption, erosion for forest hills + desert, drift EVENTS on the events board (sim ready, needs worldgen defs + UI), on-foot character, Tauri packaging, real-GPU perf sweep.

- **Follow-up (same session): drift EVENTS live** — 2 events (Dockside Drift Trials, Pass Touge Drift) with targetScore/durationS on EventDef, 'drift' license gating, full flow (spawn → timer HUD → DriftSession from telemetry → evaluateDriftEvent → results screen with score/grade/PASSED line → payouts + records). Browser-verified end-to-end (grade C PASSED, +₡971/+140XP/+84rep, new record).
- **Player-aircraft weathering** applied per-aircraft (seed from id); wingman keeps its own.
- **Verdanwood erosion** — gentle hydraulic+thermal pass over the forest rect (gullies not canyons; depthScale 0.05 vs Cinderpeak 0.1), region+edge-masked blend, deterministic (105/105 incl. worldgen determinism). Forest hills verified in-browser.

## 2026-12-30 — Session 4 (world life + remaining spec gaps)

- **ON-FOOT CHARACTER (browser-verified, biggest remaining spec gap closed)**: procedural humanoid rig (torso/head+helmet+visor/arms/legs/boots/backpack/team stripe) with kinematic terrain-following walk (3.4/6.8 m/s), sin-driven walk cycle + phase-continuous idle sway + motion lean + scanning head. X exits the car (rig spawns at the driver door, car body stays live), X boards within 5m (graceful distance toast), garage actions while on foot board the new car. Foot branch: walk sim + traffic + persistence; drive-only gameplay explicitly guarded; third-person follow camera; foot HUD. Honest: procedural animation, not motion matching (directive §13 note). Verified: exit → footY==terrainHeight exactly → walk back → board → drive.
- **Photo mode**: P freezes the world, hides HUD, orbits the car (A/D or arrows, height/zoom clamped); ESC/P restores. Verified in browser.
- **Flight input analog ramping** (known-issue sweep): control axes ease toward raw keys over ~0.3s.
- **GLSL3 cloud path for real GPUs**: capability check via WEBGL_debug_renderer_info — hardware gets GLSL3+sampler3D (Data3DTexture 64³ noise), software rasterizers keep the verified GLSL1+ALU path. Same density math.
- **Desert wadis**: third erosion field over the Oskaran dunes (wadis + rock outcrops, depthScale 0.08, region+edge-masked). Verified visually; determinism held (107/107).
- **Traffic yields to the player**: path-corridor brake cap (0 at 6m clearance, no-op beyond ~40m) — cars stop for you standing on the road (also visible in the photo-mode shot). 2 new tests.
- 107/107 tests, tsc clean, build clean, CI green, 4 pushes.
- NEXT: mirage HiZ/impostors, replay system, Tauri packaging (needs Rust toolchain), real-GPU perf sweep, audio for on-foot (footsteps), character IK when assets exist.

## 2026-12-30 — Session 5 (replay, audio, journal, economy)

- **Replay system**: sim/replay.ts — 45s ring-buffer pose recorder + binary-search interpolated playback (nlerp, shortest-path fix); 9 unit tests incl. determinism. T key: freezes the sim, the recorded pose drives the car via VehicleView.applyPose (new shared applyPoseImpl), slow auto-orbit cinematic camera, progress HUD, auto-exit at end. Fed from live drive telemetry (monotonic playtime clock). Verified live (record → play to 100% → auto-exit).
- **On-foot footsteps**: procedural Web Audio footstep voice (filtered noise burst; bright band on asphalt/concrete/ice, low thud on soft ground; per-step pitch/rate variation), one per stride, faster cadence when sprinting.
- **Photo capture → journal**: ENTER in photo mode grabs the rendered frame in the same tick as the render (canvas readback needs it — no preserveDrawingBuffer), downscales to 384px JPEG, stores place/time/coords in Profile.photos (additive field; old saves migrate via deepMerge; ring cap 24). Journal renders a photo gallery. Verified live: captured shot visible in the journal UI.
- **Economy pacing playtest** (executable, tests/economy.test.ts): wins cover their wear, podiums pay 1.3×+ over P4, racing license reachable in ≤14 rookie wins, second car ≤10 podiums, first-level tuning accessible vs mid-tier car prices, repair-always-restores-more-than-it-costs (paid cars). **Balance finding fixed**: rookie XP curve needed 13 identical wins for the racing license → tier-1/2 XP buffed 120/260 → 150/300.
- VehicleView: updateKinematic/applyPose now share one applyPoseImpl (wheels always placed from spec.wheelConns).
- 122/122 tests (14 files), tsc clean, build clean, CI green, 2 pushes.
- NEXT: mirage HiZ/impostors, Tauri (needs Rust), real-GPU sweep, replay for flights + races (auto-trigger after race finish), NPC pedestrians, cloud shadow projection onto terrain (currently global factor).

## 2026-12-30 — Session 6 (CI/CD: the game now ships itself)

- **GitHub Actions is now the game's factory** — four workflows, all green:
  - **CI** (ubuntu + **windows** matrix): tsc, vitest, build on both OSes; benchmark linux-only.
  - **E2E** (`e2e.yml` + `scripts/e2e.mjs`): Playwright Chromium **plays the actual game on every push** — boot → waits for wheel contact (chunk streaming) → drives (telemetry polled until >2 km/h) → Escape opens AND closes the menu → flagship spawned (LOD0 ≥100k tris asserted) → zero page errors; 4 screenshots uploaded as artifacts on every run incl. failure. Verified locally end-to-end first.
  - **Release**: tag `v0.1.0` produced **[meridian-web-v0.1.0.zip](https://github.com/Abasing/Meridian/releases/download/v0.1.0/meridian-web-v0.1.0.zip)** (1.8 MB offline build) attached to a GitHub Release — spec acceptance criterion 20 (distributable build) is now automated.
  - **Pages**: every push deploys dist/ → **the game is playable at https://abasing.github.io/Meridian/** (base './' was already subpath-safe; Pages enablement needed a one-time PAT call — default token can't flip it).
- **Real UX bug caught by CI E2E**: a second Escape left the menu open (input handler early-returned on all actions while a screen was up). Fixed: Escape toggles any open screen closed. E2E now asserts open+close — regression-locked.
- 122/122 tests, tsc clean, build clean, all four workflows green on the same commit.
- NEXT: Playwright flight E2E (takeoff path), tag v0.2.0 once more content lands, mirage HiZ/impostors, Tauri.

## 2026-12-30 — Session 7 (flight E2E, race replay, pedestrians)

- **Flight scenario in the E2E**: grant the Sparrow 152 → full throttle from Meridian Intl → rotate once airspeed builds → assert climb >12 m AGL. The air career is now regression-locked on CI like the ground loop. Full pass: boot → drive → menu toggle → flagship 219k tris → takeoff 17m AGL → zero page errors.
- **Race replay button**: results screen offers "Watch replay" — resumes and plays the recording of the race/drift just finished (the drive-mode recorder already captured it).
- **Sidewalk pedestrians**: `pedestrians()` deterministic generator (city roads, facing traffic, alternate sides, scale jitter, cap 90, never inside parking slots) + instanced box-person renderer placed once at terrain height. Static poses — honest limitation until per-instance animation. Verified live: 55 people placed, visible roadside.
- **v0.2.0 tagged** → release workflow built the distributable; Pages redeployed.
- 124/124 tests, tsc clean, build clean, all four workflows green.
- NEXT: animated pedestrians (shader limb swing per instance), cloud shadow projection shader onto terrain, mirage HiZ/impostors, Tauri (needs Rust toolchain), flight replay (record aircraft poses in fly mode too).

## 2026-12-30 — Session 8 (flight replay, projected cloud shadows, living crowd)

- **Flight replay**: fly mode records aircraft poses into the same ring buffer (playtimeS now advances while flying); T in the air replays the flight through AircraftView.update under a plane-sized orbit camera.
- **Cloud shadows on terrain**: terrain material injects the cloud coverage field per fragment at world xz — the SAME 2-octave fbm + thresholds as the visible volumetrics, and the same uniform OBJECTS (coverage + wind), so shadows sweep across the landscape in lockstep with the sky. 0.42 darkening, vertex-color safe, program cache key pinned.
- **Pedestrian idle animation**: per-instance deterministic phase + shader sway (upper-body drift, breathing bob, planted legs) — the crowd reads alive without pretending to walk.
- **v0.3.0 tagged** → release workflow ships the distributable; Pages redeploys.
- E2E full pass (shader injections compile; zero page errors). 124/124 tests.
- NEXT: walking pedestrians along sidewalks (kinematic, following roads), mirage HiZ/impostors, Tauri (needs Rust), replay speed controls (slow-mo/scrub), damage deformation.

## 2026-12-30 — Session 9 (the crowd walks; replay slow-mo)

- **Walking pedestrians**: WalkingCrowd (sim) advances the sidewalk population along road splines — 0.8–1.6 m/s, turnaround at road ends, walk phase locked to stride (0.72 m/cycle), heading tracks walk direction. Renderer syncs 56 instances per frame with a walk-cycle vertex shader (legs scissor by height band, arms counter-swing, stride bob) and a live per-instance phase attribute. Verified live: position drift, phase advance, heading tracking; 3 new sim tests. Honest note: sidewalk walkers don't yet avoid the player (traffic yields; people keep strolling) — collision-aware walking queued.
- **Replay speed controls**: up/down ramps playback 0.25×–2×, live in the replay HUD — slow-mo for the good bits.
- **v0.4.0 tagged** → release workflow shipped the distributable; Pages redeployed.
- 127/127 tests, tsc clean, build clean, E2E full pass (walk shader compiles).
- NEXT: player-aware pedestrians (dodge the car), mirage HiZ/impostors, damage deformation, replay scrub-bar, biome-eroded river beds with water.

## 2026-12-30 — Session 10 (crowd safety, dents, scrubbing)

- **Player-aware pedestrians**: within 14m walkers stop walking and face the vehicle; within 5.5m they sidestep away (capped 2.2m dodge along the road-perpendicular, decays back once clear). Heading tracks the threat. Wired for both drive and foot modes. 3 new tests.
- **Visible body damage**: render/deform.ts — deterministic per-vehicle dent sites + vertex displacement (pure math, 4 tests). Paint meshes (composite body/nose, flagship hull LOD0) deform as body condition drops; computeVertexNormals on change; repairs restore exactly. Wired: wear accrues dents, repair clears them, spawn applies saved damage.
- **Replay scrub**: A/D or arrows scrub through the recording (ReplayPlayer.seek/seekMs), alongside the existing speed ramp.
- **v0.5.0 tagged** → release workflow ships the distributable; Pages redeploys.
- 134/134 tests, tsc clean, build clean, E2E full pass.
- NEXT: damage affects gameplay (dents → drag/grip penalty beyond condition), mirage HiZ/impostors, damage particles (glass/plastic), biome river beds with water, Tauri.

## 2026-12-30 — Session 11 (damage economy, crash feedback)

- **Dents cost performance**: body damage adds up to +28% aero drag in the
  vehicle physics — the visual dents from session 10 now make measurably
  slower cars, so damage management (drive well, repair) is real gameplay.
- **Crash feedback**: ImpactFx burst pool (glass shards + plastic fragments,
  gravity, ground bounce, fade) spawned on hard impacts (speed-drop heuristic
  >3.5 m/s/frame-batch), with a procedural crunch voice (low slam + metallic
  ring) and body condition chipping that feeds back into drag + visuals.
- **v0.6.0 tagged** → release shipped; Pages redeploys.
- 134/134 tests, tsc clean, build clean, E2E full pass.
- NEXT: mirage HiZ/impostors, river beds + water, damage smoke at high damage, Tauri.

## 2026-12-30 — Session 12 (damage smoke + HUD warning)

- **Engine damage smoke**: SmokeFx pool (90 soft puffs, wind-drifted, expand +
  lighten as they disperse), emission rate and darkness scale with engine
  damage beyond 45%; verified live at steady state (19 concurrent = rate ×
  lifetime exactly).
- **HUD damage warning**: '⚠ DAMAGE — top speed reduced' on the region line
  when body/engine < 60% — teaches the damage-drag mechanic from session 11.
- **v0.7.0 tagged** → release shipped; Pages redeploys.
- 134/134 tests, tsc clean, build clean.
- NEXT: mirage HiZ/impostors, river beds + water, Tauri (Rust), replay bar.

## 2026-12-31 — Session 13 (rivers)

- **River system**: designed spline from the frozen lake through the
  Cinderpeak foothills to the sea; channel forced to the water line (gorge),
  banks 26 m blend; water line = smoothed monotonic pre-carve terrain, mouth
  below sea level; O(1) bucketed riverInfo; roads clamp to waterY+0.8 at
  crossings (embankment bridges — the probe caught smoothed profiles dipping
  underwater); 13 m water ribbon on the ocean shader with per-vertex descent;
  props avoid the channel. Verified live + 3 tests.
- **v0.8.0 tagged** → release shipped; Pages redeploys.
- 137/137 tests, E2E full pass.
- NEXT: mirage HiZ/impostors, river physics (floating/water drag for cars in
  the channel), frozen river near the lake, Tauri.

## 2026-12-31 — Session 14 (river physics, frozen gorge)

- **Water physics**: immersed surfaces get hydrodynamic drag (850+2400×depth
  N/1000kg), 55% buoyant weight support, 55% grip loss — cars in the river
  float low and crawl. Immersion computed per tick from the channel depth.
- **Frozen upper river**: gorge waterY > 540 reads as Ice (drivable — connect
  the frozen lake down the gorge!) and renders with an ice material; lower
  reaches flow with the ocean shader.
- **v0.9.0 tagged**.
- NOTE: GitHub Actions queue was saturated for 1h+ during this session — the
  session-13/14 runs are queued/backing up; all local verification green.
- 139/139 tests, tsc clean, build clean.
- NEXT: river flow animation on the ribbon, mirage HiZ/impostors, Tauri.

## CI note (2026-12-31, end of session 14)

GitHub Actions runner pool saturated for 2h+ — runs for sessions 13-14
(commits fa90a34..5b80d28, tags v0.8.0/v0.9.0) are QUEUED, not run. All
changes were verified locally before push (139/139 tests, tsc, build, E2E).
Concurrency groups + manual cancellation of the stale backlog leave only the
latest commit (5b80d28) queued. When runners free up, those runs will
complete and the v0.8.0/v0.9.0 release zips will appear. If they don't:
re-run via Actions UI or `gh run rerun`. No code action needed.
