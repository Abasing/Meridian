# MERIDIAN — Progress Log (living changelog)

Newest first. Keep concise. Push with code.

## 2026-12-30 — Session 1

- **Vertical slice 1+2 pushed**: driveable car (Rapier raycast vehicle + custom drivetrain/surface grip), streamed 8×8 km world (Vantara: 14 designed roads incl. mountain pass w/ switchbacks, ring highway, city, 4 rally stages; 4 airfields; 20 discoveries; 10 events; 7 contracts), terrain chunks w/ LOD + Rapier heightfields (staged swap), road ribbons, day/night sky.
- **45/45 tests green** incl. real Rapier physics tests in CI. Worldgen sanity tested (lake elevation, road flattening, surface reporting, determinism).
- Key bugs fixed by tests: Rng.next() `x^=x` zeroing; quaternion forward vector; **Rapier addForce persists across steps** (accumulated forces wrecked sim after reset) → applyImpulse; anti-roll positive feedback → roll-rate damping; black-ice blend; road sample spacing vs width (segment refinement).
- **Directive history**: v1 original game spec → v2 UE 5.9 → **v3 (current): Three.js + TypeScript + Vite + Rapier/Jolt + IndexedDB + Web Audio.** Feature spec unchanged.
- Pivoted repo to JS stack: UE files removed from working tree (preserved in git history @ 15b6e16). C++ core (Types/Math/Surface) will be ported to `src/sim/` TS modules.
- Toolchain verified: Node 24, npm 11, bun 1.3.14.
- Research agents launched (source-level inspection of vehicle physics repos, world/water/snow repos, library ecosystem) → will feed docs/OPEN_SOURCE_RESEARCH.md. No findings recorded until agents actually report.
- NEXT: scaffold + deps; Rapier-vs-Jolt headless vehicle benchmark; sim modules + tests; first driveable vertical slice.
