# SPEC-0023: Practice ally bots regroup, protect, retreat and attempt safe revives

| Field | Value |
|---|---|
| Status | Draft from [PR #82](https://github.com/nycrew-studios/riftide/pull/82). Local tests enable the prototype. |
| Owner | Pablo |
| Reviewers | (none yet) |
| Created | 2026-12-11 |
| GDD sections | §3.3 (downed state and squad recovery), §7.1 (Trios queue: bot fill on Frontier maps only) |
| Tracking | [#72](https://github.com/nycrew-studios/riftide/issues/72). Follows #66 (squad sizes in local bot raids), #69 (squad signals and the rally ping) and #71 ([SPEC-0003](0003-healing-stone.md)). Uses [SPEC-0001](0001-downed-and-revive-feel.md) revive rules. Epic #26. |

## 1. Problem

Gameplay review, 2026-12-11, `8d15f1b`: in the Citadel Grounds recording, both bot teammates looted while the player had 59 HP. The review asks for 3 basic priorities: follow a rally ping, protect an endangered teammate, and attempt a safe revive before looting.

Code audit at `8d15f1b`:

- **Bots have no squad logic.** A bot targets the nearest opponent that it perceives ([bots.cpp](../../combat_core/src/bots.cpp)). With no opponent known, it drinks, loots, leaves or roams ([bots_raid.cpp](../../combat_core/src/bots_raid.cpp)). No rule reads the state of a squadmate. A bot loots while a squadmate is in a fight that the bot does not perceive.
- **Bots never revive.** No bot sends `RAID_REVIVE`. A downed bot crawls to the nearest seam.
- **Rival bots can finish downed players.** `levels.normal` and `levels.hard` have `finish_downed: true` ([raid.json](../../poses/raid.json) `bots`).
- **Bots cannot read pings.** A team ping is presentation only. The host relays it to teammates ([raid_host.cpp](../../netcode/src/raid_host.cpp), `on_team_ping`). The sim never sees it, so a bot cannot follow it.
- **Perception is limited and deterministic.** `sight_m` 20, `view_deg` 120, `hear_m` 12, `memory_ticks` 300, rock blocks sight, and a team flare reveals. Every draw uses the bot's own rng. The bot state joins `raid_checksum()`.
- **Bot fill is Frontier only.** A high-risk map sets `allowBotFill: false`, and the Dive screen disables "Fill squad" ([diveParty.ts](../../web/src/ui/meta/diveParty.ts)).
- **Ally bots are on team 1** with the hero ([botRoster.ts](../../web/src/sim/botRoster.ts)). Squad sizes are the subject of #66.

## 2. References

| Game | What it does | What we take | What we skip |
|---|---|---|---|
| **Apex Legends** (bot practice) | Practice bots show the basic loop to a new player. | Bots that show the right habit: regroup, cover, revive. | Bots that play for the player. |
| **Arc Raiders** | A downed raider waits for a squadmate who decides when it is safe. | A revive only when no threat is known. | (none) |
| **Deep Rock Galactic** (Bosco, the solo drone) | A helper revives the player and follows orders. | A bot that answers one simple order (rally). | A bot that revives with no risk. Our bot uses the same channel and the same interrupts as a person. |

## 3. Player-facing behaviour

### 3.1 Who has this behaviour

- **Ally bots:** a bot on the same team as at least one human player. These are the practice squadmates and the Trios fill bots.
- **Rival bot squads:** they get the same logic in a second step, after the ally bots pass the playtest (AC-12). Until then, `bots.ally.rival_squads` is `false` (Q3, Pablo, 2026-12-12).
- **Solos:** no squadmates, so no change. A Solo raid plays as today.
- **Maps:** only maps that allow bot fill (Frontier). No change on high-risk maps, because they have no bots.

### 3.2 Priorities

Each tick, an ally bot takes the first goal that applies. It decides from last tick's state, as today.

1. **Drink.** As today: below `heal_below_permille`, safe for `heal_safe_ticks`, with a tonic.
2. **Retreat.** Its health is below `ally.retreat_below_permille` and it perceives an opponent. It moves away from the opponent toward the nearest standing squadmate. With no squadmate standing, it moves toward the nearest seam, as the "leave" goal does today.
3. **Revive.** A squadmate is down within `ally.revive_seek_m` and the revive is safe (§3.3). It walks to the squadmate and revives it.
4. **Protect.** A squadmate within `ally.protect_m` is endangered (§3.4). It moves to that squadmate and fights the nearest opponent it perceives within `ally.protect_radius_m` of that squadmate.
5. **Fight.** It perceives an opponent. As today.
6. **Regroup.** A rally ping from a squadmate is live (blocked on #69, §3.5). It walks to within `ally.rally_stand_m` of the ping.
7. **Stay near.** It is farther than `ally.follow_max_m` from the nearest human squadmate. It walks toward that squadmate.
8. **Loot, leave or roam.** As today.

### 3.3 A safe revive

- **Safe** means all of these are true:
  - The bot perceives no opponent within `ally.revive_safe_m` of the downed squadmate.
  - Nothing hit the bot for `ally.revive_clear_ticks`.
  - Nothing hit the downed squadmate for `ally.revive_clear_ticks`.
- **Not safe:** the bot does not start the revive. It protects the downed squadmate (goal 4) until the revive is safe or the squadmate is out.
- **During the channel:** the bot stands still, as a person must. If it perceives an opponent within `ally.revive_abort_m` of the downed squadmate, it sends `revive_stop` and fights. A hit ends the channel by the sim rule, as for a person.
- **Healing stone:** an ally bot uses a carried stone for a squadmate revive (3 s), by the same rule as a person ([SPEC-0003](0003-healing-stone.md) Q8, Pablo, 2026-12-12).
- **Rules:** the sim's revive rules apply with no exception. The channel, the reach, the interrupts and the healing stone ([SPEC-0003](0003-healing-stone.md)) are the same as for a person. A bot never revives a stranger.

### 3.4 An endangered squadmate

A squadmate is endangered when at least one of these is true:

- An opponent hit it within the last `ally.protect_recent_ticks`.
- Its health is below `ally.protect_below_permille` and the bot perceives an opponent within `ally.protect_radius_m` of it.

The bot learns of a hit on a squadmate in 2 ways only: the bot hears it (within `hear_m`), or the squad panel shows the health drop. A human squadmate also sees the squad panel.

### 3.5 Rally ping (blocked on #69)

- A rally ping must reach the sim as a deterministic raid action of the team. Today it is a presentation message only.
- When #69 defines the ping, an ally bot follows a rally ping from a squadmate for `ally.rally_ticks`, or until it arrives.
- Danger, focus and retreat pings are out of scope for this spec. The bot can read them later through the same action.

### 3.6 Resume the previous task

- When the bot leaves "loot", "leave" or "roam" for goals 2 to 7, it keeps that goal and its target (chest, body or seam).
- After `ally.resume_after_ticks` with no goal from 2 to 7, it goes back to the kept goal and target if they are still valid.

### 3.7 Available information only

A bot uses only what a human squadmate in its place could know:

- its own sight, hearing and memory, with rock, smoke and flares as today;
- the squad panel: squadmate health, downed state and position;
- team pings, when #69 makes them sim actions.

A bot does not use the positions of opponents that it does not perceive. A hidden rival behind rock does not stop a revive. This is correct: a person would not know either.

### 3.8 A downed bot crawls toward its squad

- A downed bot with ally logic crawls toward the nearest standing squadmate within `ally.revive_seek_m`. It stops when it is within `down.revive_reach_m` of that squadmate.
- With no standing squadmate in that range, it crawls to the nearest seam, as today.
- The crawl costs bleed as for a person (SPEC-0001 AC-8). Q4, Pablo, 2026-12-12.

### 3.9 What players see

- The ally bots move with the squad, cover a fight and revive when it is calm.
- A practice label stays on bot squadmates (#66 owns the label).
- No new HUD. Ping acknowledgement belongs to #69.

## 4. Rules & tunables (sim)

All new keys go in a new `ally` object inside `poses/raid.json` `bots`. Unknown keys are refused, as today. Times are ticks at 60 Hz.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Turn on | `bots.ally.enabled` | `true` | `true`, `false` | `false` restores today's bots exactly. |
| Retreat threshold | `bots.ally.retreat_below_permille` | 300 | 0–1000 | Same value as today's `leave_below_permille`. |
| Revive search | `bots.ally.revive_seek_m` | 30 | 0–60 | Walk distance to a downed squadmate. |
| Revive safe radius | `bots.ally.revive_safe_m` | 10 | 0–30 | No perceived opponent this close to the downed squadmate. |
| Revive clear time | `bots.ally.revive_clear_ticks` | 60 (1 s) | 0–600 | No hit on the bot or the downed squadmate for this long. |
| Revive abort radius | `bots.ally.revive_abort_m` | 6 | 0–`revive_safe_m` | Stops the channel when an opponent comes this close. |
| Protect range | `bots.ally.protect_m` | 25 | 0–60 | Distance to an endangered squadmate. |
| Protect radius | `bots.ally.protect_radius_m` | 8 | 0–20 | Opponents this close to the squadmate are the threat. |
| Protect recent hit | `bots.ally.protect_recent_ticks` | 90 (1.5 s) | 0–600 | A hit on a squadmate in this time. |
| Protect health | `bots.ally.protect_below_permille` | 600 | 0–1000 | The squadmate's health share. |
| Follow distance | `bots.ally.follow_max_m` | 25 | 5–100 | Distance to the nearest human squadmate. |
| Rally stand | `bots.ally.rally_stand_m` | 3 | 0.5–10 | Blocked on #69. |
| Rally length | `bots.ally.rally_ticks` | 600 (10 s) | 60–3600 | Blocked on #69. |
| Resume delay | `bots.ally.resume_after_ticks` | 180 (3 s) | 0–1800 | Calm time before the old goal comes back. |
| Rival squads | `bots.ally.rival_squads` | `false` | `true`, `false` | Step 2: `true` gives rival bot squads the same logic. Set only after AC-12 passes. |

Rules the sim enforces:

1. [BotGoal](../../combat_core/include/combat/bots.h) adds retreat, revive, protect, regroup and follow. A downed bot can crawl to a squadmate. The previous goal uses a spare field in `BotPlayer`. The original target and the remaining delay stay in `BotRaid`.
2. A bot sends only the actions a person can send: move input, commands, `revive`, `revive_stop`. The revive rules in [downed.cpp](../../combat_core/src/downed.cpp) decide the result.
3. The decision reads only last tick's state, the bot's perception and the squad data in §3.7. It draws only from the bot's own rng, and only where today's rules draw.
4. The new `BotRaid` fields join `raid_checksum()` as the raid tail does today. With `ally.enabled` `false`, every checksum is unchanged.
5. No new event is needed. The goal is readable for tests and the debug view, as `BotGoal` is today.

## 5. Feel matrix

Bots use the existing animations, sounds and HUD of a person who does the same action. Sound belongs to #67 and pings to #69.

| Phase | Animation (self / others see) | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Retreat | Existing run | Existing footsteps | None: a run needs no effect | None: the squad panel shows its health | None: it is not the player |
| Revive start | `Revive_Kneel_In` (SPEC-0001) | As SPEC-0001 | Revive ring (SPEC-0001) | "Being revived by {bot}" (SPEC-0017 action bar) | As SPEC-0001 for the downed player |
| Revive aborted | Kneel out (fast) | Cut sting (SPEC-0001) | Ring shatters red | Cause "released" on the downed player's bar | None |
| Protect | Existing run and attacks | Existing combat sounds | None: the fight shows it | None | None |
| Regroup (rally) | Existing run | None new: #69 owns the ping cue | Ping marker (#69) | Acknowledgement (#69) | None |
| Resume task | Existing walk | None | None | None | None |

## 6. Acceptance criteria

Test harness at `8d15f1b`: the `combat_core` GoogleTest suite is not built by `make` or CI (`-DCOMBAT_TESTS=OFF`), and `game/tests/scripts/` does not exist. Pablo decided to keep sim tests in the Vitest feel harness (Q7, 2026-12-12). So:

- **Named scenarios** are replay scripts `replays/bot_ally_<case>.json`, with bots (`"bot": "normal"`) and `expect_raid_checksum`. `node wasm/verify_determinism.mjs` compares the native and WASM checksums.
- **Behaviour checks** use [allyBots.spec.ts](../../web/tests/feel/allyBots.spec.ts). The existing raid launcher creates a real bot. The scenario supplies the test arena and settings.

1. **AC-1 (off is today):** Given `bots.ally.enabled` `false`, when the existing replays and bot suites run, then every checksum and count is unchanged → `node wasm/verify_determinism.mjs`, `web/tests/wasm.spec.ts`.
2. **AC-2 (safe rescue):** Given a downed squadmate 15 m away and no opponent perceived, then the bot sends `revive` within 600 ticks and the revive ends `done` → `allyBots.spec.ts`, `replays/bot_ally_safe_rescue.json`.
3. **AC-3 (dangerous rescue ignored):** Given a downed squadmate and a perceived rival 5 m from it, then the bot sends no `revive` while the rival is within `revive_safe_m`. It fights the rival. When the rival is out and `revive_clear_ticks` pass, it revives → `allyBots.spec.ts`, `replays/bot_ally_dangerous_rescue.json`.
4. **AC-4 (interrupted rescue):** Given a running bot revive, when a rival comes within `revive_abort_m`, then the bot sends `revive_stop` (`revive_end released`) and fights. After the rival is out, it starts the revive again → `allyBots.spec.ts`, `replays/bot_ally_interrupted_rescue.json`.
5. **AC-5 (only available information):** Given a rival behind rock that the bot does not perceive, then the bot starts the revive as in AC-2 → `allyBots.spec.ts`.
6. **AC-6 (protect):** Given a bot that loots and a human squadmate within 25 m whom a rival hits, then within `protect_recent_ticks` + the bot's `reaction_ticks` the bot leaves the chest and moves to the squadmate → `allyBots.spec.ts`, `replays/bot_ally_protect.json`.
7. **AC-7 (retreat):** Given a bot below 30% health that perceives a rival, then it moves away from the rival and toward the nearest standing squadmate → `allyBots.spec.ts`, `replays/bot_ally_retreat.json`.
8. **AC-8 (return to looting):** Given AC-6, when the rival is out and `resume_after_ticks` pass, then the bot goes back to the same chest and takes the next item → `allyBots.spec.ts`, `replays/bot_ally_resume_loot.json`.
9. **AC-9 (determinism):** Given each `replays/bot_ally_*.json`, then 2 runs give the same raid checksum, and the native and WASM checksums agree → `node wasm/verify_determinism.mjs`.
10. **AC-10 (Solo and Frontier):** Given a Solo raid, then no bot gets an ally goal. Given a high-risk map, then the local raid adds no bots → `allyBots.spec.ts`, `web/tests/raidPacing.spec.ts` (with #66).
11. **AC-11 (rally, blocked on #69):** Given a rally ping as a sim action, then an ally bot that is not fighting or reviving walks to within `rally_stand_m` of it → `allyBots.spec.ts`, `replays/bot_ally_rally.json`.
12. **AC-12 (playtest):** In a practice raid with 2 ally bots, a new player sees a bot revive in a calm moment and sees both bots come to a fight. Record 4 raids.
13. **AC-13 (downed bot crawls to its squad):** Given a downed ally bot and a standing squadmate 10 m away, then the bot crawls toward the squadmate and stops within `down.revive_reach_m`. Given no standing squadmate within `revive_seek_m`, then it crawls to the nearest seam → `allyBots.spec.ts`, `replays/bot_ally_crawl_to_squad.json`
14. **AC-14 (step 2, rival squads):** Given `rival_squads` `true`, a rival bot squad passes AC-2 to AC-8 against its own downed squadmates. Given `false`, rival bots behave as today → `allyBots.spec.ts`

## 7. Test plan

- **Impact areas** (`make test-plan`): `combat_core` (bots, raid checksum), `poses/raid.json`, `wasm` (test-only scenario export). No HUD change in this spec.
- **New tests** include `web/tests/feel/allyBots.spec.ts`, `web/tests/feel/allyConfig.spec.ts` and the `replays/bot_ally_*.json` files.
- **Combined pass:** run once with the #66 roster change, because both touch local bot raids.
- **Manual playtest (4 steps):**
  1. Start a Frontier practice raid with 2 ally bots.
  2. Fight a rival squad near a chest. Check that both bots leave the chest and come to the fight.
  3. Go down in a calm room. Check that a bot revives within 10 s. Go down again with a rival in sight. Check that the bot fights first.
  4. Win the fight. Check that the bots go back to their chests.

## 8. Out of scope / open questions

Nothing here changes player behaviour before Pablo agrees.

- [x] **Q1:** The priorities in §3.2 are correct: survival first, then revive, then protect, then fight, then rally. Pablo, 2026-12-12.
- [x] **Q2:** A bot stops a running revive when a rival comes within `revive_abort_m` (6 m). Pablo, 2026-12-12.
- [x] **Q3:** Rival bot squads get the same logic in a second step, after the ally bots pass the playtest (`rival_squads`, AC-14). Pablo, 2026-12-12.
- [x] **Q4:** A downed bot crawls toward a standing squadmate within `revive_seek_m`, else to the nearest seam (§3.8, AC-13). Pablo, 2026-12-12.
- [ ] **Q5 (#69 owner):** The rally ping must become a deterministic raid action of the team. AC-11 waits for it.
- [ ] **Local play (project owner)**. Confirm activation before changing the default from disabled to enabled.
- [ ] **Map access (project owner)**. Confirm whether the offline launcher must disable practice bots in Obsidian Citadel. The current local roster tests use this map.
- [x] **Q6:** Bot difficulty levels do not change the ally logic. Only today's fight values change with the level. Pablo, 2026-12-12.
- [x] **Q7:** Sim tests stay in the Vitest feel harness. The `combat_core` GoogleTest suite is not restored for this work. Pablo, 2026-12-12.

Out of scope: team sizes and the practice label (#66), ping design (#69), bot sounds (#67), stranger revives by bots, bot use of the class signals in [SPEC-0022](0022-class-cooperation-openings.md).

## 9. Changelog

- 2026-12-11 — Draft from issue #72 and the 2026-12-11 gameplay review. Code audit at `8d15f1b`.
- 2026-12-12 — Pablo's decisions: Q1 (priorities), Q2 (stop at 6 m), Q3 (rival squads in step 2, `rival_squads`, AC-14), Q4 (crawl toward the squad, §3.8, AC-13) and Q7 (feel harness). Q5 and Q6 stay open.
- 2026-12-12 — Q6 decided by Pablo: difficulty levels do not change the ally logic. A bot uses a carried healing stone for a squadmate revive (SPEC-0003 Q8). Q5 waits for #69.
