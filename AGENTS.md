# Repository Instructions

This repository holds the top-down low-poly 3D cross-platform version of Riftide (**TypeScript + Vite + Three.js + `combat_core` C++20 WASM**).

## Core Principles

1. **Deterministic sim is law:** All gameplay rules (movement, collision, hitboxes, stamina, guard, poise, stagger, loot, extraction, line-of-sight) live in `combat_core/` (compiled to WASM with `-ffp-contract=off -fno-fast-math -fno-exceptions`). Never duplicate combat rules in TypeScript.
2. **Single source of truth per map (use Map Studio):** Every dungeon map is authored once in `web/maps/*.map.json` on the `2.0m` snap grid with semantic region color spacing (`zoneType` / `zoneColor`) and compiled into both `combat_core` `ArenaDef` JSON (`WallSegment` + `PillarDef`) and Three.js `InstancedMesh` visual manifests. Use **Riftide Map Studio** (`cd web && npm run dev:editor`, documented in [docs/map-studio.md](docs/map-studio.md)) whenever creating or editing maps so grid snapping, doorways, clearances, and 3D previews stay verified.
3. **One canonical low-poly rig:** All classes (**Sword & Shield, Ranger, Mage**) share one rigid/hinged articulated low-poly rig with socketed weapons, shields, helms, and cloaks. Animations are tick-locked to `combat_core` move frames with 4-phase combat curves (anticipation -> snap -> hitstop -> recovery).
4. **No desktop popups during verification:** Run all tests and visual QA headlessly (Vitest + Playwright) across `1920x1080`, `1280x720`, and `844x390` (`?touch=1` mobile landscape).
5. **Prove every gate before finishing:** Never report a check as passing unless you ran it and saw exit code 0, and visually inspect every generated Playwright screenshot.
6. **Keep files modular:** Avoid monolithic files (>600 lines); split world, actors, sim bridge, feedback, audio, and UI cleanly.
