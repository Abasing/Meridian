# MERIDIAN — Progress Log (living changelog)

Newest first. Keep concise. Push with code.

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
