# Rescue timing for issue #71

12 December 2026 · Local work on `8d15f1b` · 60 ticks per second

The experiment changes no game rules. [PR #82](https://github.com/nycrew-studios/riftide/pull/82) separates the healing stone decision from the proposed damage trial.

## SPEC-0003 implementation

| Action | Before this change | Local behavior from PR #82 |
| --- | --- | --- |
| Revive an ally with F | 300 ticks (5 s) | 300 ticks without a stone or 180 ticks (3 s) with one |
| Revive a stranger | The client blocks selection. The simulation accepts a direct request without a stone for 300 ticks. | V requires a stone and takes 300 ticks (5 s). |
| Finish a rival with F | 90 ticks (1.5 s) | Keep the existing action. |

The [accepted spec](../specs/0003-healing-stone.md) comes from [PR #82](https://github.com/nycrew-studios/riftide/pull/82).
The PR remains open. Its GDD changes need integration.
The local client uses V for a stranger and a separate Revive button on touch.
The player fog switch no longer uses V. The test controls remain available.
Use matching client and server builds with protocol 41. Version 40 lacks Judgement timing. Version 39 lacks the Ranger mark message. Version 38 lacks the stone timer in the downed state.

The proposed second rich chest draw gives a stone on 1 of 6 equal choices.
The stone weighs 200 g and has a value of 200 gold.
The simulation reserves the last stone during a revive.
It takes one stone from the bag first, then from the lowest belt slot.
All tested interruptions preserve the stone. The simulation also rejects a teammate's stone as payment.

### Stone availability before looting

The native simulation placed 31,846 stones in 192,512 rich chests (16.54%) across 28,672 map and seed pairs.
This measures starting loot. It does not measure the chance that a squad reaches a stone before a fight.
The proposed table still needs Pablo's review. The sample changes no loot weights.

| Map | Rich chests per raid | Seeds with a stone out of 4,096 | Share | Stones at local seed 1337 |
| --- | ---: | ---: | ---: | ---: |
| Citadel Grounds | 3 | 1,789 | 43.68% | 1 |
| The Drowned Parish | 8 | 3,202 | 78.17% | 0 |
| Obsidian Citadel | 16 | 3,876 | 94.63% | 2 |
| The Rupture Camp | 3 | 1,596 | 38.96% | 0 |
| Rupture Reaches | 4 | 1,790 | 43.70% | 0 |
| Rupture Valley | 12 | 3,587 | 87.57% | 3 |
| The Sunken Vault | 1 | 677 | 16.53% | 0 |

The [local launcher](../../web/src/main.ts) uses 1337 for both placement and simulation.
Repeating a local Parish raid cannot produce a chest stone at that seed.
The [server](../../netcode/src/raid_starter.cpp) uses the raid ID and time. The sample gives each seed equal weight.

For a local playtest, search the East Reliquary Strongbox in Citadel Grounds.
Obsidian Citadel has stones in the southeast and southwest Cloister Warchests.
Rupture Valley has stones in the northeast and southeast Grove Rootbound Caches and the South Bell Chapel Reliquary.

The [East Reliquary test](../../web/tests/feel/downed.spec.ts) uses the compiled map and the ordinary starting kit.
It moves guards away to isolate the search. It takes the stone from slot 1 and releases the rescue after 30 ticks.
The same item identifier stays in the bag. The next rescue takes 180 ticks and consumes the stone.

#### Repeat the native measurement

1. Load the poses directory and each compiled arena into a fresh `combat::World`.
2. Copy that initial world for each seed from 0 through 4095.
3. Call `set_seed` before spawning one `player`. Advance exactly one tick.
4. Read the active containers in `raid_state().chests` in the order of `raid_data().level.chests`.
5. Compare each item definition with `raid_data().items.find("healing_stone")`.
6. Verify that every match uses slot 1 of `chest_rich`. Count seeds with at least one match separately from item totals.

The [simulation](../../combat_core/src/items.cpp) fills the chests and then places the sigils.
The measurement reads those results directly. It excludes starting kits, body loot and monsters.

### Replay and multiplayer checks

The [stone replay](../../replays/revive_stone_squadmate.json) starts the revive on tick 150 and ends it on tick 329.
The combat checksum is `af873ac62ec8aa93`. The raid checksum is `517e43a9dbbb9191`.
The rich chest draw changed the Citadel raid checksum from `2865110045c6cef4` to `90b27fe7be95251f`.
Removing only the new draw entry restored the old checksum in an isolated run. The combat checksum stayed the same.

The multiplayer fixtures use separate temporary lobbies. The stone lobby adds one stone to each starting kit for this test only.

| Four-client run | Down | Revive starts | Revive completes | Duration |
| --- | --- | --- | --- | --- |
| Normal | 1045 | 1233 | 1532 | 300 ticks |
| Stone | 1139 | 1327 | 1506 | 180 ticks |

All four clients agreed on the duration and the ring in each run.
The stone saved 120 ticks (2 s) with the same response delay of 188 ticks.
The client trace distinguishes the ally and stranger sounds. AC-16 still needs a human listening test.
Ordinary raids leave bot rescues off. The [practice prototype](practice-allies.md) tests bot rescues separately under #72.

For SPEC-0003 AC-11, the [simulation](../../combat_core/src/downed.cpp) now shares one refusal check with the client.
The [prompt helper](../../web/src/feedback/executeTarget.ts) asks about each action before selecting a target.
The input handler checks again on a key press. The simulation still checks the state when it processes the request.
A move, reaction or seam channel blocks the rescuer. A current finisher blocks another finisher but allows a competing revive.
The [simulation tests](../../web/tests/feel/downed.spec.ts) cover moves, seams, invalid players and competing actions.

## Controlled cases

[The simulation tests](../../web/tests/feel/downed.spec.ts) use a target with 1 HP for the warning check.
The victim has clear sight of the attacker when the light attack starts.
The hit downs the target 6 ticks later (0.10 s).
The adjacent ally starts a revive on the next tick.
This measures the first input after the down in this setup.
It excludes travel, human reaction time, smoke and class interrupts.

An earlier revive blocks execution. If execution starts first, both actions can run.
The execution wins unless the rival stops. Movement stops the execution and preserves the ally's revive timer.
Another test places a downed player and a standing ally inside an unlocked seam.
Both extract on the same tick without a revive or death.

[The replay](../../replays/rescue_window_squad.json) uses seed 71 and a Ranger with 40 maximum HP.

| Event | Tick |
| --- | --- |
| First attack starts and downs the Ranger | 60 and 66 |
| The rival starts and releases the execution | 120 and 145 |
| The Mage starts a revive | 150 |
| The simulation refuses the second execution | 180 |
| The Ranger stands with 10 HP | 449 |
| The second attack downs the Ranger | 606 |
| The rival starts and completes the execution | 660 and 749 |

The second down lasts 143 ticks (2.38 s).
The final combat checksum is `c5a8772cf4e3c08d`. The raid checksum is `0339bec2c1ce0f3b`.

## Four clients before the stone change

All four clients reported the first hit at tick 262 from move 30 with a hitbox.
They recorded the down at 1023, the revive start at 1162 and completion at 1461.
The scripted response took 139 ticks (2.32 s). The uninterrupted revive took 300 ticks including its first tick.
Network timing can vary. Each client can miss a predicted hit.
See [the trace guide](feel-harness.md) for the output file.

## Isolated hazard experiment

The temporary native test used three simultaneous Mage Novas against a player who fell at tick 7.
Each burst dealt 143 damage in the baseline.
The trial set damage to zero only for hazard hits on a downed player before 60 elapsed ticks.
It retained hit events and hitstop.

| Ticks after the fall | Baseline | Trial |
| --- | --- | --- |
| 16 or 59 | The player died on impact. | The player survived. An ally started at tick 70 and completed the revive at tick 369. |
| 60 or 61 | The player died on impact. | The player died on impact. |

Both versions retained 28 projectile damage, 42 melee damage and the 90-tick execution.
The trial also blocks deliberate Nova hits. A hazard tag alone cannot identify intent.
The old Parish recording cannot identify the source of the 316 damage.
Repeat the original encounters with source traces and human players before any damage decision.
