# MERIDIAN — Progress Log (living changelog)

Newest first. Keep concise. Push with code.

## 2026-12-30 — Session 1

- **Directive history**: v1 original game spec → v2 UE 5.9 → **v3 (current): Three.js + TypeScript + Vite + Rapier/Jolt + IndexedDB + Web Audio.** Feature spec unchanged.
- Pivoted repo to JS stack: UE files removed from working tree (preserved in git history @ 15b6e16). C++ core (Types/Math/Surface) will be ported to `src/sim/` TS modules.
- Toolchain verified: Node 24, npm 11, bun 1.3.14.
- Research agents launched (source-level inspection of vehicle physics repos, world/water/snow repos, library ecosystem) → will feed docs/OPEN_SOURCE_RESEARCH.md. No findings recorded until agents actually report.
- NEXT: scaffold + deps; Rapier-vs-Jolt headless vehicle benchmark; sim modules + tests; first driveable vertical slice.
