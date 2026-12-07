# Technical Plan: Top-Down Low-Poly 3D Migration (TypeScript + Three.js + `combat_core` WASM)

> [!IMPORTANT]
> **Goal:** Build a rock-solid vertical slice of the new top-down low-poly 3D client powered by the **existing deterministic C++ `combat_core` simulation compiled to WebAssembly**, featuring **1 small multi-room modular extraction dungeon** (5 interconnected rooms), live-swappable 3D class gear, real-time torchlight/line-of-sight, responsive Web + Mobile + Steam controls, and automated verification gates for every major failure mode.

---

## 1. Strategic Architecture: Single Source of Truth

The existing repo already separates deterministic gameplay from rendering:
- **Keep as-is:** [combat_core/](/home/pablo/Dev/combat-mmo/combat_core) (pure C++20, zero Godot headers, `-fno-exceptions`, `-ffp-contract=off`, `-fno-fast-math`, in-memory JSON loaders in [data.h](/home/pablo/Dev/combat-mmo/combat_core/include/combat/data.h), analytic wall/pillar collision in [level.cpp](/home/pablo/Dev/combat-mmo/combat_core/src/level.cpp), analytic LOS in [sight.cpp](/home/pablo/Dev/combat-mmo/combat_core/src/sight.cpp), and world-space hitbox/hurtbox gizmos in [world.h](/home/pablo/Dev/combat-mmo/combat_core/include/combat/world.h)).
- **Keep as-is:** [poses/](/home/pablo/Dev/combat-mmo/poses) JSON gameplay definitions (`actors.json`, `moves/`, `skills/`, `reactions.json`, `items.json`, `weapons.json`, `balance.json`, `feedback.json`, `raid.json`).
- **Keep for Phase 2 online:** [netcode/](/home/pablo/Dev/combat-mmo/netcode) authoritative C++ server (with a thin WebRTC DataChannel / WebSocket edge added when wiring multiplayer).
- **Build new:** A clean, isolated `web/` TypeScript + Vite + Three.js client and `wasm/` Emscripten bridge that share `combat_core/` and `poses/` directly — leaving the existing Godot tree completely intact while we validate.

```mermaid
flowchart TD
    Poses["poses/*.json (moves, actors, items, feedback)"] --> Loader["Bundle Builder (build-time JSON pack)"]
    MapSrc["maps/sunken_vault.map.json (2m modular grid)"] --> MapGen["Map Compiler (TS/Python)"]
    MapGen --> ArenaJSON["combat_core ArenaDef JSON (segments, pillars, rooms, spawns, chests, seams)"]
    MapGen --> VisualJSON["3D Modular Tile Manifest (walls, pillars, arches, props, braziers)"]

    Loader --> Wasm["combat_core.wasm (60 Hz deterministic C++20 sim)"]
    ArenaJSON --> Wasm

    Input["Unified Input (WASD+Mouse OR Mobile Twin-Stick)"] --> Wasm
    Wasm -->|"TypedArray Heap Snapshot (0 GC)"| Three["Three.js Top-Down Low-Poly Renderer"]
    VisualJSON --> Three
    Wasm -->|"Combat Events + World::line_clear()"| AudioVFX["Hitstop / VFX / Occluded Audio / HUD"]
    Wasm -->|"World::actor_shapes() Debug Gizmos"| DebugCI["Playwright + Replay CI Gates"]
```

---

## 2. Folder Layout & Toolchain

```text
combat-mmo/
├── combat_core/                # Unchanged C++20 deterministic sim
├── poses/                      # Unchanged gameplay JSON source of truth
├── wasm/                       # NEW: Emscripten C++ -> WASM bridge
│   ├── CMakeLists.txt          # Builds combat_core + bridge via emcmake
│   ├── combat_wasm.cpp         # Flat C ABI / typed-array snapshot exports
│   └── verify_determinism.mjs  # Compares native combat_replay vs WASM checksum
├── web/                        # NEW: TypeScript + Vite + Three.js client
│   ├── package.json            # three, vite, vitest, playwright
│   ├── maps/
│   │   └── sunken_vault.map.json  # Map #1 authored on 2.0m modular grid
│   ├── tools/
│   │   ├── compile_map.ts      # Compiles map.json -> ArenaDef + Visuals + CI checks
│   │   └── check_map.ts        # BFS reachability, clearances, dash-containment fuzz
│   ├── src/
│   │   ├── main.ts             # Fixed 60 Hz sim loop + interpolated 3D render
│   │   ├── sim/
│   │   │   ├── wasmBridge.ts   # Loads combat_core.wasm + poses bundle, zero-copy views
│   │   │   └── input.ts        # Unified Desktop (WASD+Mouse) + Mobile Twin-Stick
│   │   ├── world/
│   │   │   ├── palette.ts      # Shared Riftide color ramp + material factory
│   │   │   ├── dungeonBuilder.ts # InstancedMesh modular room/wall/pillar builder
│   │   │   ├── cutaway.ts      # Camera-to-hero wall/pillar dither-fade shader
│   │   │   └── fogOfWar.ts     # Torch cone + World::line_clear() pillar cloaking
│   │   ├── actors/
│   │   │   ├── rig.ts          # Canonical 14-part rigid/hinged low-poly rig
│   │   │   ├── gearCatalog.ts  # Socketed 3D weapons/shields/helms/cloaks per item
│   │   │   ├── animTracks.ts   # Keyframed 4-phase combat curves synced to sim ticks
│   │   │   └── actorView.ts    # Hero, Grunt, Brute, Dummy visual controllers
│   │   ├── feedback/
│   │   │   ├── hitFeedback.ts  # Local hitstop, white flash, directional kick, ribbons
│   │   │   ├── audio.ts        # Curated .ogg/.opus foley + pitch jitter + occlusion
│   │   │   └── floatText.ts    # Pooled 3D-projected damage/status labels
│   │   ├── ui/
│   │   │   ├── hud.ts          # Responsive Desktop + Mobile touch HUD
│   │   │   └── debugOverlay.ts # ?debug=colliders exact combat_core shape renderer
│   │   └── assets/
│   │       └── sfx/            # Tiny curated .ogg/.opus combat & dungeon foley
│   └── tests/
│       ├── map.spec.ts         # Vitest geometric & reachability invariants
│       ├── wasm.spec.ts        # Vitest WASM sim & native replay parity
│       └── visual.spec.ts      # Playwright 3-viewport + impact-strip + collider-drift QA
```

### Toolchain Requirement
- **Emscripten (`emcc` / `emcmake`)** is not yet installed on this machine; per repo policy, add `emscripten` to [tools/setup/machine.json](/home/pablo/Dev/combat-mmo/tools/setup/machine.json) (Arch package `emscripten`) when implementing inside the repo, and expose `make wasm` and `make web-test`.
- **Zero-copy WASM boundary:** `combat_wasm.cpp` writes actor transforms, states, move IDs/frames, HP/stamina, active projectiles, hazards, and discrete events (`EVT_HIT`, `EVT_BLOCK`, `EVT_GUARD_BREAK`, `EVT_KO`, `EVT_LOOT`, `EVT_EXTRACT`) into pre-allocated flat `Float32Array`/`Int32Array` buffers in WASM linear memory. The JS frame reads directly from `HEAPF32`/`HEAP32` — **zero JSON serialization and zero GC per frame**.

---

## 3. Map #1 Specification: *Sunken Vault* (5-Room Modular Extraction Dungeon)

Designed specifically to prove every dungeon extraction mechanic on a compact footprint (~`48m × 44m`, `2.0m` snap grid):

| Room | Size | Purpose & Tactical Role |
|---|---|---|
| **1. Entry Vestibule (South)** | `12m × 10m` | Safe squad spawn, 1 wooden practice dummy, lit braziers, doorway north (`3.6m` wide). |
| **2. Pillar Hall (Center)** | `18m × 16m` | Core combat arena mirroring our prototype: 4 symmetrical stone pillars for kiting & LOS breaks, 1 grunt pack, central loot chest. |
| **3. Reliquary Alcove (West)** | `10m × 10m` | Optional high-risk side room behind a narrow `3.0m` choke doorway; 1 Armored Brute guarding a rare gear chest (lets you loot & immediately equip a visible 3D upgrade!). |
| **4. Flanking Cloister (East)** | `10m × 14m` | Alternate loop connecting South → North around Pillar Hall so squads can flank or disengage; holds Extraction Tear #1 (early safe extract). |
| **5. Vault Sanctum (North)** | `16m × 14m` | Boss/Elite chamber with 2 pillars, treasure altar, and Extraction Tear #2 (opens after boss kill or timed channel). |

### Top-Down Readability & Single-Source Rules
1. **One Map Compiler (`compile_map.ts`):** Reads `sunken_vault.map.json` (tile occupancy grid + room tags + pillar/chest/spawn/tear markers) and outputs:
   - Exact `WallSegment` capsules and `PillarDef` circles for `combat_core::load_arena_json()`.
   - Exact `InstancedMesh` transform tables for floor slabs, beveled walls, pillars, doorways, braziers, chests, and extraction tears.
2. **No Camera Blocking:**
   - Interior walls are capped at `2.4m` height with crisp dark beveled top-caps (like *V Rising* / *Albion* / *Hades*); no ceilings over playable rooms.
   - A custom Three.js material `onBeforeCompile` hook applies a **screen-space Bayer dither cutaway** around any wall/pillar intersecting the cylinder from camera → hero.
3. **Draw-Call Budget:** Every repeated modular tile (floors, wall segments, pillars, torches) uses `InstancedMesh` sharing **1 palette material atlas** — keeping the entire 5-room dungeon under **45 draw calls** for locked 60fps on mobile phones.

---

## 4. Character Rig, Swappable 3D Gear & Animation System

1. **Canonical 14-Part Articulated Low-Poly Rig:**
   - Hierarchy: `root → hips → { leftLeg, rightLeg, torso → { cape, headSocket, leftArm → offhandSocket, rightArm → weaponSocket } }`.
   - Every piece is faceted (`flatShading: true`), rigid/hinged — **zero soft-skinning deformation bugs**.
2. **Data-Driven Gear Sockets (`gearCatalog.ts`):**
   - Maps `poses/items.json` / `poses/weapons.json` IDs directly to procedural/GLTF low-poly meshes snapped to `headSocket`, `weaponSocket`, `offhandSocket`, and `cape` material.
   - Milestone 1 ships the **3 core classes** (`Sword & Shield` / Swordmaster, `Ranger` / Emerald Huntress, `Mage` / Wizard), plus lootable tier upgrades (e.g., Iron → Runed Greatsword, Shortbow → Recurve, Oak → Runed Staff) that visually change your character the instant you loot/equip them.
3. **Tick-Locked Keyframed Animations (`animTracks.ts`):**
   - Every move in `poses/moves/` maps to a compact keyframe track `(t ∈ [0,1], rightArmRot, leftArmRot, torsoYaw, hipY, leanX)` shaped into **4 distinct phases**:
     1. *Startup / Anticipation* (ease-out windup pulling weapon back, telegraphing to enemies & PvP opponents)
     2. *Active Snap* (fast cubic-in whip through the exact `combat_core` active frames)
     3. *Hitstop Hold* (brief freeze on contact)
     4. *Follow-through & Recovery* (overshoot + damped return to guard stance)
   - Never driven by arbitrary wall-clock timers — always sampled directly from `combat_core`'s `ActorState.move_frame / move_duration`!

---

## 5. Hit Feedback, Line-of-Sight & Tactical Audio

### 6-Layer Hit Feedback (Driven by `combat_core` Events + `poses/feedback.json`)
1. **Visual Hitstop:** 30ms (light), 65ms (heavy/crit), 90ms (guard-break/kill) applied to attacker & target pose interpolation locally without pausing the authoritative sim tick.
2. **Emissive White Hit-Flash:** 2-frame pure-white material override on struck mesh.
3. **Directional Recoil & Micro Camera Kick:** Victim pitches backward along impact vector; camera kicks gently *along the strike vector* (never noisy random jitter).
4. **Hitbox-Exact 3D Slash Ribbons & Telegraphs:** Attack swing arcs and enemy windup cones are generated directly from `combat_core`'s `Arc` parameters (`inner`, `outer`, `angle_from`, `angle_to`).
5. **Status Readability:** Cold-white emissive rim during enemy uninterruptible heavies; crisp pooled floating damage numbers (white normal, gold crit, grey poised/shrugged, red stagger/guard-break).
6. **True Extraction Line-of-Sight:** Queries `combat_core`'s `World::line_clear()` from hero to each enemy/chest; occluded enemies fade out and pulse directional red **footstep/combat ripples** on the floor when moving or attacking nearby.

### Hybrid Audio Engine (`audio.ts`)
- **Curated Short Foley Samples** (`.ogg`/`.opus`, ≤2 MB total for the full game): steel slash, heavy flesh/armor impact, shield block clang, guard-break shatter, bow twang, firebolt launch/boom, stone footsteps, chest creak, extraction hum.
- **Anti-Fatigue & Mix Discipline:** ±10% pitch randomization + subtle bandpass variance per hit, max 3 simultaneous impact voices, priority ducking for boss windups & player hurt cues.
- **Occluded Extraction Audio:** Sounds whose source fails `World::line_clear()` route through a Web Audio `BiquadFilterNode` low-pass (`~700 Hz`) with reduced gain — giving genuine tactical audio awareness through dungeon walls.

---

## 6. Cross-Platform Controls & Responsive HUD

- **Unified Input Contract:** Both platforms produce the exact same per-tick struct sent to `combat_core.wasm`:
  `{ move_x, move_z, aim_yaw, cmd_mask }` (matching [command.h](/home/pablo/Dev/combat-mmo/combat_core/include/combat/command.h)'s 32-bit command mask).
- **Desktop / Steam / Web:** `WASD` move, `Mouse` ground-plane raycast `aim_yaw`, `LMB` light chain, `RMB` block/aim, `Q/E/R` skills, `Shift` dodge, `F` interact/loot, `Tab` bag/gear overlay.
- **Mobile (iOS / Android Touch):** Auto-enabled on touch pointers (or `?touch=1` for desktop testing): left floating virtual thumbstick (`move_x, move_z`), right aim/cast virtual stick (`aim_yaw` + release-to-cast with subtle angular snap assist), right-thumb arc for `Q/E/R/Dash/Block/Interact`.
- **Distribution Path (after Milestone 1 is proven):**
  - **Web:** Static Vite bundle (`dist/`) deployed anywhere (`< 6 MB` gzipped including WASM + audio).
  - **Steam:** Tauri wrapper around `dist/` (or Electron + Steamworks SDK).
  - **iOS / Android:** Capacitor wrapper around `dist/` with native fullscreen/haptics.

---

## 7. Failure Scenarios & Automated Verification Gates ("Doing Things Right")

Every failure class gets an automated, reproducible check that runs headlessly in CI before human playtesting:

| # | Failure Scenario | Prevention Mechanism | Automated CI Check (`make web-test`) |
|---|---|---|---|
| 1 | **WASM vs. Native Sim Drift** | Exact `-ffp-contract=off -fno-fast-math` flags in `wasm/CMakeLists.txt` | `verify_determinism.mjs` runs an existing `combat_core` replay through both native `combat_replay` and `combat_core.wasm` and asserts **bit-for-bit identical tick checksums**. |
| 2 | **Visual vs. Collision Desync** | Single `compile_map.ts` outputs both `ArenaDef` and 3D `InstancedMesh` | Playwright captures `?debug=colliders` top-down overview rendering `combat_core` segments/pillars/arcs directly over 3D meshes; Vitest asserts bounding boxes match `WallSegment`/`PillarDef` within `0.01m`. |
| 3 | **Unreachable Room / Tight Door / Wall Tunneling** | `2.0m` snapped grid + swept collision in `combat_core/src/level.cpp` | `check_map.ts` runs radius-inflated BFS from every spawn to every chest & extraction tear, asserts every doorway `>= 2.4×` max actor diameter, zero overlapping pillars, and runs a 200-dash containment fuzz test in WASM. |
| 4 | **Hitbox / Animation / VFX Desync** | Keyframes & slash ribbons sampled from `combat_core` active frame & `Arc` | Replay test asserts weapon socket tip enters `WorldShape` arc on active ticks; Playwright captures a **4-frame impact strip** (`startup`, `active-1`, `active`, `active+2`) verifying flash + ribbon + damage number align. |
| 5 | **Camera Occlusion / Lost Hero** | Half-height walls (`2.4m`) + dither cutaway shader + value hierarchy | Playwright tests hero standing directly behind south walls & pillars across all 5 rooms and verifies unobstructed silhouette readability. |
| 6 | **Mobile / Steam Deck UI Clipping** | Responsive CSS Grid HUD + `?touch=1` simulator | Playwright captures screenshots across **3 fixed viewports** (`1920×1080`, `1280×720`, `844×390` touch) and asserts zero console/WebGL errors and zero overlapping HUD rects. |
| 7 | **Missing Audio / Feedback Mappings** | Static manifest validation | Vitest verifies every move/reaction cue in `poses/feedback.json` resolves to a valid loaded `.ogg`/`.opus` asset and decodes cleanly. |
| 8 | **Mobile Frame-Rate / Draw-Call Bloat** | `InstancedMesh` batching + 1 shared palette atlas | Playwright reads `renderer.info.render.calls` & `triangles` across all 5 rooms and fails if draw calls `> 50` or triangles `> 40,000`. |

---

## 8. Execution Roadmap (For the Separate Implementation Thread)

The implementation thread will execute in **6 atomic, verifiable steps** (each ending in a passing test/check before moving on):

1. **Step 1 — WASM Bridge & Determinism Proof:** Install/configure Emscripten (`tools/setup/machine.json`), build `wasm/combat_wasm.cpp` compiling [combat_core/](/home/pablo/Dev/combat-mmo/combat_core) to `combat_core.wasm`, and pass native-vs-WASM replay checksum parity.
2. **Step 2 — Map Compiler & *Sunken Vault* 5-Room Dungeon:** Author `sunken_vault.map.json`, build `compile_map.ts` + `check_map.ts`, and pass all reachability, doorway-clearance, and WASM dash-containment checks.
3. **Step 3 — Three.js Renderer, Cutaway Shader & Torch Fog:** Render the compiled 5-room dungeon with `InstancedMesh`, shared Riftide palette materials, dither-cutaway walls, braziers, and `World::line_clear()` pillar cloaking + `?debug=colliders` overlay.
4. **Step 4 — Articulated Low-Poly Rig, 3 Classes & Tick-Locked Combat:** Build the 14-part hero/enemy rig, socketed gear for Sword & Shield, Ranger, and Mage, tick-locked 4-phase combat animations, hitbox-exact slash ribbons, hitstop, white flash, and pooled damage numbers.
5. **Step 5 — Extraction Loop, Audio & Slim UI:** Wire chests, loot pickup + live visual gear equip, boss kill, extraction tear channel/escape, curated `.ogg` foley with wall-occlusion filtering, Riftide-styled Class Picker + Extracted/Fallen card, and responsive Desktop + Mobile (`?touch=1`) raid HUD. (Full Hall/Stash/19-slot Inventory/Merchants/Market defer cleanly to Milestone 2.)
6. **Step 6 — Full Automated QA Gate & Playable Launch:** Run `vitest` + Playwright 3-viewport screenshots + 4-frame impact strip + collider-drift visual audit + draw-call check, fix every finding, and deliver a local playable URL ready for Pablo's playtest.
