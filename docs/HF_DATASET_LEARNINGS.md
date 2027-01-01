# HF Dataset Learnings (applied to MERIDIAN)

Sources (all MIT — verified LICENSE files before use):
- ccore/ThreeJS-3D-Scenes-v2 — 3,445 scenes, chain-of-thought + aligned screenshots
- ccore/ThreeJS-3D-Scenes — 4,146 scenes
- ccore/ThreeJS-3D-GLB-Assets — 3,918 procedural assets w/ GLB (vehicle GLBs not present on main)
- liumindmind/Fable-Kawaii-3D-ThreeJS — 9.38k stylized dioramas
- agagasf123123/threejs-gamecode-instruct-v3-ultra — 52.2k game-code rows (sampled)

## Statistical pattern analysis (511 curated scenes, shard train-00000)

| Technique | Adoption | MERIDIAN before | MERIDIAN now |
|---|---|---|---|
| renderer.setPixelRatio | 100% | ✓ | ✓ |
| DirectionalLight + HemisphereLight pair | 99% | ✓ | ✓ (sun follows player) |
| shadowMap.enabled + PCFSoftShadowMap | 99% | ✓ | ✓ |
| castShadow / receiveShadow discipline | 99% | partial | ✓ |
| explicit roughness + metalness | 99% | ✓ | ✓ |
| ACESFilmicToneMapping | 95% | ✓ | ✓ |
| Fog | 94% | ✓ | ✓ |
| antialias:true | 98% | ✓ | ✓ |
| MeshPhysicalMaterial (clearcoat) | 11% | flagship only | flagship only |
| emissive accents | 55% | ✓ windows/lights | ✓ |

## The three fixes that mattered (from screenshot comparison)

1. **Vertex colors are LINEAR data.** Our palette was sRGB-intent values written
   straight into the color attribute → every surface rendered ~2 stops too
   bright and washed out. Fix: pow(2.2) conversion when writing vertex colors.
   (screenshot: plaza went from near-white to proper mid-gray)
2. **scene.environment from PMREM** — 99% of quality scenes get PBR from an
   environment; our vehicles had metalness with zero reflections. Fix:
   PMREMGenerator.fromScene on a tiny gradient sky + sun disc, refreshed with
   time-of-day; terrain keeps envMapIntensity 0.18 so the ground stays
   sun-lit while vehicles get reflections (scene.environmentIntensity 0.45).
3. **Micro-detail scatter** — reference lawns read "alive" from thousands of
   tufts/flowers/pebbles. Added instanced grass tufts (3-cone clumps) +
   flowers on temperate/coast/forest surfaces near the player (refresh on
   movement; roads/city excluded).

Also applied: saturated terrain palette (dark asphalt, rich grass/sand),
shadow frustum follows the player (shadows exist everywhere), light balance
tuned for the new albedos (sun 2.15 max, hemi 0.5, env 0.45).

## Lesson for future sessions

When hand-writing vertex colors or non-THREE.Color color data, ALWAYS convert
sRGB→linear (pow 2.2 or THREE.Color.setRGB(...,SRGBColorSpace)). Reference
scenes never hit this because they build colors via new THREE.Color(0x...),
which applies color management automatically.

## GLB-Assets finding (session 20)

ccore/ThreeJS-3D-GLB-Assets contains NO .glb binaries on main — the "GLB
export" is assistant-generated Three.js code (HTML + GLTFExporter snippets)
that models fantasy/RPG props (goblins, dragons, potions, carts). No vehicles.
Value: study the modeling code (symmetry mirroring, primitive-stacking with
bevels, vertex-color palettes) as reference for our flagship mesh. The ready
meshes live elsewhere (mint.gg CC0 jets — provenance check per model).

## Weathering colorSpace (session 20)

CanvasTexture used as an albedo overlay (`map`) must set
`colorSpace = SRGBColorSpace` — the default NoColorSpace made the weathering
overlay darken under ACES color management. Roughness maps stay linear
(default) — correct as-is.
