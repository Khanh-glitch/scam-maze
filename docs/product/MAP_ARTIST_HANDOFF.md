# Saigon Map Artist Handoff

Updated: 2026-11-28. This is the entry point for a new map artist or environment-art contributor. It describes the current runtime, source-of-truth files, asset locations, and safe change boundaries. It does not replace the code or the linked technical specifications.

## Start here

| Read / open | Purpose |
|---|---|
| [`CITY_MAP_HANDOFF.md`](CITY_MAP_HANDOFF.md) | Current `/saigon` integration, runtime architecture, known geometry issue and validation state. |
| [`ART_BAR_SAIGON_2026.md`](ART_BAR_SAIGON_2026.md) | Art direction and visual quality bar. |
| [`CITY_MAP.md`](CITY_MAP.md) | Procedural city plan, audit metrics, generated reference views. Its audit/preview notes may describe the legacy viewer; use `CITY_MAP_HANDOFF.md` for the integrated runtime. |
| [`docs/product/audit/`](audit/) | Generated plans, metrics, and selected visual references. These are documentation/evidence, not runtime assets. |

## Which map is which?

| Route / layer | What it shows | Main source |
|---|---|---|
| `/saigon` (default) | Integrated Sài Gòn: the existing hand-authored world, the attached original neighborhood, and procedurally generated city blocks, using the existing open-world engine. | `apps/game/src/features/citymap/SaigonEnginePage.tsx` |
| `/saigon?engine=0` | Legacy/standalone city viewer kept for comparison and diagnostics; it is not the default integrated runtime. | `apps/game/src/features/citymap/CityPage.tsx` |
| `/testbus` | Existing hand-authored Sài Gòn prototype and Route 06 world. This is the baseline for its map geometry and engine behavior. | `apps/game/src/features/testbus/openworld/` |
| `/khupho` | The original small playable neighborhood, also attached inside `/saigon`. | `apps/game/src/features/khupho/` |

Use `/saigon?debug=1` for the integrated preview and its diagnostics. Do not judge the current map from `/saigon?engine=0` or `/testbus` alone.

## Exact source and ownership map

### 1. Integrated city and procedural geometry

Folder: `apps/game/src/features/citymap/`

| File | Responsibility |
|---|---|
| `SaigonEnginePage.tsx` | Entry/composition for the integrated `/saigon` page. Creates the existing engine, generates the city, attaches the original neighborhood, and connects city traffic/pedestrians. Do not create a second renderer or traffic loop here. |
| `cityPlan.ts` | Typed plan data: seed, frame, districts, streets, anchors/landmarks and layout parameters. Change for procedural planning/data, not detailed hand-built meshes. |
| `cityGen.ts` | Deterministic procedural lots, buildings, streets, props, walk grid and metrics. Placement/clearance rules live here. |
| `cityMesh.ts` | Procedural 3D parts for buildings, asphalt, sidewalks, medians, trees and props. Change when generated geometry is wrong. |
| `cityLayer.ts` | Creates and updates scene meshes/materials, instancing, spatial chunks, culling and LOD. It is a render integration layer, not the map plan. |
| `coreWorld.ts` | Embeds the original playable neighborhood using its existing builders; positions its wrapper and handles lifecycle. |
| `coreWorldFootprints.ts` | Converts the original neighborhood lot plan into world-space footprints used for clearance. Keep in sync with `streetPlan.ts`. |
| `roadSpec.ts` | Shared generated-city road widths, imported from the existing open-world road constants. |
| `realWorldFootprint.ts` | Imports the protected walkable footprints from `openWorldBounds.json` and defines clearance margins. |
| `realWorld.ts` | Older/standalone adapter for the existing world, used by legacy city-viewer paths; the default integrated page composes the engine directly. |
| `cityTraffic.ts`, `cityPedestrians.ts` | Adapt generated streets/sidewalks to the existing traffic and pedestrian systems. Map art changes should not bypass these systems. |
| `CityPage.tsx` | Legacy/standalone viewer selected with `?engine=0`; keep only for comparison unless an engineer explicitly retires it. |

### 2. Hand-authored Sài Gòn world and engine

Folder: `apps/game/src/features/testbus/openworld/`

| Path | Responsibility |
|---|---|
| `world/OpenWorldEngine.ts` | The existing runtime used by `/testbus` and `/saigon`: renderer, camera, world, collision, streaming and traffic lifecycle. Preserve this architecture. |
| `world/saigonDistricts.ts` | Main hand-authored district geometry, landmarks, props, lights and placed characters. This is the principal code file for changing the existing district map. It is large; edit only the intended district builder/section and run its focused tests. |
| `world/boardingHouse.ts` | Boarding house, apartment/street-front structures and their collision solids. |
| `simulation/street.ts` | Hand-authored Lý Thái Tổ street geometry, curbs, sidewalks, street props and road colliders. |
| `simulation/boarding.ts` | Shared road/curb dimensions and collision primitives. Geometry changes here can affect `/testbus` and traffic; coordinate with an engineer. |
| `world/openWorldBounds.json` | Source data for the nine authored walkable regions. It is gameplay/world-boundary data, not just a decorative outline. |
| `world/openWorldBounds.ts` | Runtime queries against those bounds. Keep geometry and bounds aligned. |
| `world/WorldStreamer.ts` | Loads/updates authored world chunks and distance LOD. |
| `world/saigonRiverside.ts`, `world/choLon.ts` | Specialized riverside and Chợ Lớn sub-world geometry. |
| `world/saigonProps.ts`, `world/foliageAndProps.ts` | Existing-world ambient props, foliage and placement. |
| `world/pbrTextures.ts` | Existing-world material/texture setup. |
| `traffic/` | Shared vehicle, intersection, signal, pedestrian and collision systems. This is not an art-content folder; do not change traffic behavior as a visual workaround. |

### 3. Original attached neighborhood

Folder: `apps/game/src/features/khupho/world/`

| File / path | Responsibility |
|---|---|
| `streetPlan.ts` | Canonical lot list, footprint dimensions, front/back rows, alley lots, colors and signage for the original neighborhood. It is the first place to look for authored neighborhood layout. |
| `neighborhood.ts` | Builds the neighborhood scene from the plan. |
| `house.ts`, `builder.ts`, `facade.ts` | House specifications, construction helpers and facade detail. |
| `materials.ts`, `textures.ts` | Original neighborhood materials and texture loading. |
| `streetFurniture.ts`, `streetProps.ts`, `furniture.ts` | Existing placed/generated street furniture and prop loading. |
| `shadowProxy.ts`, `staticMerge.ts`, `distanceCull.ts` | Rendering/performance support. Keep artist geometry edits separate from these systems. |

The canonical lot plan is shared with `/saigon`; changing it affects both `/khupho` and the attached neighborhood.

### 4. Runtime art assets

| Folder | Use |
|---|---|
| `apps/game/public/assets/testbus/ow/models/` | GLB models used by the hand-authored open world: landmarks, street vehicles, residents and props. Check references before replacing or deleting any model. |
| `apps/game/public/assets/testbus/ow/models/vehicles/` | Vehicle GLBs and credits. |
| `apps/game/public/assets/testbus/ow/images/` | Open-world images/textures, including drive-look, survey, signs and Q1 material inputs. |
| `apps/game/public/assets/3d/optimized/` | Shared optimized game GLBs; not every file here is necessarily used by the Saigon map. Search references before cleanup. |
| `apps/game/src/features/khupho/assets/tex/` | PBR texture sets for the original neighborhood (asphalt, brick, concrete, tile, wood, roof and others). |

Before exporting a replacement model, confirm with the engineer which exact URL and node names the loader expects. Do not overwrite a GLB just because its filename looks related.

## Coordinate and integration rules

- The open-world ground plane uses `x,z`; `y` is height. Coordinates and collisions are coupled.
- The original neighborhood plan uses approximately one world unit per metre. The procedural city plan is described as a compressed 1:8 city plan in `CITY_MAP.md`. Do not transfer dimensions between these systems without checking their code and preview.
- `openWorldBounds.json` controls where the player may go. A visual edit that crosses these bounds can become an invisible wall or invalid walkable area.
- Existing structures also have solid colliders that extend beyond the walkable rectangles. The city generator/render layer now receives protected solids; do not remove those clearances to make a composition look easier.
- The user-reported issue is a building intruding onto a street. Geometry regressions now cover building/asphalt and protected-world clearance, but a fresh visual sign-off is still required. Do not report this visually resolved without checking `/saigon`.
- Keep `/saigon` on `OpenWorldEngine`, its existing atmosphere, traffic manager and collision pass. Do not add a parallel engine, traffic loop, or duplicate landmark.

## Focused checks and preview

From the repository root:

```bash
corepack pnpm --filter @scammaze/game typecheck
corepack pnpm --filter @scammaze/game test
corepack pnpm --filter @scammaze/game build
```

For a local map review, run `corepack pnpm dev:game`, then inspect `/saigon?debug=1`. Compare `/testbus` for the authored baseline and `/khupho` for the original neighborhood. For geometry-focused tests, start with:

- `apps/game/src/features/citymap/cityGen.test.ts`
- `apps/game/src/features/citymap/cityMesh.test.ts`
- `apps/game/src/features/citymap/realClearance.test.ts`
- `apps/game/src/features/citymap/realWorldClearance.test.ts`
- `apps/game/src/features/citymap/cityVisualRegression.test.ts`
- `apps/game/src/features/citymap/coreWorldPlacement.test.ts`
- `apps/game/src/features/testbus/openworld/world/openWorldBounds.test.ts`

## Documentation status and cleanup cautions

- `CITY_MAP_HANDOFF.md` is the current integration handoff; `ART_BAR_SAIGON_2026.md` is the art direction reference.
- `CITY_MAP.md` describes the procedural-city audit. `MAP_AUDIT.md` is an older audit of the hand-authored open-world footprint, not the complete integrated `/saigon` map.
- `MAP_PROCESS_BRIEF.md` is a dated planning brief; treat its proposed future architecture and metrics as historical unless revalidated against code.
- `docs/product/audit/` contains generated evidence, not runtime assets. After the small-output cleanup it is about 198 MiB. Seven unreferenced underscore-prefixed SVG renders (about 187.57 MiB total, 23–29 MiB each) remain; they are not runtime dependencies, but deleting them would remove historical visual evidence and create a very large Git deletion, so they were preserved.
- The active branch currently contains uncommitted map/traffic code and new tests. Check `git status` before any cleanup. Do not run `git reset --hard` or `git clean -fd`, and do not discard untracked source/tests as scratch files.
