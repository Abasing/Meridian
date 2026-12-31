# MERIDIAN — Engineering Context (SESSION RECOVERY DOCUMENT)

> **If you are a new session/developer resuming this project: read this first, then PROGRESS.md.**
> This document is the single source of truth for architecture, decisions, and current state.
> Update it every time a decision is made or a milestone is reached. Push immediately after updating.

## 1. What this project is

**MERIDIAN** — single-player, offline, open-world motorsport RPG built with **Three.js + TypeScript + Vite**.
Three careers in ONE world + ONE economy + ONE save:

- **GROUND**: circuit/street racing, time trials, drift, rally (incl. snow rally), hill climb, drag, off-road, vehicle engineering/tuning.
- **AIR**: real flight model (lift, drag, AoA, stall, control surfaces, ground effect, wind), prop trainers → jets, flight challenges, licenses.
- **EXPEDITION**: exploration reputation, discoveries/journal, recovery & delivery contracts, specialized equipment (winch, fuel, tires), hidden roads/landmarks.

Philosophy: fun at 10 min / 10 h / 100 h. Skill + exploration + engineering progression, no grind walls. Original identity — no copied games/brands.

## 2. Directive history (technology decisions — DO NOT RELITIGATE)

1. Original spec: open-world motorsport RPG, offline, three careers (authoritative for FEATURES).
2. Directive v2: Unreal Engine 5.9, C++ — **superseded**.
3. Directive v3 (CURRENT, final): **Three.js + TypeScript + Vite; Rapier or Jolt (benchmark decides); WebGL2 baseline; IndexedDB; Web Audio; Blender/GLTF assets. No UE/Unity/Rust engine/custom physics/rendering. Maximum reuse of established open source; research-first (≥25 projects inspected, record in docs/OPEN_SOURCE_RESEARCH.md); measured Rapier-vs-Jolt comparison in a working vehicle prototype.**
   - Feature requirements from the original spec remain fully authoritative.
   - Preserve RX-7-class flagship target ~223k triangles where justified (LOD'd), plus LOD/compression/instancing.
   - GTX-1070-class GPU must have a viable configuration. No hardware RT assumed.
   - Offline PWA + optional Tauri packaging. No mandatory native toolchain.
   - A C++ core (Types/Math/Surface) was written pre-pivot; its algorithms were ported to `src/sim/` TS modules. UE files removed from working tree (recoverable in git history, commit 15b6e16).

## 3. Environment report (2026-12-30)

- Node v24.24.0, npm 11.21.3, bun 1.3.14 — full JS toolchain present.
- Sandbox: 2 CPU, 8 GB RAM, ~7.7 GB disk, NO GPU, Debian 13. Consequences:
  - Vite builds and vitest run fine.
  - **No local WebGL rendering** — visual verification via headless-browser screenshots (SwiftShader) where possible, else CI.
  - GitHub Actions CI: node jobs run tests/build; artifact = built `dist/` zip. Optional Playwright headless job.
- Repo: https://github.com/Abasing/Meridian (public, branch main). GitHub token lives OUTSIDE the repo at /home/z/.ghtoken (never commit).

## 4. Architecture (Three.js stack)

```
src/
  main.ts            bootstraps renderer, world, game loop (fixed-timestep sim + interpolated render)
  sim/               ENGINE-AGNOSTIC simulation core (no three imports; vitest-tested)
    math.ts          Vec2/Vec3, spline (arc-length Catmull-Rom), noise/fbm, curve lookup
    surface.ts       friction model: surface × tire compound × wetness × snow depth/freshness × temperature
    vehicle.ts       vehicle tuning data structures + semi-implicit integration helpers, telemetry types
    engine.ts        torque curves, gearbox, clutch, turbo spool/lag, rotary profile, cooling/wear
    aero.ts          aircraft forces (lift/drag/stall/ground effect/thrust) consumed by physics backend
    snow.ts          snow accumulation/compaction/deformation field (persistent tracks, world-space)
    weather.ts       weather state machine + wind/gusts + temperature model
    economy.ts       prices, payouts, repair costs, sell-back
    careers.ts       XP, licenses, reputation, unlocks, championships
    save.ts          profile schema + migrations + IndexedDB transactional writes + 3 rotating backups + checksum
    worldgen.ts      deterministic world layout: regions, roads (splines), cities, airfields, discoveries, events, contracts
    ai.ts            racing-line speed profiles, traffic AI logic (pure; physics binding elsewhere)
  physics/           Rapier/Jolt binding: vehicle raycast suspension + tire model, aircraft rigid body
  world/             terrain chunk streaming (LOD), roads meshes, vegetation instancing, city blocks, props
  render/            three setup: renderer, sky/atmosphere, CSM shadows, water, particles, post stack, LOD hooks
  ui/                HUD + menus (DOM/Canvas overlay; premium dark minimal)
  audio/             Web Audio synth: engine (RPM/load/turbo), tire, wind, surfaces, aircraft, ambience
  game/              game state machine, careers orchestration, events, input, cameras, save orchestration
scripts/             physics benchmark (rapier vs jolt), asset tooling
tests/               vitest unit tests mirroring sim modules
```

Key mandates honored:
- **Fixed-timestep simulation** (e.g., 120 Hz physics substeps) with interpolation for rendering.
- **Raycast vehicle** on physics-backend rigid body: 4 suspension rays (spring/damper/anti-roll), slip-ratio/slip-angle tire forces, engine+gearbox+diff torque split, downforce/drag; surface-dependent grip from `sim/surface.ts`.
- **Aircraft**: aerodynamic forces applied to rigid body via backend; distinct aircraft params; stall + ground effect + wind/gusts from `sim/weather.ts`.
- **Terrain**: chunked, LOD'd, deterministic (`worldgen.ts` seeds); roads are designed splines (not pure noise); terrain physics collision synchronized with render chunks.
- **Snow**: hybrid — low-res persistent world-space deformation field (`sim/snow.ts`) feeds physics grip + GPU visual displacement; tire tracks persist; ice/packed/fresh differ mechanically and visually.
- **Water**: selective planar reflections + SSR where justified; frozen lakes drivable (physics surface = ice).
- **Saves**: IndexedDB, transactional, versioned, 3 backup generations, migrations, corruption recovery, autosave.
- **Performance**: instancing, three-mesh-bvh for queries, LOD, object pooling, adaptive quality; benchmark scene tracked in `scripts/`.

## 5. Content design (all ORIGINAL names)

- **World: continent of Vantara** (~8×8 km, deterministic from seed):
  - Center: **Meridian City** (grid streets, industrial docks, race circuit) at (0,0).
  - Highway ring (~2 km radius) + coast road south (Aldermere Bay), desert east (**Oskaran Dunes**), forest west (**Verdanwood**), mountains north (**Cinderpeak**, frozen lake **Vetrost**, switchback pass).
  - Airfields: Meridian Intl (paved, city), Verdanwood Strip (grass), Cinderpeak Alpine (high elevation, short), Oskaran Sandstrip (abandoned — expedition discovery).
  - ~24 named discoveries, ~12 contracts, ~20 events across 3 careers.
- **Vehicles** (original): Tern C40 (starter hatch) ₡0 (given), Grit K-7 pickup, Vela GT-S, Boreal RS (rally AWD), Titan V8 muscle, **Kagayaki RS-9** (flagship rotary sports car, ~223k-tri high-detail LOD0), Aurelia SC1 supercar, Nomad 6x6 expedition truck.
- **Aircraft**: Sparrow 152 (trainer), Kestrel SR (high-perf prop), Vanguard T-2 (jet trainer), Zenith F/X (fighter).
- **Currency**: Credits (₡). Start ₡7,500.

## 6. Save schema (v1)

profile: { version, name, credits, playtimeS, pos, heading, vehicles: [{ id, upgrades{engine,turbo,trans,diff,susp,brakes,tires,aero,weight,cooling}, condition{engine,susp,tires,body}, odometerKm, paint }], aircraft: [{ id, condition, hours }], activeVehicle, licenses{...}, xp{ground,air,expedition}, reputation{racer,pilot,explorer}, championships{seriesId→stage}, records{eventId→{bestTimeMs,bestPos}}, discoveries[], photos[], equipment{winch,fuelTank,tires,tools}, achievements[], worldTimeH, properties[], rentBank } (v1 additive migrations; deepMerge over freshProfile fills new fields on old saves).
Migrations: additive; `migrateN_to_N1` chain; unknown fields preserved. Integrity: FNV-1a checksum over canonical JSON string. IDB stores: `meridian` → `saves` (keys `profile:current`, `profile:backup1..3`), `settings`, `records`.

## 7. Session workflow rules

1. **PUSH after every meaningful chunk** — sandbox may recycle anytime.
2. `npm test` green before every push; keep CI green.
3. Update PROGRESS.md + this file in the same commit as the code they describe.
4. Never commit secrets. Never claim a feature works without a test/executable verification path.
5. Research honesty: only record inspections that actually happened (agent or self), in OPEN_SOURCE_RESEARCH.md.
6. Commit attribution: end messages with `Co-Authored-By: Z CLI <noreply@z.ai>`.

## 8. Current state & next steps (strike through when done)

0. [x] SESSION 17 DONE (world life + perf + desktop): wildlife (bird flocks w/ scatter+regroup, fleeing deer/hares — city biome excluded), civilian air traffic (AI planes loop takeoff→cruise→approach→land on the airfield network), formation flight event (Sunbreak Formation, jet-gated, band scoring ×streak), properties (5 buyable facilities w/ repair discounts + visit-collected rent + physical buildings + map fast travel), save management screen (export/import/restore/wipe, checksum-validated), **HiZ occlusion culling** (160×90 RGBADepthPacking pre-pass → CPU min-mip pyramid → conservative chunk culling, verified 5-11 chunks culled, E2E-locked), far-city building impostors (107 billboards beyond 1250m, night windows follow), property world structures, bird chirps, 3 new achievements. 201/201 tests; Tauri desktop workflow added (builds on CI — sandbox has no Rust).

1. [x] Repo + context doc; stack pivot committed
2. [ ] OPEN_SOURCE_RESEARCH.md from real inspections (3 agents running: vehicle physics repos, world/water/snow repos, library ecosystem)
3. [ ] npm scaffold + deps pinned + lockfile
4. [x] Physics benchmark → **Rapier chosen** (docs/OPEN_SOURCE_RESEARCH.md has measured comparison + Jolt pitfalls)
5. [x] sim/ modules ported + unit tests (math, surface, engine, snow, weather + worldgen); 45/45 green
6. [x] Vehicle physics in-game (raycast suspension + tire model) → driveable, tested
7. [x] World: terrain streaming + roads + city + sky/day-night
8. [x] World: terrain streaming + roads + sky/day-night (city/forest/mountain/desert/coast; 14 roads; airfields flattened)
9. [ ] Props (trees, buildings, city blocks), careers/events/economy UI (garage, mission board, map)
10. [x] Water (ocean+ice lake) + weather visuals + props + city; audio synthesis (engine/tire/wind/aircraft)
11. [x] AIRCRAFT flyable: aero + 4-aircraft catalog + hangar + flight HUD + flight tests (ground roll→rotate→climb→gusts)
12. [x] Snow systems wired end-to-end: SnowField grip + wheel compaction + blizzard accumulation + persistent track ribbons; VERIFIED driving Cinderpeak (fresh 1.00→0.00 in wheel path)
13. [x] Expedition contracts (delivery/recovery/photo + objective HUD), flight challenges (gate runs + precision landing + scoring) — payouts into shared economy
14. [x] SESSION 3 DONE: (a) ~~volumetric clouds~~ RENDERED (own raymarched slab; procedural-terrains clouds not standalone-importable — see research doc); (c) ~~settings + quality presets + benchmark HUD~~ LIVE+verified; (d) ~~AI traffic + parked cars~~ LIVE (fleet cap 24 verified); (f) ~~drift scoring~~ LIVE (freeroam records persist; drift EVENTS still need worldgen defs + UI); (g) ~~flagship ~223k-tri mesh~~ 219,464 tris LOD0 + LODs, verified; (h) ~~PWA~~ done (manifest+SW+icons; Tauri still open)
15. [ ] NEXT SESSION PRIORITIES: (a) mirage-engine HiZ occlusion + impostors (MIT leaf modules); (b) replay system; (c) Tauri packaging (needs Rust toolchain); (d) real-GPU perf sweep (SwiftShader is 10× slow-mo; benchmark HUD is the tool); (e) on-foot audio (footsteps) + character IK when assets exist; (f) photo-mode capture-to-journal (save shots as journal entries)
16. [x] SESSION 15 DONE: river flow animation (advected ripples+foam), tree impostors (near/far split verified 238/2362 — far treeline 1 draw call); research: mirage HiZ adoption is next perf item
18. [x] SESSION 16 DONE (career completion): championship series (3, with purses), achievements (15, evaluated+toasted), paint shop (₡800 respray, live mesh refresh), expedition equipment (winch H-key, AT tires +12% offroad grip, tools -20% repairs, tank -30% haul penalty). E2E PASS; 148/148.
17. [ ] Tauri packaging still open (needs Rust toolchain in sandbox — not installable here); real-GPU perf sweep still open
16. [x] SESSION 4 DONE: on-foot character (exit/board loop verified), drift EVENTS, player+wingman aircraft weathering, flight input ramping, GLSL3 cloud path (capability check), desert wadis erosion, traffic yields to player, photo mode
17. [x] Wingman flyby (session 2); erosion live (sessions 2-4: Cinderpeak, Verdanwood, Oskaran); PWA SW cache-first→network-first nav lesson recorded
18. [ ] KNOWN ISSUES to sweep: (a) trimesh colliders double static-body memory; (b) road ribbons float at LOD boundaries on steep slopes (visual); (c) clouds on SwiftShader stay icicle-ish at 40 steps (GLSL1 path) — real GPUs get the GLSL3 path; (d) contracts/discoveries check car position while on foot (near-parked-car only); (e) ambient traffic ignores collisions with the moving player car (yield only)
15. [ ] Wingman flyby: audio verified structurally; on real hardware listen-check the Doppler ramp; weathering maps applied to wingman + player aircraft
16. [ ] Erosion live (valleys −45m); consider erosion for the forest hills + desert rock formations later
15. [ ] VERIFY-sweep on real GPU: fps at 60 on GTX-1070-class; SwiftShader testing is ~10x slow-motion (all browser E2E ran in slow-mo)
14. [ ] KNOWN ISSUES to sweep: (a) trimesh colliders double the static-body memory — watch perf; (b) road ribbons still can float at LOD boundaries on steep slopes (visual only); (c) AI opponents need spec variety; (d) flight input needs smooth analog ramping
13. [ ] NEXT SESSION PRIORITIES: (a) snow visual displacement + tire tracks rendering; (b) flight challenge sessions (ring gates, precision landing) + air XP; (c) delivery/recovery contract gameplay; (d) drift + hillclimb scoring; (e) settings screen + quality presets; (f) distributable packaging
