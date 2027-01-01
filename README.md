# MERIDIAN

**Open Roads. Open Skies. One World.**

An original single-player, offline-first open-world motorsport RPG built with **Three.js + TypeScript**.

**Play now: [abasing.github.io/Meridian](https://abasing.github.io/Meridian/)** — or from [Releases](https://github.com/Abasing/Meridian/releases):
- `meridian-offline.html` — **download and double-click it**. The whole game is
  in that one file (runs from `file://`, no server needed).
- `meridian-web-*.zip` — unzip and serve the folder (`npx serve` or any static
  host) for the most robust save storage.

Three interconnected careers share one world, one economy, one save:

1. **GROUND** — racing, drifting, rallying (including snow rally), hill climbs, drag, vehicle engineering and tuning.
2. **AIR** — real flight model (lift/drag/AoA/stall/ground effect), aircraft from trainers to jets, precision flying and aerobatics.
3. **EXPEDITION** — exploration, discoveries, recovery contracts, a discovery journal, specialized equipment.

No accounts. No servers. No microtransactions. No internet required at runtime. All progression persists locally (IndexedDB).

**Controls:** WASD drive · SPACE handbrake · C camera · R reset · X exit/board car · T replay last 45s · P photo mode (ENTER captures) · F3 perf HUD · ESC menu. Flying: W/S throttle, arrows pitch, A/D roll, Q/E rudder, G gear, B brakes, X land-and-exit.

## Technology (locked by directive)

| Layer | Choice |
|---|---|
| Rendering | **Three.js** (WebGL2 baseline, WebGPU optional where supported) |
| Language | **TypeScript** (strict) |
| Build | **Vite** (dev + production, offline-capable PWA output) |
| Physics | **Rapier 3D** or **Jolt** — chosen via measured benchmark (see `docs/OPEN_SOURCE_RESEARCH.md`) |
| Audio | Web Audio API (synthesized engine/aircraft/environment audio) |
| Saves | IndexedDB (versioned, transactional, rotating backups, migrations) |
| Assets | Procedural generation + GLTF/GLB (meshoptimizer/Draco/KTX2 pipeline where used) |

Full research record with source-level inspection notes: [docs/OPEN_SOURCE_RESEARCH.md](docs/OPEN_SOURCE_RESEARCH.md).
Engineering context & session recovery: [docs/CONTEXT.md](docs/CONTEXT.md).

## Status

In active development. Changelog: [docs/PROGRESS.md](docs/PROGRESS.md).

## Development

```bash
npm install
npm run dev        # vite dev server
npm test           # vitest unit tests (sim, economy, save, physics math)
npm run build      # typecheck + production build (dist/)
npm run bench:physics   # headless Rapier vs Jolt vehicle benchmark
```

## Repo layout

```
src/sim/        simulation core (vehicle dynamics, engine, surfaces, weather, economy, careers, save) — engine-agnostic, unit-tested
src/world/      procedural world: terrain streaming, roads, biomes, props
src/render/     Three.js rendering: terrain, water, sky, particles, shadows, post
src/game/       game orchestration: careers, events, input, cameras, UI, audio
scripts/        headless benchmarks (physics comparison) and tooling
docs/           research record, engineering context, roadmap, progress
.github/        CI: lint+tests+build, artifact packaging
```

## License

Original code and original game identity by this project. Third-party open-source components are tracked with licenses in `docs/OPEN_SOURCE_RESEARCH.md`.
