# SPEC-0024 — Sunken Bell: a shared squad objective

| Field | Value |
|---|---|
| Status | Draft. Pablo decided D-1 to D-9 and D-11 to D-14 on 2026-12-12 (§8.1). Only D-10 (art and audio) stays open. GDD §6.3 is updated. Nobody changes maps, code or data before the spec is accepted. |
| Owner | Pablo |
| Reviewers | Hiran (combat, HUD), Adil (objectives, level layout) |
| Created | 2026-12-11 |
| GDD sections | [§6.3](../gdd.md) "In-Raid Story Quests" (the Sunken Bell), [§7.2](../gdd.md) (extraction), [§5.1–5.2](../gdd.md) (death floor, `Extracted` tag, crafting-free economy) |
| Tracking | [#73](https://github.com/nycrew-studios/riftide/issues/73) · P1. Related: [#32](https://github.com/nycrew-studios/riftide/issues/32), [#74](https://github.com/nycrew-studios/riftide/issues/74), cues from [#67](https://github.com/nycrew-studios/riftide/issues/67) (SPEC-0019), [#68](https://github.com/nycrew-studios/riftide/issues/68) (SPEC-0020) and [#69](https://github.com/nycrew-studios/riftide/issues/69) (SPEC-0021) |

This spec is a draft. It does not change player behaviour. The code check used revision `8d15f1b`. Where the local review and the code differ, this spec follows the code.

## 1. In short

### 1.1 The idea

The Sunken Bell is a loud gamble in 1 room. A squad can take a small reward quietly, or ring the Bell for a large reward. Everyone near the chapel hears the Bell and knows where the squad is.

1. **Find the chapel.** It has a normal chest. The squad can loot it quietly and leave. Nobody else knows.
2. **Or ring the Bell.** One player holds the rope for 3 s. The Bell is loud within 120 m, and players in that radius get its direction.
3. **Hold the room for 20 s.** At least 1 player must stand in a circle around the Bell. Nearby monsters wake. Rival squads come toward the sound. If everyone leaves the circle, the attempt fails. The squad has 2 attempts.
4. **The Bell breaks open.** It becomes a loot container with 4 pieces: at least 1 **Resonant Core** (the large prize) and up to 3 **Resonant Shards** (smaller prizes). Each Shard slot has a small chance to be a second Core instead. Each player can carry 1 piece, so the whole squad gets a share. A piece that the squad leaves behind is a chance for a rival.
5. **Run for an exit.** Core carriers fight and move normally. For 60 s after the Bell breaks open, nearby players get the direction of each Core carrier. After 60 s the Cores are silent. The Shards are always silent.
6. **Keep what you extract.** The pieces are regular items. Only a player who extracts alive keeps a piece and gets credit. A dead player's piece stays on the body for anyone to take.

### 1.2 What it achieves

Today a squad has only 1 large shared moment: the wait at the exit portal. Most loot is quiet and personal, so a squad seldom has a reason to make a plan together.

The Bell gives the squad a decision before the exit: **"Do we take the risk?"** If the answer is yes, each player gets a job:

- 1 player holds the circle.
- 1 player watches the door that rivals use.
- 1 player is ready to take a Core and run.

Any class can do any job. The circle and the sound show the plan, so the squad needs no voice chat.

### 1.3 Who will enjoy it

- **Squads of friends** who like to plan a fight and hold a position.
- **Greedy players** who like a high-risk, high-reward choice.
- **Hunters** who hear the Bell, wait outside the chapel and attack the squad that leaves with the pieces.
- **Careful players** do not have to take part. The quiet chest stays available.

A solo player can ring the Bell, but it is hard alone, and a solo player carries only 1 piece. This is intentional.

### 1.4 The problem it solves

The local gameplay review (2026-12-11, `8d15f1b`, scripted play with bots) asks for a shared decision before the exit. It proposes the Sunken Bell from GDD §6.3: *"Offer the choice of taking ordinary loot quietly or ringing the bell for a Resonant Core. Use the GDD's 20 s event. Show 2 routes into the room."*

GDD §6.3 already names the event: *"Activate the Sunken Bell Altar, survive the 20s acoustic wave, and extract alive with the Resonant Core."* No map or rule implements it today.

The review asked for only 1 tradable item. Pablo changed this on 2026-12-12: the reward is split into pieces for the whole squad, more than 1 Core can drop, and the Core is a regular item, not a unique one.

## 2. References

| Game | What it does | What we take | What we skip |
|---|---|---|---|
| **Hunt: Showdown**, boss bounty | Players kill a boss and take a prize. The game shows the carrier for a short time. Rivals hunt the carrier to take the prize. | The closest reference: a loud fight for a prize, a carrier who is visible for a short time, capture by a kill | A long boss fight. Our event is 20 s in 1 room. |
| **ARC Raiders**, large ARC machines | A destroyed large machine leaves several parts to loot, so more than 1 player can take a reward from 1 fight. | The reward is a container of regular items for the whole squad. A piece left behind is a chance for a rival. | Many part types. We use 2 item types. |
| **ARC Raiders**, loud actions | A loud action gives a better reward, but tells everyone where you are. | The choice between quiet loot and a loud event | — |
| **Deep Rock Galactic**, zone holds | A team stands in an area while a progress bar fills and enemies attack. | The shared presence meter. `combat_core` already has this rule (#1215, `combat_core/src/ward.cpp`). | A long multi-stage defense. A raid is 12–15 min. |

In short: Hunt's bounty fight, made smaller and faster, with ARC Raiders' split loot, inside 1 room of a map we already have.

## 3. Player-facing behaviour

### 3.1 The site (1 existing map, no geometry edits)

The prototype uses **Rupture Valley** (`web/maps/rupture_valley.map.json`), POI `north_bell_chapel`, room 12 "North Bell Chapel". The map is a Frontier map with bot fill (`metadata.tier: frontier`). The chapel already has a quiet reward and 4 doorways.

| Part | Existing data | Role in this spec |
|---|---|---|
| Room 12 "North Bell Chapel" | x −14…14 m, z −62…−40 m (28 m × 22 m) | The event room |
| Chest "North Bell Chapel Reliquary" | (0, −51), table `chest_rich`, rarity `rare` | The quiet ordinary loot |
| Monster group `N_chapel` | `grunt_elite`, 2 × `grunt`, `lamplighter` in room 12 | The resident guard |
| Doorway `N.chapel-wr_b` | West wall, x −16…−12, z −58…−52, to room 15 "North Left Ruins · Inner" (`N_ruins_l`: 2 × `wretch`) | **Approach A** |
| Doorway `N.chapel-er_b` | East wall, x 12…16, z −58…−52, to room 17 "North Right Ruins · Inner" (`N_ruins_r`: 2 × `wretch`) | **Approach B** |
| Doorway `N.fore-chapel` | North wall, x −4…4, z −64…−60, to room 11 "North Chapel Forecourt", then room 10 "North Rim Road" | **Retreat route** to the Northeast Watchtower Tear (straight line 92 m) |
| Doorway `N.chapel-cause` | South wall, x −2…4, z −42…−38, to room 13 "North Chapel Causeway", then the Inner Ring | A third approach from the centre. The Rupture Heart Central Tear is 77.5 m away (straight line). |

**Position (D-1, decided).** The Bell is at **(0, −56)**, 5 m north of the reliquary chest, on the centre line between the 2 approaches. All 4 doorways stay open.

- The 2 approach doorways are 12 m from the Bell, so a defender in the circle can watch both.
- The north wall and its retreat doorway are 6 m from the Bell, at the edge of the circle. A squad that wins can leave at once.
- The south causeway stays open as a third approach. A blocked doorway is new work, and 3 approaches give rivals more choices.

The map additions are 1 `objectives` block and 1 locked chest at the Bell (§4.2). Adil places them with Map Studio after agreement. There are no wall or doorway edits.

### 3.2 Who can ring the Bell, and when

- Any live, standing player in the raid, from any team, in Solos and in Trios.
- Only from raid tick `objectives.bell_first_tick` (7200, 2 min).
- Only while the Bell is **Dormant** and the raid still has a ring attempt left (`objectives.bell_attempts`, 2).
- A downed player cannot start or keep the activation channel. This is the existing interact rule (`combat_core/src/interact.cpp`).

### 3.3 Lifecycle, from start to finish

1. **Dormant (quiet loot).** The Bell is silent. Players can open and loot the reliquary chest as today. Looting the chest makes no toll and no loud sound. The party chooses: take the quiet loot and leave, or ring the Bell.
2. **Activation (3 s channel).** A player stands within `objectives.interact_reach_m` (2.0 m) of the Bell and holds the interact key. The channel uses the lever rule: a hit, a movement input, a command on `channel_interrupts`, going down or leaving the reach ends it, and the progress starts over.
3. **Resonance (the 20 s defense).** On the channel's last tick the Bell tolls. Every player within `objectives.bell_sound_m` (120 m) hears it from its direction. Players farther away hear nothing. The toll wakes the monster groups within `objectives.bell_wake_radius_m` of the Bell (`N_chapel`, `N_ruins_l`, `N_ruins_r` at the default). A shared meter starts at 0:
   - The meter steps +1 a tick while at least 1 live, standing player of any team is inside the circle.
   - The meter steps −1 a tick while nobody is inside. It never goes below 0.
   - Downed players and monsters never count.
   - A rival inside the circle does not pause the meter (D-2, decided). This is the existing bell-hold rule (#1215).
4. **Interrupted.** If the meter falls back to 0 after it started, the resonance fails. The Bell gives a broken toll within `objectives.bell_sound_m`, goes **Silent** for `objectives.bell_rearm_ticks` (30 s) and then returns to Dormant if an attempt is left. The Bell stays locked. The woken monsters stay awake.
5. **Formed.** When the meter reaches `objectives.bell_hold_ticks` (1200 ticks, 20 s), the Bell gives a final toll within `objectives.bell_sound_m` and becomes **Spent** for the rest of the raid. The Bell's hoard unlocks. The hoard is a normal chest at the Bell with the loot table `bell_hoard` (4 pieces, §4.3). Players open it, search it and take pieces with the existing chest actions.
6. **One piece a player.** A player who carries a Bell piece cannot take a second one (`objectives.bell_pieces_per_player`, 1). This spreads the reward over the squad. A trio takes 3 of the 4 pieces. The fourth piece stays for anyone.
7. **Carried.** A piece is a regular valuable in a bag slot. The carrier moves, fights and uses skills and items as normal.
   - **Cores are tracked for 60 s.** The track starts when the Bell breaks open and lasts `objectives.bell_core_track_ticks` (60 s). During the track, every live player who carries a Core found in this raid pulses every `objectives.bell_core_pulse_ticks` (10 s). Each pulse gives that carrier's direction, with no distance, to every player within `objectives.bell_sound_m` of the carrier. After 60 s no Core gives a signal.
   - **The Shards are never tracked.**
   - In sight, other players see a glowing piece on the carrier.
8. **Handoff (D-6, decided).** There is no give action. A carrier drops a piece on the floor (`RAID_DROP`), and another player takes it (`RAID_TAKE`). The per-player limit still applies.
9. **Escape.** A piece leaves the raid only through an extraction, as any item. A carrier inside an open seam's 3.0 m circle when the 5 s channel completes extracts with the piece, standing or downed. This is the existing shared escape rule (`combat_core/src/seams.cpp`).
10. **Lost.** When the raid ends, every piece that was not extracted is removed, as any item.

### 3.4 What ends the event, and each failure case

| Case | Result |
|---|---|
| The activation channel is hit, moved or cancelled | Channel ends. No toll. Bell stays Dormant. Progress starts over. |
| Everyone leaves the circle or goes down during resonance | The meter falls. At 0 the attempt fails (step 4). |
| A rival enters the circle during resonance | The meter continues (shared rule). The squads fight. |
| A player tries to open the hoard before the Bell is Spent | Refused `locked`, as the reliquary's chest today (`REFUSE_LOCKED`). |
| A carrier goes down | The carrier keeps its piece. It can crawl. It can extract if it is in the circle when the channel completes. It can also start the final channel itself, because a downed player can channel a seam (#1088). A teammate can revive it. A rival can execute it (`down.execute_ticks`, 1.5 s). |
| A carrier is killed (KO) | The piece goes to the body with the rest of the carried items. Any player can take it from the body. This is the rival capture. The dead player gets no credit. |
| A carrier leaves on purpose (`LEAVE`, the leave confirm) | The carrier dies (existing rule). The piece goes to the body, as for a KO. No credit. |
| A carrier disconnects (D-7, decided) | No special rule: the pieces are regular items. The actor stays in the raid, still and vulnerable, until the player rejoins or the raid ends (existing rule, `netcode/tests/raid_end_test.cpp` `ADroppedPlayerStandsUntilTheRaidEnds`). Others can kill it and take the piece. If the raid ends first, the piece is lost and the player gets no credit. |
| A carrier tries to put a piece in the Safe Pocket | Refused (D-14, decided). Today a valuable can go into the safe slot (`items.cpp`, `REFUSE_SAFE_SLOT`). Without this rule, a player could take a piece with no risk. |
| A player who carries a piece tries to take a second piece | Refused, with a new reason `one_bell_piece`, on the pattern of `one_sigil` (§4.4). |
| The raid timer ends | Every piece that was not extracted is lost (step 10). |

### 3.5 Participation credit

Pablo, 2026-12-12: a player who dies gets no credit.

- **Participant:** a player who did at least 1 of these during this raid:
  - stood inside the circle, standing, for at least `objectives.bell_credit_presence_ticks` (300 ticks, 5 s) of resonance ticks, over any of the attempts;
  - completed the activation channel;
  - took a Bell piece found in this raid.
- **Credit:** a participant gets 1 `bell` count in the raid result (`RaidCounts`) only if both are true:
  - the participant extracted alive (outcome `extracted`, standing or downed);
  - the participant's squad extracted at least 1 Bell piece found in this raid (`ITEM_FOUND_IN_RAID`).
- **No credit** for a player who died, left on purpose or was still in the raid when it ended.
- **No credit for a piece brought in from the Vault.** It does not have the found-in-raid flag.
- **At most 1 count a player a raid**, whatever the number of attempts or pieces.
- **A rival who takes a piece and extracts with it** is a participant. The rival's squad can get credit too.
- **A later trade, market sale or barter of a piece** gives no credit.

### 3.6 What other players see and hear

- **Players within `objectives.bell_sound_m` of the Bell:** the toll at the start, at a failure and at the formation, from the Bell's direction, with no distance. A compass direction mark for `objectives.toll_marker_ticks` (600 ticks, 10 s) gives the same information with sound off.
- **Players farther away:** nothing.
- **Players near the chapel:** the meter ring on the floor, the Bell's glow, the woken monsters.
- **Players within `objectives.bell_sound_m` of a Core carrier, during the 60 s track:** a direction pulse every 10 s. After 60 s: nothing.
- **Anyone in sight of a carrier:** the glowing piece on the carrier.
- **Spectators:** the same view as the player they watch.
- **The full map and the minimap** show no Bell marker and no carrier marker. GDD §7.2 keeps the full map free of automatic objective markers. Squad pings stay available (SPEC-0021 draft, #69).

### 3.7 What the pieces are worth after the raid

Pablo, 2026-12-12: players can sell the pieces on the market or use them for a good trade.

- **Market:** both pieces can be listed on the Player Market with the `Extracted` tag (`market` true). A Run Through extraction clears the tag, as for any item (#1796).
- **Barter:** merchants accept the pieces in barters (`poses/merchants.json`, `barter[].takes`). The Core pays for a high-tier item. The Shards pay for smaller trades.
- GDD §5.2 has no crafting. This spec uses barter in place of crafting.

**Values (D-8, 2026-12-12).** Pablo asked for a best judgement. These values are provisional until the playtest:

| Piece | Price (`poses/balance.json` · `prices`) | Vendor pays (sell rate 500 ‰) | Reason |
|---|---|---|---|
| Resonant Core | 800 gold | 400 gold | Above the Bell relic (500) and near the highest gear price (833). It is the largest single prize in a raid. |
| Resonant Shard | 200 gold | 100 gold | Between the Silver Chalice (120) and the Gilded Seal (250). A fair share for each squad member. |

A hoard holds 4 pieces: 1 to 4 Cores. Its value is 1,400 gold at minimum (1 Core, 3 Shards) and 1,700 gold on average. A hoard with a second Core (1 chance in 2.4) is worth 2,000 gold.

**Barters.** A barter must pay more than a vendor sale, so the trade feels good:

| Merchant | Gives | Takes | Value given / value taken |
|---|---|---|---|
| `garran_flint`, `seren_vey`, `mara_thorn` | A Rare class weapon of the Deepwarden tier (price 600) | 1 Resonant Core | 600 / 800. A vendor pays only 400. |
| `garran_flint`, `seren_vey`, `mara_thorn` | A Magic class weapon (price 450), as the existing seal barters | 2 Resonant Shards | 450 / 400 |
| `hob_tallow` | 1 Gilded Seal (250) | 1 Resonant Shard | 250 / 200 |

Each barter keeps the existing loyalty level 2. Rare stays the highest tier a merchant gives (GDD §5.2), so Mythics stay raid drops and market items. The stash upgrades do not change, so the Vault progression stays as it is today.

## 4. Rules & tunables (sim)

### 4.1 Code check: what exists, what is new

| Need | Exists at `8d15f1b` | New work |
|---|---|---|
| Interact channel at a place | `RAID_INTERACT`, `step_interact` (`interact.cpp`), places of kind `lever`, `reliquary`, `hinged_door` | A place kind `bell` (`OBJECTIVE_BELL`) whose completion starts the resonance |
| Shared presence meter | `step_ward` hold (`ward.cpp`): one meter, +1/−1, down players do not count, 1 hold a level | A second meter for the Bell, or the hold with a start condition, a failure at 0 and a re-arm |
| Toll | `EV_TOLL` with `TollKind`, `toll_cooldown_ticks`, `toll_marker_ticks` | `TOLL_BELL_START`, `TOLL_BELL_FAIL`, `TOLL_BELL_DONE`. The client limits them to `bell_sound_m`. |
| Wake monsters | `wake_group` (`brain.cpp`) | A loop over groups within `objectives.bell_wake_radius_m` |
| A chest that an objective unlocks | The reliquary: `locked_chest` (`reliquary.cpp`), `REFUSE_LOCKED` | The Bell's hoard chest, unlocked when the Bell is Spent |
| A loot table with fixed slots | `poses/items.json` `tables`, the `draws` form (#1854) | The table `bell_hoard` |
| The found-in-raid flag | `ITEM_FOUND_IN_RAID` (`raid.h`) | Nothing |
| One piece a player | `REFUSE_ONE_SIGIL` (`items.cpp`): one Bell sigil a player | `REFUSE_ONE_BELL_PIECE` for both piece items |
| Carrier pulse | `EV_SIGIL_PULSE`, `sigil_pulse_ticks` | `EV_CORE_PULSE`, only during the 60 s track |
| Carrier speed | `carry_speed_permille` in `weight.cpp` (the clapper carry) | Nothing. Pieces do not slow the carrier. They add only their `mass_g` to the carry weight. |
| Item take-home | `raid.cpp`: worn and bag slots go home; keys vanish | Nothing: the pieces are valuables, so they go home |
| Safe Pocket | Valuables and keys can go in the safe slot | Refuse both piece items in the safe slot |
| Per-player raid counts | `net/raid_counts.h`: kills, players, seams | `bell` |
| Contracts | `poses/contracts.json` kinds kill, players, seams, extract, extract_fir | Kind `bell` |
| Barter | `poses/merchants.json` `barter[].takes` | The barters in §3.7 |
| Level data | `ObjectivesLevelDef`, loaded from a level's `raid.objectives` block | `bell` fields. Rupture Valley has no `objectives` block. |
| Map pipeline | `web/src/world/mapCompiler.ts` writes `raid.seams` and `raid.chests` only | Pass the `objectives` block through. Add a Bell tool to Map Studio. |
| Client | `web/src/trace/eventPresentation.ts` lists `TOLL`, `HOLD_DONE`, `SIGIL_PULSE` as unused on current maps. No bell sound asset in `web/public/sfx/` | Toll, meter, the broken Bell as a container, and their sounds (§5) |
| Online | `ObjectivesState` is in snapshots and hashes (`netcode/include/net/protocol.h`, `kObjectivesStateSize == 488`) | A layout change: bump `kProtocolVersion` |

### 4.2 Level data (Rupture Valley, after agreement, through Map Studio)

The map gets 1 new chest at the Bell and 1 `objectives` block:

```json
"chests": [
  { "x": 0, "z": -56, "yawDeg": 180, "table": "bell_hoard", "roomId": 12, "label": "Sunken Bell", "rarity": "vault" }
],
"objectives": {
  "places": [{ "kind": "bell", "x": 0, "z": -56 }],
  "bell": { "place": 0, "chest": 26 }
}
```

`chest` is the hoard's index in the level's chests: 26 if it is added after the 26 existing chests. The map then has 27 chests, under `kMaxChests` (32). The sim fills every chest at raid tick 1 from the world seed and the chest's index (`World::fill_chests`, `items.cpp`). The `places` index of the Bell is its `RAID_INTERACT` index. The circle centre is the Bell. The final keys follow the loader's style (`objectives_data.cpp` refuses unknown keys).

### 4.3 Tunables

New keys go in the `objectives` block of `poses/raid.json`, beside the existing objectives keys. Times are in ticks at 60 Hz. All defaults are provisional until the playtest in §7.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Activation channel | `poses/raid.json` · `objectives.bell_channel_ticks` | 180 (3 s) | 60–600 | As `lever_channel_ticks` |
| Defense length | `objectives.bell_hold_ticks` | 1200 (20 s) | 600–3600 | GDD §6.3: 20 s |
| Circle radius | `objectives.bell_radius_m` | 6.0 m | 3.0–10.0 | As `hold_radius_m` |
| First tick | `objectives.bell_first_tick` | 7200 (2 min) | 0–`timer_ticks` | Decided (D-3) |
| Re-arm after a failure | `objectives.bell_rearm_ticks` | 1800 (30 s) | 0–7200 | Decided (D-4) |
| Attempts a raid | `objectives.bell_attempts` | 2 | 1–3 | Decided (D-4). The hoard unlocks only 1 time a raid. |
| Wake radius | `objectives.bell_wake_radius_m` | 30 m | 0–60 | 0 wakes nothing. Decided (D-5) |
| Sound radius | `objectives.bell_sound_m` | 120 m | 40–220 | Tolls, the compass mark and the Core pulse. Linear falloff, as `seam.sound_m`. Decided (D-13) |
| Pieces a player | `objectives.bell_pieces_per_player` | 1 | 1–4 | Decided (D-12) |
| Core track length | `objectives.bell_core_track_ticks` | 3600 (60 s) | 0–7200 | From the tick the Bell is Spent. Decided (D-5) |
| Core pulse interval | `objectives.bell_core_pulse_ticks` | 600 (10 s) | 300–1800 | 6 pulses in 60 s |
| Presence for credit | `objectives.bell_credit_presence_ticks` | 300 (5 s) | 60–1200 | Decided (D-9) |
| Toll compass mark | `objectives.toll_marker_ticks` (exists) | 600 (10 s) | unchanged | The visual equivalent of the toll |
| Toll spacing | `objectives.toll_cooldown_ticks` (exists) | 900 (15 s) | unchanged | Start, fail and done tolls are exempt, as `hold_done` is today |
| The hoard's table | `poses/items.json` · `tables.bell_hoard` | `draws`: `[["resonant_core"], S, S, S]`, where S is 5 × `resonant_shard` and 1 × `resonant_core` | 4 draws; Core weight 0–3 in each S | 1 Core for certain. Each other draw is a Core 1 time in 6. Decided (D-7, D-12) |
| The Core item | `poses/items.json` · new item `resonant_core`; price in `poses/balance.json` · `prices` | kind `valuable`, slot none, no stack, `mass_g` 4000, `market` true, price 800 | price 400–1500 | A regular item. Only `bell_hoard` drops it. Only the barters in §3.7 take it. |
| The Shard item | `poses/items.json` · new item `resonant_shard`; price in `poses/balance.json` · `prices` | kind `valuable`, slot none, no stack, `mass_g` 1000, `market` true, price 200 | price 100–400 | A regular item. Only `bell_hoard` drops it. No stack, so 1 slot holds 1 Shard. |

### 4.4 Rules

1. **The hoard unlocks 1 time a raid.** The hoard chest is locked (`REFUSE_LOCKED`) until the Bell is Spent. Its contents are rolled with the other chests from the raid's seed, so a snapshot restore, a rejoin or a replay gives the same pieces. The Bell's `formed` flag is final for the raid and is in `ObjectivesState`, which is snapshotted and hashed.
2. **The pieces are regular items.** The sim does not track a piece. Pieces move, drop, go to bodies, extract and are lost with the normal item rules. Only `bell_hoard` drops them.
3. **One piece a player.** A take, a split or a merge that gives a player more than `bell_pieces_per_player` pieces is refused with `REFUSE_ONE_BELL_PIECE`.
4. **No Safe Pocket (D-14, decided).** Every action that moves a piece into `bag[kSafeBagSlot]` (take, split, merge or a bag move) is refused. On a death the piece goes to the body.
5. **The track.** The track starts on the tick the Bell is Spent and ends `bell_core_track_ticks` later. On each `bell_core_pulse_ticks` tick of the track, every live player who carries a `resonant_core` with `ITEM_FOUND_IN_RAID` emits `EV_CORE_PULSE`. A Core on the ground or on a body does not pulse.
6. **Credit.** The sim records, per player slot: resonance presence ticks, an activation flag and a took-a-piece flag. At settlement, the netcode gives `bell` 1 to a participant whose outcome is `extracted` and whose squad's results hold at least 1 Bell piece with the found-in-raid flag.

### 4.5 Events

| Event | Carries | Client use |
|---|---|---|
| `EV_INTERACT` / `EV_INTERACT_END` (exist) | actor, place, `ChannelEnd` | Activation channel start and end |
| `EV_TOLL` (exists), new `TollKind` values `TOLL_BELL_START`, `TOLL_BELL_FAIL`, `TOLL_BELL_DONE` | x / z of the Bell | Toll and the 10 s compass mark, within `bell_sound_m` |
| `EV_BELL` (new) | value: the new `BellPhase` (dormant, resonating, silent, spent), detail: the meter | Ring, glow and container state changes |
| `EV_CORE_PULSE` (new) | actor: the carrier, x / z | Direction pulse within `bell_sound_m`, only during the track |
| Existing search and item events | `EV_SEARCH_OPEN`, `EV_SEARCH_REVEAL`, `EV_ITEM` and the take refusals | The hoard as a chest, the pieces as items |

The snapshot carries the meter, the phase and the end tick of the track. A client that joins late or rejoins sees the correct state without the events.

### 4.6 Netcode and economy

- `ObjectivesState` gets a Bell entry of 16 bytes of `int32_t` (488 → 504 bytes). Bump `kProtocolVersion` (`netcode/include/net/protocol.h`).
- The per-player credit fields need room for 32 player slots (`kMaxPlayers`). They add more bytes, in the objectives state or in a separate POD block. The final layout is an implementation choice.
- `net::RaidCounts` gets `bell` (0 or 1). `counts_json` writes `"bell": 1` only when it is 1.
- `poses/contracts.json` and `poses/tasks.json` accept the kind `bell`. A new daily: "Ring the Sunken Bell and extract with a piece", n 1, 300 gold, 1 reputation (the top of the daily range in `contracts.json`).
- Settlement already uses the raid id (`netcode/src/saves_settle.cpp`). AC-12 proves that a second settle of the same raid id adds no second credit.

## 5. Feel matrix

Cue names in *italics* are new assets. Sound and visual pairs follow SPEC-0019 (#67) and SPEC-0020 (#68). "Bell radius" is `objectives.bell_sound_m` (120 m).

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Dormant / quiet loot | Normal search pose at the chest. Others see a normal search. | Normal search sounds only. No toll. | The Bell is dark, with a faint rim light so players can find it. | Prompt at the Bell: "Ring the Bell · loud · 20 s". Chest prompt unchanged. | None: a quiet choice must stay quiet. |
| Activation channel (3 s) | Self: the existing interact channel pose (hands on the rope). Others in sight see the same pose. | *`bell_strain`* rising rope creak: self, and others within 28 m (the SPEC-0019 near range). | Rope and bell lip glow with the progress. | Channel ring with the 3 s progress. | None |
| Activation cancelled | The pose ends at once. | *`bell_slip`* short cut sound, self only. | The glow drops to dark. | The ring empties. Reason text from the existing refusal and channel-end names. | None |
| Resonance start | The Bell swings. Woken monsters play their wake reaction. | *`bell_toll`* deep toll within the Bell radius, from its direction, linear falloff. | A ground wave goes out to the 6 m circle. The circle edge stays drawn. | Within the Bell radius: banner "The Sunken Bell is ringing" and a compass direction mark, no distance, 10 s. | Light camera shake for players inside the circle only. |
| Resonance loop (20 s) | Players fight. The Bell keeps a slow swing. | *`bell_hum`* loop at the chapel (28 m). Toll strikes at 15 s, 10 s and 5 s left, within the Bell radius (SPEC-0019 accelerating pattern). | The circle fills clockwise with the meter. Its colour shows if the meter rises (gold) or falls (grey). The circle has a dark edge on pale stone (SPEC-0020). | Meter ring for players near the chapel. Text "Hold the circle" while inside, "Return to the circle" while outside and the meter falls. | None |
| Contested (rival inside) | Normal combat. | Normal combat. The hum does not duck below the toll strikes. | Rival outlines follow SPEC-0020. | No change: the meter continues (D-2). | None |
| Interrupted (meter at 0) | The Bell stops its swing. | *`bell_crack`* broken toll within the Bell radius, from its direction. | The circle breaks into fragments and fades. | Banner "The Bell falls silent", the re-arm time and "1 attempt left" for players near the chapel. | None |
| Formed (hoard unlocks) | The Bell cracks open. Its glowing hollow is the container. | *`bell_toll_final`* double toll within the Bell radius. *`core_form`* chime, 28 m. | A bright vertical flash at the Bell. The hollow glows. | Within the Bell radius: banner "The Bell breaks open" and a compass direction mark, 10 s. Prompt at the Bell: "Search the Bell". | Short haptic pulse on touch devices for players inside the circle. |
| Search and take | The existing search and take poses. | Existing search sounds, plus *`core_take`* or *`shard_take`*, 28 m. | The piece glow moves to the taker. | The existing loot side panel (SPEC-0018) shows the pieces. A refused second piece shows "You already carry a Bell piece". | None |
| Core track (first 60 s) | Core carriers move and fight as normal. Others in sight see the Core glow. | *`core_pulse`* soft chime at each pulse, within the Bell radius of each Core carrier, from its direction, no distance. | A light column at each pulse, visible in sight only. | Core carrier: "Tracked · 50 s" countdown. Players within the Bell radius: a compass direction mark at each pulse, no distance. | None |
| Track ends (after 60 s) | No change. | *`core_quiet`* low fade, Core carriers only. | The pulse column stops. The Core keeps a dim glow in sight. | Core carrier: "The Core is quiet". Other players: the compass marks stop. | None |
| Shard carried | Normal. Others in sight see a dim glow. | None: Shards are silent. | Dim glow in sight only. | Carrier: the Shard icon in the bag and on the squad roster. | None |
| Drop and take | Normal drop and take poses. | Normal item drop and take sounds. | The piece lies with its glow on the ground. | The normal drop text. The squad roster icon moves. | None |
| Carrier down or KO | Normal down or KO animation. The piece stays on the downed player or falls into the body. | Normal down cues (SPEC-0001, SPEC-0019). | The piece glow stays on the downed player or on the body. | Squad: "Bell piece carrier down". Rivals see the body glow only in sight. | None |
| Extraction with a piece | Normal extraction. | SPEC-0019 extraction result cue, then *`core_secured`* for the carrier's squad only. | The normal portal effects. | Result screen: the pieces extracted and the names of the participants who get credit. | None |
| Pieces lost at raid end | None: the raid ended. | None: the result screen replaces the raid scene. | None | The normal result screen for lost items. | None |

## 6. Acceptance criteria

Each AC names its test. The tests are new unless marked "extend".

1. **AC-1 (quiet loot)** — Given a Dormant Bell, when a player opens and loots the reliquary chest, then no `EV_TOLL` is emitted and the Bell stays Dormant. → `combat_core/tests/bell_test.cpp`
2. **AC-2 (activation)** — Given a Dormant Bell from tick 7200, when a standing player channels it for `bell_channel_ticks`, then `TOLL_BELL_START` is emitted once, the phase is Resonating, and the monster groups within `bell_wake_radius_m` wake. → `bell_test.cpp`
3. **AC-3 (refusals)** — Given each of: before tick 7200, a downed player, a busy Bell, a Spent Bell, no attempts left, out of reach, then the interact action is refused with its named reason and no state changes. An open on the hoard before the Bell is Spent is refused `locked`. → `bell_test.cpp`, extend `combat_core/tests/refusal_test.cpp`
4. **AC-4 (defense)** — Given Resonating, when 1 standing player stays inside the circle for `bell_hold_ticks`, then `TOLL_BELL_DONE` is emitted and the hoard unlocks on that tick. A downed player, a monster or a rival inside does not stop the meter from rising while a standing player is inside. → `bell_test.cpp`
5. **AC-5 (interruption)** — Given Resonating, when nobody stands inside until the meter is 0, then `TOLL_BELL_FAIL` is emitted, the hoard stays locked, and the Bell is Dormant again after 1800 ticks only for the first failure of 2 attempts. → `bell_test.cpp`
6. **AC-6 (hoard contents)** — Given the `bell_hoard` table, then every roll has 4 pieces with at least 1 Core. Over a fixed seed sample, about 1 in 6 of the other draws is a Core. A snapshot restore, a rejoin or a replay gives the same pieces. No other table, drop table, trader stock or task reward holds a Bell piece. → `bell_test.cpp`, extend `combat_core/tests/loot_draws_test.cpp`, extend `combat_core/tests/raid_data_test.cpp`
7. **AC-7 (carry, track and limits)** — Given Core carriers, then their speed is unchanged. `EV_CORE_PULSE` comes every `bell_core_pulse_ticks` for each carrier of a found-in-raid Core from the Spent tick. No pulse comes after `bell_core_track_ticks`. A Shard carrier and a carrier of a Core brought in from the Vault give no pulse. A second piece and a move into the safe slot are refused. A drop then a take moves the piece. → `bell_test.cpp`
8. **AC-8 (fall, leave, capture)** — Given a carrier, when it goes down it keeps its piece; when it is KO'd or leaves, the piece is in its body; when a rival takes it from the body, the rival carries it. → `bell_test.cpp`
9. **AC-9 (escape)** — Given carriers, standing or downed, inside an open seam's circle when the channel completes, then each carrier's result holds its piece with the found-in-raid flag. → `bell_test.cpp`, extend `combat_core/tests/seams_test.cpp`
10. **AC-10 (lost)** — Given pieces that are not extracted when the raid ends, then no record holds them. → `bell_test.cpp`
11. **AC-11 (credit)** — Given a trio where 2 members stood in the circle for 5 s and the third took a Core, when 2 members extract alive with pieces and 1 member dies, then the 2 results carry `"bell": 1` and the dead member's result carries none. A rival who takes the fourth piece and extracts gets `"bell": 1`. A player who extracts with a Core brought in from the Vault, and did nothing else, gets none. → `netcode/tests/bell_settle_test.cpp` (the multiplayer settlement test)
12. **AC-12 (no repeated credit)** — Given a settled raid, when the same result is settled again (reissue or rejoin), then no contract count moves. A participant in 2 attempts gets 1 count. → `bell_settle_test.cpp`, extend `netcode/tests/contracts_test.cpp`
13. **AC-13 (Solos)** — Given a solo raid, when 1 player rings the Bell, holds the circle and extracts with 1 piece, then the result carries `"bell": 1`, and the solo player cannot take a second piece. → `bell_test.cpp`
14. **AC-14 (trade)** — Given an extracted Core and Shard with the `Extracted` tag, then the market accepts a listing, a vendor pays 400 and 100 gold, and each barter in §3.7 accepts them at loyalty 2. → extend `netcode/tests/market_test.cpp`, extend `netcode/tests/barter_test.cpp`
15. **AC-15 (deterministic replay)** — The replay `replays/sunken_bell.json` (a trio rings the Bell, fails 1 attempt, holds the second, each member takes 1 piece, a rival kills 1 carrier and takes its piece, and the squad extracts) matches its `expect_checksum` and `expect_raid_checksum` natively and in WASM. → `combat_core/tests/replay_test.cpp`, `wasm/verify_determinism.mjs`
16. **AC-16 (online)** — Given 2 allies and 1 rival client in an online raid, then every client shows the same Bell phase and meter. Only clients within `bell_sound_m` get the toll mark and the Core pulses. No client gets a pulse after the track ends. → extend `web/tests/feel/multiplayer.feel.ts`
17. **AC-17 (presentation)** — Given each event in §4.5, then the client trace shows the §5 cue, and with sound muted the compass mark and banner still show. → extend `web/tests/feel/client_trace.feel.ts`, extend `web/tests/audio.spec.ts`
18. **AC-18 (map)** — Given the Rupture Valley source, when it compiles, then the arena's `raid.objectives` block holds the Bell, the hoard chest is at the Bell with table `bell_hoard`, the Bell's circle is inside room 12, and the doorways `N.chapel-wr_b`, `N.chapel-er_b`, `N.fore-chapel` and `N.chapel-cause` are unchanged. → extend `web/tests/map.spec.ts`, extend `web/tests/mapEditor.spec.ts`
19. **AC-19 (playtest)** — The playtest in §7.3 records, for each squad run, the route before and after the toll, whether the party changed its route, and how the pieces were shared. → manual playtest record

## 7. Test plan

### 7.1 Impact areas (after agreement only)

This draft is documentation only: 0 builds, 0 tests. The implementation touches these areas of [docs/test-impact-map.md](../test-impact-map.md):

- `combat-core` (`combat_core/**`, `poses/**`, `replays/**`): native, WASM, determinism, `ctest`.
- `netcode` (protocol bump, `RaidCounts`, settlement, market, barter).
- `poses` (`items.json` items and the `bell_hoard` table, `balance.json` prices, `merchants.json` barters, `contracts.json`).
- `map` (Rupture Valley source, compiler, Map Studio).
- Client presentation and HUD: the 3 Playwright viewports `1920x1080`, `1280x720` and `844x390 ?touch=1`.

Run 1 combined verification pass with SPEC-0019, SPEC-0020, SPEC-0021 and the #74 plan when they change the same areas (AGENTS.md principle 10). Run the heavy suites on the linked "mini" machine.

### 7.2 New tests

- `combat_core/tests/bell_test.cpp`: AC-1 to AC-10 and AC-13.
- `netcode/tests/bell_settle_test.cpp`: AC-11 and AC-12.
- `replays/sunken_bell.json`: AC-15.

### 7.3 Manual playtest script

Use Rupture Valley, Trios, equal gear. Record a squad's route on the full map before and after each toll.

1. **Quiet loot.** A trio enters the chapel and loots the reliquary without ringing. Record the time in the room and the exit route.
2. **Uncontested defense.** A trio rings the Bell with no rival near. Record where each player stands, the meter time, who takes which piece and the retreat route.
3. **Contested defense.** A second trio starts 60–90 m from the chapel. Ring the Bell. Record when the rivals turn toward the toll, which approach they use, and whether the defense fails.
4. **Retreat and capture.** After formation, the squad retreats through the north doorway. The rivals try to capture pieces. Record whether the rivals follow a Core after the 60 s track ends, and record drops, downs and extractions.
5. **Solo.** 1 solo player rings and holds the Bell. Record whether a solo can finish the 20 s, and which piece it takes.

After each run, ask each player privately: "Did the Bell change your plan? Was your share worth the risk? What will you do next time?"

## 8. Out of scope / open questions

Out of scope: a new biome, other maps, story dialogue, Faction quest rewards, a new monster kind, crafting, Bell pieces in other loot tables, and any change to portal timing (#74 plan).

### 8.1 Decided (Pablo, 2026-12-12)

| ID | Decision | Result |
|---|---|---|
| D-1 | Bell position and room access | (0, −56), all 4 doorways open. Claude chose this; Pablo delegated the choice. |
| D-2 | Rival inside the circle | No pause. The shared meter continues (#1215 rule). |
| D-3 | Earliest ring time | 2 min (7200 ticks) |
| D-4 | Attempts and re-arm | 2 attempts, 30 s re-arm |
| D-5 | Carrier and monsters | No slow-down, all actions allowed. Cores are tracked for 60 s, then silent. The event is loud within a radius. Wake nearby groups only, no new spawns. |
| D-6 | Handoff | No give action. Players drop a piece on the floor and another player takes it. |
| D-7 | Uniqueness and disconnect | More than 1 Core can drop. Pieces are regular items. A disconnect follows the normal item rules. |
| D-8 | Use and values | Market and barter. Core 800 gold, Shard 200 gold, the barters in §3.7, daily 300 gold and 1 reputation. Claude proposed the values; Pablo delegated them. Tune after the playtest. |
| D-9 | Credit | A player who dies gets no credit. Only participants who extract alive get credit. Presence 5 s. |
| D-12 | Pieces and the per-player limit | 4 pieces (1 Core for certain, each other piece a Core 1 time in 6), 1 piece a player |
| D-13 | Sound radius | 120 m |
| D-11 | GDD | Update the GDD with every change. Done in §6.3, with the entry `docs/gdd-changes/2026-12-12-sunken-bell-shared-squad-objective.md`. |
| D-14 | Safe Pocket | No. Bell pieces cannot go in the Safe Pocket. |
| — | Reward shape | Split the reward so the whole squad can take a share (reference: ARC Raiders' large machines) |

### 8.2 Open

| ID | Decision | Options | Proposed default | Owner | Blocks |
|---|---|---|---|---|---|
| D-10 | Audio and art | The broken Bell as a container; piece models; sound assets | Art and sounds from the asset pipeline | Hiran, with SPEC-0019 owner | Assets |

## 9. Changelog

- 2026-12-12 — Pablo decided D-11 (update the GDD) and D-14 (no Safe Pocket). GDD §6.3 now describes the Bell; entry `docs/gdd-changes/2026-12-12-sunken-bell-shared-squad-objective.md`.
- 2026-12-12 — Pablo decided D-1 (Claude's choice), D-2, D-4, D-6 and D-7. The Core is now a regular item: the Bell becomes a locked hoard chest with the `bell_hoard` table, and more than 1 Core can drop. The unique-item tracking is removed. D-14 (Safe Pocket) is new.
- 2026-12-12 — Pablo decided D-12 (1 Core + 3 Shards, 1 piece a player) and D-13 (120 m), and delegated D-8 values: Core 800, Shard 200, barters in §3.7. Reviewer name corrected to Hiran.
- 2026-12-12 — Pablo's decisions: ring from 2 min; no carrier slow-down; the Core tracked for 60 s and then silent; the event loud within a radius; the reward split into 1 Core and Shards; the pieces tradable; no credit for players who die. Added §1 "In short". No map, code, data, GDD or index change.
- 2026-12-11 — Draft. Code-checked against `8d15f1b`. No map, code, data, GDD or index change.
