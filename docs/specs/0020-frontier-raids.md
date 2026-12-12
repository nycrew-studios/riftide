# SPEC-0020 — Three Frontier raids

| Field | Value |
|---|---|
| Status | Implementing |
| Owner | Riftide |
| Reviewers | Map designers |
| Created | 2026-12-12 |
| GDD sections | 7.1, 7.2 |
| Tracking | codex/rift-map-selection |

## 1. Problem

The Dive menu needs more route choices and distinct landmarks for each destination.

## 2. References

Dust II suggests long streets and short passages. Howling Abyss suggests a contested bridge.
Factory suggests close fights around machinery. Each raid uses an original floor plan.

## 3. Player-facing behaviour

Select a destination in Dive. Local raids and online queues use the same map.

- The Sunken Bazaar has two extraction courts. The long road and the short arcade meet at the east court. The west tunnels connect to the middle gate.
- Frostfall Crossing has one continuous bridge between two keeps. Both sides must cross the Crown of Winter to reach the opposite keep.
- The Ironworks has one machine hall with a silo bank. Offices and service passages give access to the hall from different directions.

Raiders can take an outer route for supplies or enter the central vault to fight the Keeper.
The existing rules control death, extraction, interruptions and timeout.

The markets use colored cloth and lanterns. The bridge uses snow, suspension chains and beacon towers. The foundry uses rail lines, cooling pipes and furnace light. All scenery follows the existing collision map.

## 4. Rules and tunables

No new simulation rules or events. Map Studio compiles each source in `web/maps`.

| Tunable | File and key | Default | Bounds | Notes |
|---|---|---|---|---|
| Tile | Map source · tileSize | 2 m | 2 m | Fixed |
| Raid duration | poses/raid.json · macro_12m.timer_ticks | 43200 ticks (720 s) | 720–900 s | Existing preset |
| First rift | poses/raid.json · macro_12m.seam.first_tear_tick | 7200 ticks (120 s) | 0–43200 ticks | The simulation controls timing. |
| Starts | Map source · soloStarts, squadStarts | 12 solo, 5 squad | 12 solo, 4–5 squad | Preserve 4 engine seats per squad for local bots. |
| Rifts | Map source · seams | 3 | 3 | Two outer sites and one central site |

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD | Camera |
|---|---|---|---|---|---|
| Select | Existing card selection | Menu click | Map thumbnail | Destination details | Hub |
| Enter | Hero idle | Raid ambience | Local landmarks | Room name | Follow hero |
| Fight | Existing class clips | Existing combat range | Existing hit effects | Raid HUD | Follow hero |
| Extract | Existing channel | Shared rift audio | Rift beacon | Channel progress | Follow hero |
| Interrupt | Existing reaction | Existing hit audio | Channel ends | Progress clears | Follow hero |

## 6. Acceptance criteria

1. **AC-1** — Given each source, when Map Studio compiles it, then all starts, chests, enemies and rifts are reachable. Verify with `web/tests/map.spec.ts`.
2. **AC-2** — Given each arena, when the simulation runs 200 dashes, then the hero stays inside the map. Verify with `web/tests/map.spec.ts`.
3. **AC-3** — Given the Dive menu, when a player selects each card, then the raid loads the correct world. Verify with `web/tests/frontier.visual.ts`.
4. **AC-4** — Given a destination, when the lobby resolves Solos or Trios, then both use the matching arena. Verify with `web/tests/epic11_hud_queues.spec.ts`.

5. **AC-5** — Verify the routes in `web/tests/map.spec.ts`. Check both market approaches, the single bridge and the machine hall entrances.

6. **AC-6** — In `web/tests/frontier.visual.ts`, capture the starting room, a landmark and the overview on each map. Check for shader errors. Check that the raid camera uses at most 60 draw calls and fewer than 400,000 triangles at each landmark.

7. **AC-7** — Inspect the three Dive images and the nine raid views from `web/tests/frontier.visual.ts`. Keep the hero, route markings and attack warnings clear through the changing light. Apply the AC-6 limits with all effects active.

## 7. Test plan

Use the combined impact plan for maps, rendering, catalog, network configuration and gateway.

1. Select each destination in Dive.
2. Start a local raid.
3. Check the first cache and routes to the central vault.
4. Inspect the map and the raid HUD on desktop and touch screens.

## 8. Out of scope and open questions

No blocking questions. Retain current progression, combat and extraction rules.

## 9. Changelog

- 2026-12-12 — Add sunset light, polar haze and foundry skylights to the three raids.

- 2026-12-12 — Add distinct surface, lighting and landmark checks. Retain the approved routes.

- 2026-12-12 — Replace the shared grid with three distinct layouts.
- 2026-12-12 — Define three Frontier destinations.
