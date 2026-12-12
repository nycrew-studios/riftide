# SPEC-0028 — Extraction discovery and contested timing

| Field | Value |
|---|---|
| Status | Draft experiment plan. |
| Owner | Pablo |
| Reviewers | Hiran (HUD, compass), Adil (maps, seams) |
| Created | 2026-12-11 |
| GDD sections | [§7.2](../gdd.md) "Staggered & Contested 2-Stage Extraction Portals", [§2](../gdd.md) (loop) |
| Tracking | [#74](https://github.com/nycrew-studios/riftide/issues/74) · P2. Related: [#25](https://github.com/nycrew-studios/riftide/issues/25), sounds from [#67](https://github.com/nycrew-studios/riftide/issues/67) (SPEC-0027 draft), signals from [#69](https://github.com/nycrew-studios/riftide/issues/69) (SPEC-0021 draft), objective from [#73](https://github.com/nycrew-studios/riftide/issues/73) (SPEC-0024 draft) |

This plan changes no player behaviour. The current timings are the baseline and stay the default until the team decides. The code check used revision `8d15f1b`. Where the local review and the code differ, this plan follows the code.

## 1. Questions

1. **Discovery.** Do players make more route decisions when the compass gives a rough direction after a portal becomes audible, instead of an exact bearing and distance at all times?
2. **Charge length.** Does a 35 s charge make fewer idle seconds and the same number of contests as the 60 s baseline?
3. **Contest rules.** Do the shared escape rule and the 5 s channel stay clear and fair with standing and downed allies, rivals, interruptions, simultaneous exits and late arrivals?

## 2. Baseline (the control arm)

### 2.1 Sim numbers

| Tunable | File · key | Value | Note |
|---|---|---|---|
| First trigger | `poses/balance.json` · `raid.seam.first_tear_tick` | 10800 (3 min) | Rupture Valley uses preset `loop_test`: also 10800, raid 43200 (12 min) |
| Charge | `raid.seam.charge_ticks` | 3600 (60 s) | GDD §7.2 |
| Open window | `raid.seam.open_ticks` | 3600 (60 s) | |
| Shut (cooldown) | `raid.seam.shut_ticks` | 7200 (2 min) | |
| Final channel | `raid.seam.channel_ticks` | 300 (5 s) | **Constant in every arm** |
| Extract circle | `poses/raid.json` · `seam.extract_radius_m` | 3.0 m | **Constant in every arm** |
| Trigger reach | `seam.reach_m` | 2.5 m | Constant |
| Beacon range | `seam.sound_m` | 180 m | Linear falloff to silence (`web/src/feedback/sfxMix.ts`) |

The shared escape rule (`combat_core/src/seams.cpp`): when the 5 s channel completes, every live player of any squad inside the 3.0 m circle extracts, standing or downed. Then the seam shuts. This plan keeps the rule in every arm.

### 2.2 Client discovery today

- The edge compass (`web/src/ui/extractionCompass.ts`) shows **every** seam in **every** state except shut, also dormant ("SEALED"). Each marker has an exact bearing and an exact distance in metres. It hides a seam closer than 12 m.
- The full map (`web/src/ui/fullMap.ts`) and the minimap (`web/src/ui/minimap.ts`) draw no seam. This agrees with GDD §7.2.
- The raid brief (`web/src/ui/deploy/briefData.ts`) says: "A rift tear hums. Follow the sound: tears are never on your map." The compass contradicts this text.
- The charge beacon pulses every `2.35 − 1.6 × progress` s (`web/src/main.ts`), heard to 180 m.

### 2.3 Recorded baseline (local review, `exit` recording, uncontested)

| Event | Tick | Time from the trigger |
|---|---|---|
| `SEAM_CHARGE` | 10823 | 0 s |
| `SEAM_OPEN` | 14423 | 60.0 s |
| `SEAM_CHANNEL` | 14496 | 61.2 s |
| `SEAM_CHANNEL_END`, 2 × `EXTRACT`, `SEAM_SHUT` | 14795 | 66.2 s |

The 2 players waited 60 s with no contest. This is 1 scripted run. It shows the cost of an empty wait. It does not show the value of a contest.

### 2.4 Code findings that affect the experiment

1. **Hard-coded 60 s text.** `web/src/ui/killFeed.ts:105` ("Alert Sent (60s)"), `web/src/main.ts:397` and `web/src/main.ts:547` show 60 s whatever `charge_ticks` is. A 35 s arm shows false text until these read `SeamInfo.chargeTicksTotal`.
2. **Hard-coded 5 s and 180 m.** `resolveSeamPhase` uses 5 s for the channel countdown. The beacon calls use `maxDistM: 180`. Both agree with the data today. They must read the data if a later change moves them.
3. **Per-seam unlock times are not used.** Rupture Valley's seams have `unlockSec` 180 (early) and 420 (late). Only `web/src/world/mapTypes.ts` declares the key. The compiler and the sim do not read it, so all seams use 1 global `first_tear_tick`. GDD §7.2 describes early and late portals. This plan does not test it. D-6 records it.

## 3. Arms

Run the 2 experiments in **separate sessions**. Do not change discovery and charge length in the same session.

### 3.1 Experiment A: discovery (charge fixed at 60 s)

| Arm | Before the portal is audible | After it is audible (charging or open, listener within `seam.sound_m`) | After discovery |
|---|---|---|---|
| **A0 control** | Exact bearing and distance to every seam, also dormant | Same | Same |
| **A1 direction** | No marker for a dormant seam | A direction chevron with no distance, and the phase | Exact distance. Discovery is: the seam is in the player's sight, or the player stood within 30 m of it, or a squadmate pinged it. |
| **A2 beacon only** | No marker | No compass marker. The beacon sound, and its visual equivalent (below). | Exact distance after discovery, as A1 |

**Visual equivalent for players without sound (A1 and A2).** At each beacon pulse, show a short arc at the screen edge in the direction of the portal. Use the same linear falloff as the sound for its opacity. Add a caption: "Portal charging · north-east". Use the cue pairs of SPEC-0027 and SPEC-0034. A muted player must get the same direction information at the same time as a player with sound.

**Teammate marking.** Use the existing full-map ping and the SPEC-0021 direct signals when they exist. A ping on a portal counts as discovery for the squad in A1 and A2.

### 3.2 Experiment B: charge length (discovery fixed at A0)

| Arm | `seam.charge_ticks` | Everything else |
|---|---|---|
| **B60 control** | 3600 (60 s) | Baseline |
| **B35** | 2100 (35 s) | Baseline. `channel_ticks` 300 and `extract_radius_m` 3.0 do not change. |

Set B35 through the raid override file (#623, `World::load_raid_overrides`, key `raid.seam.charge_ticks`), so the shared `poses/balance.json` stays at 60 s.

### 3.3 Contest scenarios (in every arm)

Each scenario has an expected result from the current rules. The replay in §5.1 proves each one.

| # | Scenario | Expected result (current rules) |
|---|---|---|
| S1 | A standing ally is inside the circle when the channel completes | The ally extracts with the channeller. |
| S2 | A downed ally crawls into the circle before completion | The downed ally extracts. A downed player can also start the channel (#1088). |
| S3 | A rival stands inside the circle at completion | The rival extracts too. This is the shared escape rule. |
| S4 | The channeller is hit (also the hit that downs it), moves, uses a command on `channel_interrupts`, is KO'd or leaves the reach | The channel ends with its `ChannelEnd` reason. The seam stays open. Another player can start a new channel. |
| S5a | 2 players press the trigger on 1 open seam on the same tick | The first action in push order channels. The other is refused `busy`. |
| S5b | 2 seams complete on the same tick | Each seam extracts its own circle, in seam index order, then players by slot. |
| S6a | A player enters the circle during the channel | The player extracts if inside at completion. |
| S6b | A player arrives after the seam shut | The player stays in the raid. The seam is shut for `shut_ticks`. |

## 4. Measures

Read every measure from the host's raid recording and the client trace. The analysis runs offline. It writes no sim state and moves no checksum.

| Measure | Definition |
|---|---|
| Idle time | Seconds a player is within 15 m of a charging or open portal, and deals no hit and takes no hit |
| Approaches | Entries of a rival squad into the 40 m circle around a charging or open portal |
| Interruptions | `SEAM_CHANNEL_END` events with a reason other than completion, by reason |
| Route changes | A squad's heading turns more than 45° toward a portal within 10 s after the portal becomes audible, is shown on the compass or is pinged |
| Position changes | Moves of more than 8 m by a player near the portal during charge and open, outside a fight |
| Wait to channel | Time from `SEAM_OPEN` to the first `SEAM_CHANNEL` |
| Outcome | Players extracted per portal, by squad; downs and KOs within 40 m during charge and open |

The review's question for B is: does the arm make more decisions? A decision is an approach, an interruption, a route change or a position change.

## 5. Verification

### 5.1 Deterministic `seams` replay

- `replays/seams_contested.json`: 2 squads on a seam test level. It covers S1 to S6 in 1 script: a trigger, the 60 s charge, a downed ally crawling in, a rival in the circle, 1 interrupted channel (hit), a busy refusal, a restarted channel, a group extraction and a late arrival after the shut. It pins `expect_checksum` and `expect_raid_checksum`.
- `replays/seams_contested_35s.json`: the same inputs with the override `raid.seam.charge_ticks` 2100, so B35 has its own pinned result. If a replay script cannot carry an override file today, the implementer adds that support or uses a seam test level with its own preset.
- Both run in `combat_core/tests/replay_test.cpp` and `wasm/verify_determinism.mjs`.

### 5.2 `web/tests/full_map.spec.ts` coverage

1. The full map and the minimap draw no portal marker in any seam state.
2. A squad ping on a portal position still works.
3. For each arm, the compass functions give the table in §3.1: no dormant marker in A1 and A2, a direction with no distance before discovery, an exact distance after discovery or a ping.

Extend `web/tests/epic11_hud_queues.spec.ts` (kill feed) and `web/tests/playtest_fixes.spec.ts` (`resolveSeamPhase`) so the charge and channel texts read the data for 60 s and 35 s.

### 5.3 Sounds

Reuse the extraction sounds of #67 (SPEC-0027 draft): the accelerating beacon, `exit_latch`, `exit_tick` at 4, 3, 2 and 1 s left, `exit_close`, `exit_cut` and `extract_success`. This plan adds no sound.

### 5.4 Human contested extraction test

1. Use Rupture Valley, preset `loop_test`, Trios, equal gear, voice chat fixed for the whole session (D-4).
2. Use 2 lobbies of 4 trios (24 players, 8 trios). Include 4 groups of friends and 4 new groups.
3. Run 4 raids a lobby for each experiment. Reverse the arm order between the 2 lobbies.
4. Record every raid with the host recording and the client trace on 1 client a squad.
5. After each raid, ask each player privately: "Why did you go to that portal? Did you wait, fight or leave?"
6. Run experiment A and experiment B on different days.

The review proposes these sizes for a small pilot. The thresholds below are proposals, not decisions.

### 5.5 Decision rule (proposal)

- Keep 60 s if B35 does not give at least 20 % fewer idle seconds a portal **and** at least the same number of approaches and interruptions a portal.
- Keep 60 s if the result is not clear.
- For discovery, prefer the arm with more route changes and no rise in players who never find a portal before the timer ends.

## 6. Prerequisite work (after agreement only)

1. Make the 3 "60s" texts and the compass channel countdown read the data (§2.4 items 1 and 2).
2. Add the discovery arms behind a setting that only a playtest build can change. The default stays A0.
3. Add the 2 replays and the `full_map.spec.ts` coverage.
4. Write the offline analysis for §4.

Impact areas: `combat-core` (replays only), client HUD (3 Playwright viewports: `1920x1080`, `1280x720`, `844x390 ?touch=1`). Run 1 combined verification pass with SPEC-0027, SPEC-0021 and SPEC-0024 when they touch the same areas.

## 7. Out of scope

- A change to the 5 s channel, the 3.0 m circle or the shared escape rule.
- Per-seam unlock times (D-6).
- Changes to damage or combat balance. The review asks to test those in separate sessions.

## 8. Open decisions

| ID | Decision | Owner | Blocks |
|---|---|---|---|
| D-1 | Which discovery arms to test (A1, A2 or both), and the discovery radius (proposal 30 m) | Hiran | Experiment A |
| D-2 | Whether a dormant seam gets any cue before it is triggered. The brief says no. The compass says yes. | Pablo | Experiment A, brief text |
| D-3 | The B35 value (35 s) and the decision thresholds in §5.5 | Pablo | Experiment B |
| D-4 | Voice chat in these sessions: fixed on, fixed off, or alternated as the review proposes | Pablo | Both |
| D-5 | Spec number and whether this plan becomes a full spec before the playtest | Pablo (coordinator) | Review |
| D-6 | Whether to implement GDD §7.2 early and late portals (`unlockSec`) as a separate spec | Adil | None for this plan |
| D-7 | Whether the A1 discovery rule also applies to the Sunken Bell carrier pulse (SPEC-0024) | Hiran | SPEC-0024 D-10 |

## 9. Changelog

- 2026-12-11 — Draft experiment plan. Code-checked against `8d15f1b`. No map, code, data, GDD or index change.
