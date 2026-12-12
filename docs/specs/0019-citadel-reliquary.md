# SPEC-0019 — Citadel Reliquary

| Field | Value |
|---|---|
| Status | Ready for local playtest |
| Owner | Gameplay lead (assignment pending) |
| Reviewers | Simulation, Map Studio, multiplayer, audio and UI leads (pending) |
| Created | 2026-12-12 |
| GDD sections | [§2, §5, §7 and §8](../gdd.md) |
| Tracking | Local branch `feat/citadel-reliquary` |

**Playtest question** — Once the Bellwarden falls, will players leave through Dragonvault or return to Grand Hall for another reward?

## 1. Problem

Citadel Grounds puts the Bellwarden, Dragonvault Altar and an exit in the same room.
Players can collect the reward and leave without visiting the center again.
A second reward in Grand Hall gives the key carrier a reason to cross the map while rivals can intercept them.
This is a design hypothesis. We have no player results yet.

## 2. References

- The [map audit](../dungeon-gameplay-audit.md) records the existing routes. Compare the original map with the prototype using the same starting equipment.
- The [game design](../gdd.md) proposes contested boss rewards. This experiment keeps access to the boss free.
- The [existing reliquary](../../combat_core/src/reliquary.cpp) consumes a sigil when the lock opens. Keep that behavior and the shared progress rule.

## 3. Player-facing behaviour

The first playtest uses these decisions from 12 December.

1. Search the **West Shrine Coffer** in West Shrine Courtyard. Take the Castle bell sigil.
2. Any squad can defeat the **Bellwarden** in Dragonvault Sanctum. The defeat counts for everyone in that raid, even before anyone finds the key.
3. Return to **Grand Contested Hall**. Find the new **Bell Cache** beside the existing Grand Hall Reliquary.
4. Press **F** with the sigil in your bag. Stay within 2 m for 15 seconds of active progress.
5. Listen for the bell. Everyone in the raid hears it and sees the chest location for 10 seconds.
6. Any player can search the chest and take vault loot immediately after the unlock. The unlocking squad has no exclusive access period. All three exits retain their usual rules.

The existing nine chests retain their loot tables. The additional chest uses `chest_vault`, like the Dragonvault Altar.
The normal boss fight and drops remain available. The key never grants automatic ownership of the reward.

### Contest and recovery

- One standing player can unlock the chest at a time. The lowest eligible actor ID wins a simultaneous start.
- Deny a start during another interaction, extraction, revival or execution. Show the reason to the requesting player.
- Each hit pauses the timer for 1 second. Further hits restart the pause. A hit that downs the player ends the action.
- Movement, leaving reach, losing the key, an interrupting command, incapacitation or removal from the raid stops the action.
- Keep progress on the chest. The next carrier resumes from that point. A restart within 15 seconds of the last start bell stays silent.
- Completion always rings the bell and refreshes the marker. Consume the key once. Keep the chest open for normal searches until raid end.
- Keep a dropped key available in the world or on the body. Return an inaccessible key after 30 seconds under the existing sigil rules.
- Never transfer the sigil to the account. A new raid starts with a fresh key, locked chest and zero progress.
- Allies and rivals receive the same public bell and marker. Neither reveals a carrier, an inventory or a hidden actor.
- Spectators inherit the observed player's view. Rejoining players see the current state and any remaining marker time without a replayed bell.

Section 8 identifies the proposed details that still need review.

## 4. Rules and tunables (sim)

Use [combat_core](../../combat_core/src/) for all decisions. The client sends `RAID_INTERACT` with the place index and presents authoritative state.
Resolve the boss defeat by the map's designated spawn. Keep that result until raid end, including after the body disappears.

### Data and integration

- Author one additional chest in [Map Studio](../map-studio.md). Verify the 2 m grid, access, prompt separation and sightlines in its preview.
- Preserve the existing Grand Hall Reliquary at (0, 0) and West Shrine Coffer at (−31, 0). Coordinates use metres in X and Z.
- Extend [map types](../../web/src/world/mapTypes.ts), the editor and [compiler](../../web/src/world/mapCompiler.ts) with stable references to both chests and the boss.
- Resolve references to indices when compiling. Reject invalid, duplicate or self-referencing bindings. Keep the 32-chest limit.
- Compile `raid.objectives.sigils` with `bell_sigil_castle` and the source chest. Compile a `reliquary` place against the new chest.
- Reserve room for the key before loot generation. [Initial placement](../../combat_core/src/sigils.cpp) can otherwise replace the last item in a full chest.
- Add an optional boss defeat condition to the place. Preserve existing ward behavior on other maps.
- [Interaction code](../../combat_core/src/interact.cpp) currently checks `ward.dead`. An absent ward never satisfies that condition.
- A [warded boss](../../combat_core/src/ward.cpp) needs an awakening objective. [Body creation](../../combat_core/src/world.cpp) also suppresses warded boss drops. Avoid both side effects.
- Preserve normal admission and reconnect behavior. The legacy objective path can reject new player spawns at tick 28,800 (480 seconds).
- Include new state in deterministic checksums, replay and reconnect data. Verify native, WASM and server paths. Keep secret loot and hidden actors private.

### Timing

The simulation runs at 60 Hz. Existing keys use the `objectives` prefix in [raid.json](../../poses/raid.json).
[The loader](../../combat_core/src/objectives_data.cpp) sets the bounds below. The maximum duration is 864,000 ticks (4 hours).

| Rule or key | Existing default | Citadel playtest | Bounds |
|---|---|---|---|
| `interact_reach_m` | 2 m | 2 m | Greater than 0 through 100 m |
| `reliquary_channel_ticks` | 2,700 ticks (45 s) | 900 ticks (15 s) | 1–864,000 ticks |
| `hit_pause_ticks` | 60 ticks (1 s) | Same | 0–864,000 ticks |
| `toll_cooldown_ticks` | 900 ticks (15 s) | Same | 0–864,000 ticks |
| `toll_marker_ticks` | 600 ticks (10 s) | Same | 0–864,000 ticks |
| `sigil_return_ticks` | 1,800 ticks (30 s) | Same | 1–864,000 ticks |
| `spawn_cutoff_tick` | 28,800 ticks (480 s) | No new admission limit | 0–864,000 ticks |

Add a place-specific duration to the map schema and simulation loader. Keep the shared 45-second default for other maps.
Count the start tick. An uninterrupted attempt at tick T completes at T + 899. Count the hit tick as the first paused tick.
Use the existing `channel_interrupts` list from raid.json. Do not duplicate that list in the client.

### Events and state

Use the [event definitions](../../combat_core/include/combat/events.h). Verify delivery through WASM and online snapshots before connecting the HUD.

| Event | Fields and presentation |
|---|---|
| `EV_ITEM_REFUSED` | Actor, operation, item and refusal reason. Show the local requirement or busy state. |
| `EV_INTERACT` | Actor and place. Start progress for the carrier. Show motion only for visible actors. |
| `EV_HIT` | Target and hit tick. Read the resulting pause from simulation state. |
| `EV_INTERACT_END` | Actor, place and end reason. Stop the loop and distinguish completion from interruption. |
| `EV_TOLL` | Kind, place, X and Z. Broadcast the start and unseal bells for this place. Never infer a bell from a local button press. |
| `EV_SIGIL_RETURN` | Sigil, origin chest and resulting state. Refresh authorized item views. Never expose a hidden inventory. |

Expose the lock, progress, pause, boss result and marker expiry through the relevant state views. Clear stale effects on despawn even without an end event.

## 5. Feel matrix

The prototype uses the existing kneeling pose when available. It uses a pulsing lid, a lock icon and two synthesized bells.
The normal search retains the existing chest lid motion and `web/public/sfx/chest_open.ogg`.

| Phase | Animation for self and visible players | Sound and audience | Visual effect | Prompt or HUD | Camera and haptics |
|---|---|---|---|---|---|
| Find key | Normal search | Existing search sound for searcher | Highlight key in loot panel | “Castle sigil · Grand Hall” | Fixed, none |
| Locked | Lid stays shut | Local refusal cue | Closed lock icon | Show missing key, living boss or both | Fixed, none |
| Start | Carrier kneels | Raid-wide bell unless cooling down | Lid pulses | “Unlocking” and public chest marker on bell | Fixed, none |
| Continue | Carrier stays kneeling | Quiet clicks for carrier only | Lid pulses | Lock icon and remaining active time for carrier | Fixed, none |
| Hit | Brief flinch | Existing hit audio, local loop pauses | Progress ring stops | “Paused” | Existing hit response only |
| Cancel | Resume normal movement | Local loop stops | Lock stays closed | Show reason and saved progress locally | Fixed, none |
| Complete | Release lock, keep lid shut until search | Raid-wide completion bell | Lock opens | “Bell Cache unlocked” and refreshed marker | Fixed, none |
| Search | Normal lid motion | Existing search sound for searcher | Normal item reveal | Standard loot panel | Fixed, none |

## 6. Acceptance criteria

The following cases require new tests or extensions. Existing test files alone do not prove these outcomes.

| ID | Given, when and expected result | Test to add |
|---|---|---|
| AC-1 | Given the edited map, when chests change order, bindings still resolve. Invalid references fail compilation. Nine original chests and three exits remain. | `web/tests/mapEditor.spec.ts` and `web/tests/map.spec.ts` |
| AC-2 | Given a new raid, when players search the source chest, they find one sigil without losing normal loot. The nine ordinary chests stay accessible. | `combat_core/tests/citadel_reliquary_test.cpp` |
| AC-3 | Given all four combinations of key and boss state, only a carrier after defeat can start. A rival squad's kill counts before or after key pickup. Normal boss drops remain. | `combat_core/tests/citadel_reliquary_test.cpp` and `web/tests/feel/multiplayer.feel.ts` |
| AC-4 | Given a valid start, when 899 active ticks pass, the chest remains locked. Tick 900 consumes one key and unlocks one vault reward. | `web/tests/feel/reliquary.spec.ts` |
| AC-5 | Given an active attempt, when hits repeat, each refreshes the 60-tick pause. On cancellation a later carrier resumes saved progress. | `combat_core/tests/citadel_reliquary_test.cpp` |
| AC-6 | Given two opposing clients, when a start rings, both hear it once and see the chest for 600 ticks. Restarts before tick 900 stay silent. Completion always rings. | `web/tests/feel/multiplayer.feel.ts` |
| AC-7 | Given a death, drop or extraction, when ownership changes, only one key exists. A lost key returns after 1,800 ticks. Completed keys never return. | `combat_core/tests/citadel_reliquary_test.cpp` |
| AC-8 | Given the player approaches, starts, pauses, cancels and finishes, when each state changes, the client presents §5 once and removes stale cues. | `web/tests/feel/client_trace.feel.ts` |
| AC-9 | Given a reconnect after 480 seconds, when the client resumes, valid admission and saved progress survive. The client receives no hidden contents or duplicate bell. | `web/tests/feel/multiplayer.feel.ts` |
| AC-10 | Given a second raid or another map, when the simulation initializes, state resets and unrelated timings remain unchanged. Native and WASM replays agree. | `combat_core/tests/citadel_reliquary_test.cpp` and `wasm/verify_determinism.mjs` with a new replay |
| AC-11 | Given squad A unlocks the cache, squad B can immediately start a normal search and take the first revealed item. If both claim the same item, only one succeeds. A later search cannot regenerate the reward. | `web/tests/feel/multiplayer.feel.ts` |
| AC-12 | A bot beside the locked cache targets other accessible loot. After the unlock, the bot can target the cache. | `CitadelReliquary.BotSkipsLockedCache` |

## 7. Test plan

This draft changes documentation only. Run zero builds and zero tests.
For implementation, use `make test-plan` to identify the affected checks. Run one combined `make test-changed` pass.
Include the new scenarios above. Inspect visual results at 1920×1080, 1280×720 and 844×390 with `?touch=1` on mobile.

The existing [reliquary test](../../combat_core/tests/reliquary_test.cpp) references `game/tests/levels/raid_reliquary.json`.
This checkout lacks that fixture. Supply a self-contained test arena or use the compiled Map Studio arena.

### Two-player playtest

1. Record the usual boss reward and escape route without the bonus objective.
2. Start a fresh raid on opposing teams. Take the key and try the lock before the boss dies.
3. Have the rival defeat the Bellwarden. Start unlocking while the rival waits outside sight range. Compare both maps and bell sounds.
4. Interrupt the carrier, resume, then transfer the key. Finish with the second player and check the saved progress.
5. Have the first player search immediately after the second player unlocks the cache. Contest one item and record who receives it.

## 8. Out of scope and open questions

Exclude new rooms, separate boss activation, changes to extraction, key trading, extra currency and other maps.

- [x] Gameplay lead — Any squad's Bellwarden defeat counts for the entire raid.
- [x] Gameplay lead — All players can loot immediately after the unlock.
- [x] Gameplay lead — Keep the key on the body or ground. Return a lost or extracted key after 30 seconds. Consume it on success.
- [ ] UI and audio leads — Review §5, including the two bell sounds, local cues and marker labels.
- [x] Map designer — Map Studio placed the bonus chest at (0, 6), 6 m from the original chest. The two interaction areas do not overlap.

## 9. Changelog

- 2026-12-12 — Drafted the Citadel playtest from seven player decisions. Recorded integration gaps and proposed tests.
- 2026-12-12 — Confirmed shared boss credit and immediate access for rivals. Updated AC-3, AC-11 and the two-player playtest.
- 2026-12-12 — Approved recovery rules for the local prototype. Review the sound, prompts and position during implementation.
- 2026-12-12 — Recorded the Map Studio placement and the first playable presentation. Older character packs use the default pose when the kneeling clip is absent.
- 2026-12-12 — Two opposing clients verified shared boss credit, both bell cues and immediate rival loot access. The test used a Bellwarden with 1 HP. The local game keeps the normal encounter.
- 2026-12-12 — Added AC-12. Bots tried to loot the locked cache. They now check the lock before selecting a chest.

## 10. Local playtest on 12 December 2026

**Keep the 15 s unlock for the next test.** The first run exposed a timing issue with the experiment. Both routes reached Dragonvault before the first exit attempt at 180 s.

The scripted Ranger used seed 6001, two normal bot allies and no rivals. The game used normal movement, damage and loot. The Bellwarden started with 6,000 HP.

1. Clear Grand Hall and the West Shrine guards.
2. Take the sigil and drink a potion.
3. Approach Dragonvault and lead the Bellwarden back to Grand Hall.
4. Defeat the boss with the squad.
5. Compare a direct exit with a stop for one cache item. Try the Dragonvault exit once per second after arrival.

Both runs defeated the boss beside the cache at 69.53 s. The Ranger had 91 of 900 HP left.

| Event from raid start | Direct route | Cache route |
|---|---:|---:|
| Cache unlock | Skipped | 86.20 s |
| First cache item in bag | Skipped | 86.83 s |
| Arrival at Dragonvault exit | 77.02 s | 92.95 s |
| Extraction | 245.02 s | 245.95 s |

The cache added 15.93 s before arrival. The 0.93 s extraction difference reflects the timing of repeated exit attempts.
In a separate run, the Ranger fought near the Dragonvault entrance and reached 0 HP with 1,750 boss HP remaining.

The squad brought the boss to the reward. This bypassed the intended return trip. One seed cannot establish the success rate or the risk from other players.
For the next trial, finish the fight inside Dragonvault after 180 s. Use one opposing squad. Record its arrival time after the first bell and who extracts with the loot.
