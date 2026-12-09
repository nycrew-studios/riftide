# Riftide (Top-Down Low-Poly 3D Extraction)

Cross-platform (Web · iOS/Android · Steam) top-down low-poly 3D fantasy extraction game powered by the deterministic C++20 `combat_core` simulation compiled to WebAssembly (`combat_core.wasm`) and rendered with TypeScript + Three.js.

## Technical Plan

See [docs/mvp-plan.md](docs/mvp-plan.md) for the Milestone 1 vertical slice blueprint (5-room *Sunken Vault* modular dungeon, Sword & Shield / Ranger / Mage classes, single-source map compiler, and automated QA gates).

## Creating & Editing Maps (Riftide Map Studio)

We strongly encourage using **Riftide Map Studio** whenever creating new maps or making layout/asset edits to existing maps instead of hand-editing `web/maps/*.map.json`:

```bash
cd web
npm run dev:editor
```

Map Studio provides a 2D `2.0m` grid blueprint editor with **semantic region color spacing** (Start, Combat Arena, Open Space, Corridor, Side Vault, Boss Sanctum), live 2D → 3D Three.js preview, real-time `combat_core` invariant validation, one-click **Save & Compile**, PNG blueprint export, and instant **Play ↗** launch.

See [docs/map-studio.md](docs/map-studio.md) for full usage instructions and the semantic region color key.
