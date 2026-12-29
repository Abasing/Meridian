# MERIDIAN — Engineering Context (SESSION RECOVERY DOCUMENT)

> **If you are a new session/developer resuming this project: read this file first, then PROGRESS.md.**
> This document is the single source of truth for architecture, decisions and current state.
> Update it every time a decision is made or a milestone is reached. Push immediately after updating.

## 1. What this project is

**MERIDIAN** — single-player, offline, open-world motorsport RPG in **Unreal Engine 5.9**.
Three careers in ONE world + ONE economy + ONE save:

- **GROUND**: circuit/street racing, time trials, drift, rally (incl. snow rally), hill climb, drag, off-road, vehicle engineering/tuning (engine, turbo, transmission, differential, suspension, brakes, tires, aero, weight, cooling).
- **AIR**: real flight model (lift, drag, AoA, stall, control surfaces, ground effect, wind), prop trainers → jets, flight challenges, licenses.
- **EXPEDITION**: exploration reputation, discoveries/journal, recovery & delivery contracts, specialized equipment (winch, fuel, tires), hidden roads/landmarks.

Philosophy: fun at 10 min / 10 h / 100 h. Skill + exploration + engineering progression, no grind walls. Original identity — no copied games/brands.

## 2. Hard engineering decisions (DO NOT RELITIGATE WITHOUT EVIDENCE)

| Decision | Rationale |
|---|---|
| Engine = **Unreal Engine 5.9** (user directive, final) | Nanite/Lumen/VSM/Water/Niagara/Chaos/WorldPartition/MetaSounds/EnhancedInput — use stock systems. NEVER rebuild renderer/physics/animation. |
| C++ for gameplay systems; Blueprint only for composition | User directive. |
| **`Source/Meridian/Core/` = engine-independent C++17 kernel** | Original sandbox cannot run UE (8 GB RAM, 2 CPU, 7.7 GB disk, no GPU). Core code must compile & be tested with plain g++ (works everywhere, incl. CI ubuntu runners). UE module compiles the same sources via UBT. |
| Player vehicle physics = **Chaos Vehicles** (UChaosWheeledVehicleMovementComponent / UVehicleSimulationBase) | Directive: do not replace Chaos. |
| Aircraft = forces computed by Core `AeroModel`, **applied to Chaos rigid body** via `AddForce/AddTorque` on a physics-enabled root component | Directive-compliant custom aero. |
| AI opponents = spline racing-line followers w/ curvature speed profiles from Core | Functional, cheap, robust; Chaos vehicle AI is prohibitively unstable for full grids. |
| Persistence = core-serialized **versioned binary blob** stored inside UE `USaveGame`; transactional write + 3 rotating backups | UE SaveGame handles platform storage; core handles schema/migrations/tests. |
| All assets procedural/original or properly-licensed | No copied IP. Blender for original models once editor available. |
| Rendering features: Lumen (software GI default, HW RT optional), Nanite on, VSM on, TSR; scalability presets Low→Ultra | No hardware-RT requirement (directive §5). |
| Game name: **MERIDIAN**. World: continent of **Vantara** | Original identity. |

**Never**: custom renderer, custom physics engine, Rust/wgpu/Bevy (explicitly rejected by user), network features, microtransactions, loot boxes, online unlocks.

## 3. Exact missing prerequisites (environment report, 2026-12-30)

Dev sandbox cannot run UE 5.9: no engine installed, 7.7 GB free disk (need ~60 GB), 8 GB RAM (need 32 GB), 2 CPU cores, no GPU, Debian Linux without sudo. **Consequence**: UE-side code is written carefully against UE 5.9 APIs but CANNOT be compiled/validated here; it must be compiled on a machine with UE 5.9 (user's Windows PC or GitHub runner with engine access). Core kernel IS compiled and tested here (g++/make, C++17).

Windows CI: `windows-build.yml` builds+packages when a runner has UE 5.9 (set repo variable `UE_PATH` to engine root, or use a self-hosted runner). Epic's official binary distribution requires accepting the EULA via Epic credentials — cannot be automated on public runners without them (documented, not faked).

## 4. Architecture

```
Source/Meridian/Core/        ← PURE C++17, NO UE INCLUDES (tested by make test)
  include/meridian/*.h
  src/*.cpp
  tests/test_runner.cpp      ← tiny test harness, no deps
Source/Meridian/             ← UE game module (Meridian.Build.cs compiles Core too)
Source/Meridian/.../         actors: MeridianVehicle (Chaos), MeridianAircraft (forces→Chaos),
                             MeridianSaveGame, MeridianGameInstance, MeridianCharacter,
                             MeridianGameMode, HUD (Canvas-based first pass, UMG later)
Config/                      DefaultEngine.ini (Lumen/Nanite/VSM/TSR, Chaos substepping),
                             DefaultInput.ini (EnhancedInput), DefaultScalability.ini, DefaultGame.ini
```

### Core kernel modules (state as implemented — update as added)

| Module | Purpose | Notes |
|---|---|---|
| `Types.h` | fixed-point-free math primitives, constants | glam-free; own Vec2/Vec3 minimal |
| `Math.cpp` | splines (Catmull-Rom), curvature, easing, noise | |
| `Surface.h/.cpp` | friction tables (dry/wet asphalt, gravel, dirt, mud, fresh/compacted snow, ice) × tire compounds | snow depth → grip curve |
| `Engine.cpp` | engine sim: torque curve, gearbox, clutch, **rotary engine profile** (high-rev, smooth torque, turbo lag model) | drives AI, audio params, tuning preview |
| `RacingLine.cpp` | spline racing line + curvature-based speed profile (AI target speeds, time-trial validation) | |
| `Aero.cpp` | aircraft aerodynamics: lift/drag/AoA/stall/wind/ground-effect → force+torque request struct | UE applies to Chaos body |
| `Snow.cpp` | snow accumulation/compaction/deformation field (CPU model; UE renders + samples) | persistent tracks |
| `Economy.cpp` | money, prices, sell-back, contract payouts, repair costs | |
| `Careers.cpp` | XP/levels, licenses, reputation, championship state, unlock rules | |
| `Weather.cpp` | weather state machine + transitions (clear/cloudy/rain/fog/storm/snow), wetness/ice/snow depth evolution | |
| `Save.cpp` | versioned save schema, migrations, checksum, transactional write, backup rotation | |
| `Content/World.cpp` | world layout DATA: regions, cities, roads (splines), events, airfields, discoveries, contracts | Vantara continent |
| `Content/Vehicles.cpp` | vehicle catalog DATA (original names/stats/tuning) incl. flagship rotary "Kagayaki RS-9" | |

### UE-side integration points (to compile with engine present)

- `MeridianVehicle` : `AWheeledVehiclePawn` + `UChaosWheeledVehicleMovementComponent` — applies Core tuning params; snow grip via CustomChaosVehicleMaterial/friction scale driven by Core `Surface`.
- `MeridianAircraft` : physics root (SimulatePhysics) + `AddForce/AddTorqueInLocalSpace` from Core `Aero` each tick.
- `MeridianGameInstance` : owns save load/store, career state, weather, events; tickable.
- Input: EnhancedInput actions created in code (no asset dependency).

## 5. Content design (name everything ORIGINAL)

- **World Vantara** (~8×8 km): North = Cinderpeak mountains (snow, frozen lake Vetrost), West = Verdanwood forest + rally stages, East = dune sea Oskaran desert, South = coast (Aldermere bay), Center = capital **Meridian City** (grid streets, industrial docks) + highway ring + airfields: MC Intl (city), Verdanwood Strip (grass), Cinderpeak Alpine (elevation!), Oskaran Sandstrip (abandoned — discovery).
- **Vehicles** (original): *Tern C40* (starter hatch), *Grit K-7* pickup, *Vela GT-S* sports coupe, *Kagayaki RS-9* (flagship rotary, high-detail), *Boreal RS* rally AWD, *Titan V8* muscle, *Aurelia SC1* supercar, *Nomad 6x6* expedition truck, *Condor H2* helicopter? (keep fixed-wing: *Sparrow 152* trainer, *Kestrel SR* high-perf prop, *Vanguard T-2* jet trainer, *Zenith F/X* fighter).
- **Currency**: Credits (₡). Start ₡7,500 + Tern C40. Pay from events/contracts/discoveries.

## 6. Save schema (v1 fields)

profile: version, name, credits, playtime_s, position+heading, vehicles[](id, upgrades{engine,turbo,trans,diff,susp,brakes,tires,aero,weight,cooling}, condition{engine,susp,tires,body}, odometer, paint), aircraft[], active_vehicle, licenses{ground,drift,rally,air_private,air_commercial}, xp{ground,air,expedition}, reputation{racer,pilot,explorer}, championships{series_id→stage}, events_completed{id→best_time/best_pos}, discoveries[id], journal entries, equipment{winch,fuel_tank,tires}, settings, weather+world time, snow state seed.
Migration policy: v1+ additive; migrate_x_to_y() chain; unknown fields preserved via binary length-prefixed records.

## 7. Workflow rules for every session

1. **PUSH after every meaningful chunk.** Sandbox may recycle anytime.
2. Run `make test` before every push. CI must stay green.
3. Update PROGRESS.md (changelog) + this CONTEXT.md (state & decisions) in the same commit as code.
4. UE-side code must compile-blind-safe: only stable UE 5.x APIs, no exotic plugins; mark any uncertain API with `// VERIFY(UE5.9)` comment so the engine-side compile pass can sweep them.
5. Never commit secrets (GitHub token is in `/home/z/.ghtoken` OUTSIDE the repo; never inside).
6. Commit attribution: end messages with `Co-Authored-By: Z CLI <noreply@z.ai>`.

## 8. GitHub

- Repo: https://github.com/Abasing/Meridian (public)
- Branch: `main`
- CI: core-tests.yml (green gate), windows-build.yml (needs UE-capable runner; workflow_dispatch + on main push, skips gracefully without engine with clear log message)
- Release: windows-build produces distributable zip artifact when engine present.

## 9. Next steps (maintained — strike through when done, add new)

1. [x] Repo + docs + context recovery doc
2. [ ] Core kernel: math/splines/surfaces → engine/racingline → economy/careers/save + tests green
3. [ ] World content data (Vantara: roads/events/airfields/discoveries) in Core
4. [ ] UE-side source files (vehicle/aircraft/save/gameinstance/input/game mode) written
5. [ ] Config files (engine/input/scalability) complete
6. [ ] CI green on core; windows-build scaffold validated (dry-run logic)
7. [ ] Once UE available: compile sweep of `// VERIFY(UE5.9)` markers, editor content pass (map, materials, Niagara), first playable vertical slice
