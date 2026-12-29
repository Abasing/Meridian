# MERIDIAN — Progress Log (living changelog)

Format: date — session — what changed (newest first). Keep concise. Push with code.

## 2026-12-30 — Session 1

- Directive locked: **Unreal Engine 5.9**, C++ gameplay + Blueprint composition, no custom engine/renderer/physics. Rust/wgpu plan explicitly rejected by user.
- Environment inspected. UE 5.9 NOT installable in sandbox (2 CPU / 8 GB RAM / 7.7 GB disk / no GPU / no sudo). Exact prerequisites documented in README + CONTEXT §3.
- Strategy adopted: engine-independent `Source/Meridian/Core/` kernel (pure C++17, compiled+tested here with g++) + UE integration layer compiled when engine available. Core feeds Chaos (aero forces), tuning, AI speed profiles, economy, careers, saves.
- Repo created: github.com/Abasing/Meridian. Context/README/progress docs in.
- NEXT: core kernel modules + tests green → world content data → UE-side source files → configs → CI.
