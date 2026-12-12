# Dungeon gameplay audit

12 December 2026 · Local main at `8d15f1b` · Design exploration

**Start with the choice between more loot and a safe exit.** Compare Citadel Grounds with Rupture Reaches before changing either map.

Citadel Grounds puts a reward chest in each exit room. Rupture Reaches separates every chest from the exits.
The layouts suggest different escape decisions. We need player observations to know whether that difference matters.

## Map inventory

I counted records in [Map Studio sources](../web/maps/) and checked the [compiled arenas](../web/public/maps/).
Each map has three exits and one Bellwarden spawn. A spawn record is a starting placement. It does not measure encounter difficulty.
The exit column counts chests that share a room ID with an exit. A shared room does not prove visibility or safe access.

| Map | Rooms | Doorways | Spawn records | Chests | Chests in exit rooms | Raid length | First exit attempt |
|---|---:|---:|---:|---:|---:|---:|---:|
| Citadel Grounds | 17 | 32 | 10 | 9 | 3 | 12 min | 3 min |
| The Drowned Parish | 49 | 53 | 46 | 18 | 3 | 8 min | 2 min |
| Obsidian Citadel | 61 | 80 | 48 | 22 | 2 | 12 min | 3 min |
| Rupture Camp | 6 | 5 | 11 | 7 | 4 | 8 min | 2 min |
| Rupture Reaches | 185 | 220 | 64 | 30 | 0 | 15 min | 3 min |
| Rupture Valley | 97 | 132 | 72 | 26 | 2 | 12 min | 3 min |
| Sunken Vault | 9 | 10 | 9 | 7 | 2 | 3 min | Immediate |

Times use [raid presets](../poses/raid.json) and [balance defaults](../poses/balance.json) at 60 ticks per second. Session overrides can change them.
The first attempt begins the extraction process. Players still need to complete it.
The Drowned Parish uses `citadel_grounds_2.map.json`. Sunken Vault includes one training dummy.
The [catalog](../web/src/meta/catalog.ts) also lists a separate three-lane arena, `summoners_rift`.
Its [custom builder](../web/tools/build_summoners_rift_map.ts) produces four chests and three exits. It falls outside the seven dungeon sources.

### What to investigate on each map

| Map | Observation | Playtest question |
|---|---|---|
| Citadel Grounds | Dragonvault has the boss, a vault chest and an exit. Two side rooms each have a rich chest and an exit. | Does anyone cross the central hall after opening a side chest? |
| The Drowned Parish | Bell Court contains two vault chests and no exit. | Can a squad carrying loot find a return route under pressure? |
| Obsidian Citadel | The Pinnacle contains a vault chest and a chest with the reliquary loot table. | Can players tell which reward merits a fight? |
| Rupture Camp | Five rooms have only one authored doorway each. | Can a retreating player avoid a squad controlling the junction? |
| Rupture Reaches | The map has 24 common chests and no chest in an exit room. | How long does travel take after the last useful pickup? |
| Rupture Valley | The map has 40 rooms with one authored doorway and 12 rich chests. | Do players explore side rooms twice after learning the routes? |
| Sunken Vault | The boss shares a room with an exit. Players can start extraction immediately. | Can a new player learn how to loot and leave within three minutes? |

## What we can reuse

| System | Existing behavior | Source |
|---|---|---|
| Combat and survival | Class abilities, dodges, projectiles, delayed hazards, healing over time, downed state, revival and finishers | [Simulation](../combat_core/src/), [healing specification](specs/0002-heal-over-time-consumables.md) |
| Encounters | Enemy targeting, group behavior, navigation, wandering, raid bots and monster drops | [Aggression](../combat_core/src/aggro.cpp), [groups](../combat_core/src/pack_group.cpp), [bots](../combat_core/src/bots_raid.cpp), [drops](../combat_core/src/monster_drops.cpp) |
| Loot | Players search chests and bodies one item at a time. Hits and movement beyond reach interrupt searches. | [Search](../combat_core/src/search.cpp), [items](../poses/items.json) |
| Extraction | The simulation controls eligibility, activation, interruptions and extraction. | [Exits](../combat_core/src/seams.cpp) |
| Objectives | The simulation supports levers, doors, area control, sigils, locked chests and bell events. | [Definitions](../combat_core/src/objectives_data.cpp), [interactions](../combat_core/src/interact.cpp) |
| Maps | The compiler produces arena and visual data from one source. | [Map Studio](map-studio.md), [compiler](../web/src/world/mapCompiler.ts) |

### Gaps that affect our first feature

1. **No dungeon activates the objective system.** All seven compiled raid blocks omit `objectives`. A loot table named `reliquary` does not lock a chest.
2. **The web interaction path needs work.** The client defines `RAID_OP.INTERACT` and recognizes refusals. I found no direct use that sends this action from a player prompt.
3. **The key source matters.** [Sigils](../combat_core/src/sigils.cpp) start in designated chests. An elite drop would require separate integration. Check full containers because initial placement can replace the last item.
4. **A locked chest and a locked room require different work.** The [reliquary](../combat_core/src/reliquary.cpp) unlocks a chest. Physical gates need separate collision, navigation and visual checks.
5. **Some earlier feedback findings need another look.** The [December review](gameplay-feel-review.md) reports missing lid motion. The [renderer](../web/src/world/interactables.ts) now has lid animation logic. Check what another player actually sees and hears.

The current reliquary takes 45 seconds of active interaction. Hits pause progress for 1 second. Progress stays with the chest when a player stops.
The simulation emits bell events at the start and completion. Confirm that other clients receive and present those events.
These values describe existing code. The team has not approved them for Citadel Grounds.

## First playtest

1. Use the same hero and starter equipment for each run. Record the start room, squad size and bot count.
2. On Citadel Grounds, visit West Shrine Courtyard and attempt the local exit.
3. Repeat through East Reliquary Hall. Compare the time and danger with the west route.
4. Visit Grand Contested Hall and continue to Dragonvault Sanctum. Record the reason for each detour or retreat.
5. On Rupture Reaches, collect a useful item and travel to an exit. Record the time and encounters after pickup.
6. Repeat each route once. Keep failed runs in the record.

| Run | Start | First useful loot | First enemy contact | Last loot to exit | Reason to stay or leave | Outcome |
|---|---|---|---|---|---|---|
| Map and route | Room | Time | Time and enemy type | Duration | Player's own words | Escaped, died or timed out |

Use these eight runs to identify problems. They cannot establish map balance. Repeat with human opponents before drawing conclusions about ambushes.
If players cannot find exits, prioritize navigation feedback. If they understand the routes but skip the center, test an optional objective.

## Five proposed features, in order

| Priority | Proposal | Decision for the player | First evidence to collect |
|---|---|---|---|
| 1 | Optional sigil chest in Grand Contested Hall | Carry the key into the center or leave with current loot? | Does the carrier change route while other players retain a viable exit? |
| 2 | Audible chest searches | Finish the search or move before another squad arrives? | Can a second player identify the search and hear when it stops? |
| 3 | Lever shortcut in Rupture Camp | Open a faster route that rivals can also use? | Can both sides pass safely when the gate closes? |
| 4 | Optional area defense in Rupture Valley | Hold the area for a reward or retreat? | Can rivals contest the area from two directions? |
| 5 | Keyed boss encounter in Obsidian Citadel | Spend a key and risk an ambush during the fight? | Can players distinguish boss attacks from rival arrivals? |

These are proposals. The [GDD](gdd.md) describes keyed bosses. A chest prototype would test one part of that experience.

### Smallest first prototype

Try one key in a side chest and one existing rich chest in the central hall. Keep all exits available.
Avoid new rooms, new currency and permanent rewards during the experiment.

Before implementation, agree on the key source, interruption rules, signal range and reward with the gameplay owner.
Decide whether players without a key should retain the current central reward. Record the decisions in a [specification](specs/TEMPLATE.md).

Use Map Studio for authoring. Extend its schema, validation and compiler first. Keep all gameplay rules in the simulation.
Check prompts, inventory transfers, objective state and sound in two clients. Confirm that the server hides unopened contents.

Existing test references include [reliquary](../combat_core/tests/reliquary_test.cpp), [sigil inventory](../combat_core/tests/sigil_items_test.cpp), [interactions](../combat_core/tests/interact_test.cpp) and [editor](../web/tests/mapEditor.spec.ts).
Add coverage for invalid chest references, simultaneous attempts, carrier death, reconnects and a raid without objectives.

## Scope

This audit covers source data and code. It does not establish runtime behavior, player preferences, live server settings or release readiness.
No gameplay, map or balance changes accompanied this report.
