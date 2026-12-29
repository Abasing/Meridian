# MERIDIAN

**Open Roads. Open Skies. One World.**

An original single-player, offline-first open-world motorsport RPG built in **Unreal Engine 5.9**.

Three interconnected careers share one world, one economy, one save:

1. **GROUND** — racing, drifting, rallying (including snow rally), hill climbs, vehicle engineering and tuning.
2. **AIR** — real flight model (lift/drag/stall), aircraft from trainers to jets, precision flying and aerobatics.
3. **EXPEDITION** — exploration, discoveries, survival driving, recovery contracts, a discovery journal.

No accounts. No servers. No microtransactions. All progression persists locally.

## Status

Project is **in active development**. See [docs/PROGRESS.md](docs/PROGRESS.md) for the living changelog and [docs/CONTEXT.md](docs/CONTEXT.md) — the engineering context document that lets any developer (or future session) resume work instantly.

## Engine & requirements (exact prerequisites)

Building this project requires the following, which must be present on the build machine:

| Prerequisite | Version / spec |
|---|---|
| Unreal Engine | **5.9.x** (Epic Games Launcher or Developer Portal, "Official" binary build) |
| OS | Windows 10/11 x64 (DX12) — macOS/Linux source builds possible but untested here |
| Visual Studio | 2022 17.8+ with "Game development with C++" workload (MSVC v143, Windows SDK 10) |
| RAM | 16 GB minimum, 32 GB recommended |
| Disk | ~60 GB for engine + editor, plus project space |
| GPU (editor) | DirectX 12 capable, 8 GB VRAM recommended for Nanite/Lumen |

**Why this list exists:** the original development sandbox (2 vCPU / 8 GB RAM / 7.7 GB free disk, Debian Linux, no GPU) cannot install or run UE 5.9. Development strategy therefore is:

- **Engine-independent simulation kernel** (`Source/Meridian/Core/`) — plain C++17, no UE headers. Compiles and runs tests anywhere with g++. This is where tire models, rotary engine simulation, aerodynamic force computation, economy, careers, saves and content data live.
- **UE-side integration layer** (`Source/Meridian/`) — actors, Chaos vehicle & aircraft integration, SaveGame, input, UI. Compiles with UnrealBuildTool once UE 5.9 is installed.
- **CI**: `core-tests` runs on every push on plain ubuntu runners (passing now). `windows-build` builds the packaged game on any runner with UE 5.9 (self-hosted or with `UE_PATH` provided).

## Build

```bash
# 1) Core simulation kernel + tests (no engine needed)
make test        # builds tests with g++ and runs them

# 2) Full game (requires UE 5.9 installed)
#    Windows: right-click Meridian.uproject -> Generate Visual Studio project files,
#    open Meridian.sln, build Development Editor, or:
"C:\Program Files\Epic Games\UE_5.9\Engine\Build\BatchFiles\Build.bat" MeridianEditor Win64 Development -project="Meridian.uproject"
```

## Repo layout

```
Meridian.uproject          UE 5.9 project descriptor
Config/                    Engine/game/input/scalability configuration
Source/Meridian/           UE game module (actors, Chaos integration, save, input)
Source/Meridian/Core/      Engine-independent simulation kernel (pure C++17, tested)
docs/                      CONTEXT (recovery doc), DESIGN, ROADMAP, PROGRESS, BUILDING
.github/workflows/         core-tests.yml (runs now), windows-build.yml (UE build)
Content/                   UE assets (created in editor once engine is available)
```

## License

Original code and original game identity by this project. Third-party assets must be properly licensed before inclusion (see docs/BUILDING.md asset policy).
