# Riftide Map Studio (2D → 3D Dungeon Generator & Editor)

> **Please use Riftide Map Studio whenever creating new maps or editing existing ones!**
> Hand-editing `web/maps/*.map.json` by coordinates is error-prone. Map Studio snaps every room and doorway to the `2.0m` grid, validates `combat_core` invariants live, converts your 2D blueprint directly into the real 3D Three.js dungeon, and saves + compiles everything in one click.

## Quick Start

```bash
cd web
npm run dev:editor
```

This launches **Riftide Map Studio** at `http://localhost:5180/map-editor.html`.

## Recommended Workflow for Map Edits

1. **Load or Start a Map**
   - Pick an existing map from the top dropdown (`citadel_grounds`, `rupture_camp`, `sunken_vault`), or click **Starter** to generate a ready-to-play 6-zone layout, or **Blank** to build from scratch.
2. **Design Regions in 2D with Semantic Color Spacing**
   - Choose a region color from **Region Color Spacing** on the left, then use **Draw Room** or **Draw Corridor** to drag rectangles on the `2.0m` snap grid.
   - Drawing with **Draw Corridor** automatically carves doorways into adjacent rooms. You can also use **Carve Doorway** on any shared wall or click **Auto-Doors** to connect all touching rooms.
   - Use **Select / Move** to drag room edges to resize on the `2.0m` grid, or select any room to rename it or adjust its `zoneType` / `role`.
3. **Place Assets & Encounter Entities**
   - Place **Pillars** (1.2m clearance halos are shown automatically), **Braziers**, **Chests** (configurable loot table & rarity), **Enemy Spawns** (kind, squad group, HP mult, Keeper boss flag), **Extraction Seams** (`combat_core` requires exactly 3), and **Player Start**.
   - Hold `Shift` while placing/dragging entities for fine `0.1m` snapping (default is `0.5m`).
4. **Inspect Live 3D Conversion & Validation**
   - Use **Split** (or **3D**) view to inspect the live Three.js dungeon compiled through Riftide's real `compileMap()` + `buildDungeon()`.
   - Toggle **Zone Colors** in the 3D pane to verify region spacing on the 3D floor, and switch art themes (`Chiaroscuro`, `Vaultbreakers`, `Death's Door`).
   - Check the **Pipeline Validation** panel on the right until it reads **`PIPELINE READY ✓`** (verifies doorway clearance, `>= 1.2m` pillar spacing, 3 seams, and 100% inflated BFS reachability).
5. **Save, Compile & Playtest**
   - Click **Save & Compile** to write `web/maps/<name>.map.json` and compile `web/public/maps/<name>.arena.json` + `web/public/maps/<name>.visual.json`.
   - Click **Play ↗** to launch the compiled map immediately in `index.html?map=<name>`.
   - Click **PNG** to export a high-res color-coded 2D semantic blueprint with the region legend for design reviews or downstream art pipelines.

## Semantic Region Color Key

| Region Zone | Hex Color | `combat_core` Role | Intended Purpose |
| --- | --- | --- | --- |
| **Start / Safe Camp** | `#38bdf8` | `start` | Safe spawn zone, warm camp braziers, clear sightlines |
| **Combat Arena** | `#ef4444` | `fight` | Primary encounter space with cover pillars and squad spawns |
| **Open Space / Courtyard** | `#22c55e` | `side` | Wide traversal hub with open sightlines and multi-route flow |
| **Corridor / Passage** | `#f59e0b` | `tunnel` | Connecting chokepoint / hallway (`>= 2-3` tiles wide) |
| **Side Room / Vault** | `#a855f7` | `side` | Optional risk-reward alcove with chests, shrines, or rifts |
| **Boss / Extraction Sanctum** | `#ec4899` | `exit` | Climax arena housing Keeper boss, vault chest, and main rift |

## Keyboard Shortcuts

- **Middle-drag / Right-drag / `Space` + Drag**: Pan 2D canvas
- **Mouse Wheel**: Zoom 2D canvas around cursor
- **`Ctrl+Z` / `Ctrl+Y`** (or `Cmd+Z` / `Cmd+Shift+Z`): Undo / Redo
- **`Delete` / `Backspace`**: Delete selected room, doorway, or entity
