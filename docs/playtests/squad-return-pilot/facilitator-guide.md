# Squad return pilot: facilitator guide

| Field | Value |
|---|---|
| Status | Approved by Pablo on 2026-12-12, with strong bot squads added (§3.4). The map waits until the maps are ready. Recruitment is pending. No player was recruited or contacted. |
| Issue | [#78](https://github.com/nycrew-studios/riftide/issues/78) |
| Owner | Pablo (approval), facilitator (to name) |
| Created | 2026-12-11 |
| Source | Gameplay review 2026-12-11, `8d15f1b`, "Proposed human playtest" (local file, not in the repository) |
| Results | [results-sheet.md](results-sheet.md), [results-template.csv](results-template.csv) |

## 1. Question

Do squads choose another raid together after the revised team features, compared with the current build?

The pilot is small. It can show a direction and find problems. It cannot measure long-term retention. Every number in this guide is a **proposed** value until the team approves it.

## 2. What this guide does not do

1. It does not recruit, invite or contact any person. Recruitment is a separate step. A human owner does it after Pablo approves this plan.
2. It does not change game rules. The builds come from the specs and issues in §4.
3. It does not test portal timing or damage values. Those go to separate sessions (§4.3).

## 3. Design

### 3.1 Players and groups

| Item | Proposed value |
|---|---|
| Players | 24 |
| Squads | 8 trios |
| Friend squads | 4 (3 people who already play together) |
| New squads | 4 (3 people who do not know each other) |
| Lobbies | 2, each with 4 human squads (2 friend squads and 2 new squads) and 1 bot squad (§3.4) |
| Raids for each lobby | 4 scheduled + 1 optional (the fifth raid, §6) |
| Squad runs | 8 squads × 4 raids = 32 |

### 3.2 Build order (counterbalanced)

`C` = current build. `R` = revised build. `V` = voice on. `N` = no voice (text and pings only).

| Raid | Lobby 1 | Lobby 2 |
|---|---|---|
| 1 | C · V | R · V |
| 2 | C · N | R · N |
| 3 | R · V | C · V |
| 4 | R · N | C · N |

- Each squad plays each build twice: once with voice and once without.
- The 2 lobbies use the reverse build order. This separates a learning effect from a build effect.
- Note: the order cannot remove the learning effect. It only makes it visible (results sheet §4).

### 3.4 Strong bot squads (added 2026-12-12)

Pablo's decision: add bot squads that play very well, so that players feel they play against people and the lobbies fill faster.

**What exists today:**

- Online bot fill exists (#1019). A raid that starts on the queue timer with fewer than `squads` teams gets bot squads up to `squads` ([`lobby.h:9-12`](../../../netcode/include/net/lobby.h), [`net.json`](../../../poses/net.json) `bot_fill`). The default level is `normal`.
- The best bot level is `hard`: 200 ms reaction and 2.5° aim error ([`bots.h:43-49`](../../../combat_core/include/combat/bots.h), [`raid.json`](../../../poses/raid.json) `bots.levels`). Bots have the same health and damage as players. Only their behaviour changes.
- Online bot names are `[BOT] <name>` ([`raid_starter.cpp:106-145`](../../../netcode/src/raid_starter.cpp)). Bot results go to no save.
- The raid log header marks each bot with `"bot": true` ([`raid_log_file.cpp:75`](../../../netcode/src/raid_log_file.cpp)). The analysis can always separate bots from people.

**Pilot rules:**

1. Each raid has 4 human squads and 1 bot squad (5 squads, the upper end of GDD Trios "4–5 squads").
2. Bot squads are rivals only. A human squad never has a bot member. Fill squad stays off.
3. Use the same bot level in every raid of both lobbies. Use the same bot count in every raid of one lobby.
4. On the pilot server, start each raid with the 4 human squads present. Let bot fill add the fifth squad. A shorter `queue_wait_s` on the pilot server is a server setting, not a game rule.
5. If recruitment gives fewer people, a lobby can run with 3 human squads and 2 bot squads. Record the count in `bot_squads`. Do not mix 1-bot and 2-bot raids inside one lobby.

**Prerequisites (not in this guide, a separate issue or spec):**

1. A bot level above `hard` that plays like a good squad: it moves as a team, revives, uses pings and extracts. Today the levels change reaction, aim and skill use only.
2. A server setting that removes the `[BOT]` mark from the plate and uses player-style callsigns. Keep the `bot` flag in the raid log.
3. A bot test that the facilitator runs before the pilot: 3 people who know the game play 2 raids and try to name the bots.

Until the prerequisites exist, use `hard` with the `[BOT]` mark, and write `bot_level: hard (marked)` in the results sheet.

**Consent:** the consent form says: "Some opponents may be computer-controlled. We will not tell you which during the session." After the 7-day window, the facilitator tells each player which opponents were bots. This keeps the pilot honest and keeps the effect that Pablo wants. Pablo can change this text before recruitment.

### 3.3 Fixed conditions

Keep these the same for every raid of both lobbies:

1. **Map:** one Frontier map. Use the same map for all 10 raids. **Waits (Pablo, 2026-12-12):** the maps are still in development. Choose the map when the maps are ready.
2. **Queue:** Trios, 5 squads (4 human squads and 1 bot squad, §3.4), Fill squad off, bot fill on at the pilot bot level.
3. **Equipment:** the same fixed kit for every player before each raid. Use a developer save reset. Draft: the free Charter kit plus 1 Healing Potion, 1 Smoke Vial and 1 Vision Flare on the belt. Reset the kit after each raid, so a death does not carry into the next raid.
4. **Combat values:** the values of the tested commit. Do not change `poses/` between raids.
5. **Raid length and portal timing:** the values of the tested commit. Do not tune them during the pilot.
6. **Class:** free choice. Record it (results sheet, `class` columns).

## 4. Builds

### 4.1 Current build (`C`)

The commit of the pilot day without the candidate features. Record the commit id.

### 4.2 Revised build (`R`)

The same commit plus the candidate features that are merged and accepted on that day. Candidates:

| Issue | Feature | Pilot need |
|---|---|---|
| [#70](https://github.com/nycrew-studios/riftide/issues/70) | Each class can help an ally in a fight | Optional |
| [#71](https://github.com/nycrew-studios/riftide/issues/71) | Rescue chances measured, healing stone rules reconciled | Optional |
| [#73](https://github.com/nycrew-studios/riftide/issues/73) | Sunken Bell as a shared squad objective | Optional. If included, both builds need the same map layout. |
| [#77](https://github.com/nycrew-studios/riftide/issues/77) / [SPEC-0026](../../specs/0026-squad-recap-and-party-retry.md) | Recap, contributions, party retry | **Required.** The fifth-raid measure depends on the retry panel. |

Record which candidates the revised build has. A pilot with no difference between `C` and `R` has no value. Do not run it.

### 4.3 Separate sessions (not part of this pilot)

- Portal timing (60 s against 35 s charge): [#74](https://github.com/nycrew-studios/riftide/issues/74).
- Damage values and time to kill.

## 5. Session procedure

### 5.1 Before the session (facilitator)

1. Confirm the 2 build commits and write them in the results sheet header.
2. Start a scratch online server with raid recordings on. Each raid writes `raids/<raid_id>.jsonl` and a recording ([`raid_log_file.h`](../../../netcode/include/net/raid_log_file.h)).
3. Create 24 accounts with pseudonymous callsigns (`P01` to `P24`). Do not use real names in any file.
4. Prepare the 3 s combat clip for the understanding check (§5.3). Use the same clip for every player.
5. Prepare the consent form. It states what is recorded: game data, private answers, and (only when the player agrees) voice. It states that a player can stop at any time. It includes the bot line of §3.4.
6. Prepare 2 voice channels per lobby (for `V` raids). For `N` raids, mute voice and leave text chat and pings on.

### 5.2 Briefing (5 min, same text for both lobbies)

Read this text. Do not explain the team features.

> "You will play 4 raids as a squad of 3. After the fourth raid we will ask if you want to play one more. It is your choice and there is no reward for it. Between raids we ask 2 short questions in private. We record game data. We do not record voice unless you agreed."

### 5.3 Understanding check (before raid 1 and after raid 4)

1. Show each player the 3 s combat clip in private.
2. Ask: "What is the best defensive action at the end of the clip?"
3. Write the answer as written. Score it later against the key (results sheet §3.1).
4. Proposed target: at least 20 of 24 correct after raid 4.

### 5.4 Each raid

1. Reset every kit to the fixed kit (§3.3).
2. Set the build and the voice condition from §3.2.
3. Start the raid. Do not talk to the players during the raid.
4. Write the facilitator notes: any crash, disconnect, rule question, or a player who left the room.
5. When the raid ends, let the settlement screen show. Do not press anything for the players.
6. Measure the time from the last squad result to the next queue start (`R` build: telemetry `party_retry`; `C` build: a stopwatch from the last result to the last squad ready).
7. Ask each player in private (1 min each):
   - "Which teammate changed the result, and how?"
   - "What will your squad do differently next time?"
8. Write the answers as said. Do not correct them.

### 5.5 The fifth raid (after raid 4)

1. Keep the build of raid 4 (lobby 1: `R`, lobby 2: `C`) and the voice condition `V`. Say only: "You can play one more raid now if your squad wants to. There is no reward."
2. Do not encourage or discourage. Do not mention the result of earlier raids.
3. Wait at most 3 min for the squad to decide.
4. Record for each squad: `accepted` (all 3 queue), `partial` (1 or 2 queue), or `declined`.
5. A squad is **intact** when all 3 original members are still present after raid 4.

### 5.6 The 7-day regroup check

1. Keep the pilot accounts active for 7 days after the session.
2. Count, from the server lobby data only, the squads whose 3 original members queue together again within 7 days.
3. Do not send reminders, invitations or messages to players for this check.
4. After the 7-day window, tell each player which opponents were bots (§3.4). Ask the bot question of results sheet §3.3 before you tell them.
5. Delete the session accounts after the 7-day window, unless the consent form says otherwise.

## 6. Measures

Each measure has a source. "Replay" means the raid recording, replayed with `combat_replay` to read the sim events.

| # | Measure | Unit | Source | Exists today |
|---|---|---|---|---|
| M1 | Squad actions: focused attacks within 3 s after a ping | count | Replay `EV_HIT` + raid log `"ev":"ping"` lines (tick, sender, team, x, z) | **Added 2026-12-12** (not yet tested): `RaidNote` in [`raid_host.h`](../../../netcode/include/net/raid_host.h), written by `raid_note_line` |
| M2 | Interruptions of a rival's channel (revive, execute, portal), human rivals and bot rivals separately | count | Replay `EV_REVIVE_END`, `EV_EXECUTE_END`, `EV_SEAM_CHANNEL_END` with the interrupt detail; the header `bot` flag | Yes |
| M3 | Safe revives (completed, target not downed again within 10 s) | count | Replay `EV_REVIVED`, `EV_DOWN` | Yes |
| M4 | Rescue chances: allies downed while a squadmate stood within 15 m | count | Replay `EV_DOWN` + positions | Yes |
| M5 | Endangered allies who escaped (downed once, then extracted) | count / M4 | Replay + result lines | Yes |
| M6 | Recovered items (squadmate's item extracted by a carrier) | count | Result line `home[].owner` ≠ own slot | Yes ([`raid_log_file.cpp`](../../../netcode/src/raid_log_file.cpp)) |
| M7 | Solo survival (extracted with no squadmate alive) | count | Result lines | Yes |
| M8 | First contact, first down, last controllable input | tick | Replay `EV_HIT`, `EV_DOWN`, last accepted input | Yes |
| M9 | Time spent spectating | s | Raid log `watch_start` and `watch_end` lines (tick of each) | **Added 2026-12-12** (not yet tested). A dead player who stays until the raid ends gets `watch_end` when the server lets the peer go. |
| M10 | Empty portal waits (a player inside the portal circle with no rival within 30 m) | s | Replay positions + seam state | Yes |
| M11 | Time from last result to next queue start | s | `party_retry` telemetry (SPEC-0026 §4.4) or stopwatch | `R`: after SPEC-0026. `C`: stopwatch only. The lobby writes no log today. A lobby event log is a follow-up. |
| M12 | Fifth raid accepted | squads | Facilitator record | Manual |
| M13 | Regroup within 7 days | squads | Raid log headers: each player's name, team and `bot` flag | **Yes.** With Fill squad off, a team in a header is one squad. Count the raids whose header puts the 3 original members on one team. |
| M14 | Understanding check correct | players | Facilitator record | Manual |
| M15 | Bots named correctly by players | players | Results sheet §3.3 | Manual |
| M16 | Drops and rejoins | count | Raid log `drop` and `rejoin` lines | **Added 2026-12-12** (not yet tested). Separates a lost connection from a decision to leave. |

The new raid log lines (M1, M9, M16) are in this worktree and are not tested yet. They go into the raid log only. The lobby and the save never read them. Before the pilot, confirm that they pass the combined test pass. Otherwise mark those measures as `not measured`.

## 7. Analysis rules

1. Report raw counts for each squad run. Do not report only percentages.
2. Compare `C` and `R` inside each lobby, then across the 2 lobbies.
3. Report friend squads and new squads separately.
4. Report voice and no-voice raids separately.
5. Report measures against human rivals and against bot rivals separately (M2). Do not count a bot squad in the pilot target.
6. Proposed pilot target: **6 of 8 intact squads accept the fifth raid.** This is a target for a decision, not a statistical test. Lobby 1 ends on `R` and lobby 2 ends on `C`, so report the 2 lobbies separately as well (4 squads each).
7. Do not claim long-term retention from 8 squads and 7 days.
8. Write every limitation in results sheet §5.

## 8. Decisions this pilot feeds

- Whether the SPEC-0026 retry panel and recap ship as designed.
- Which gap to address before a new class or map ([#79 audit](../../audits/progression-gear-power-parity.md) §6).
- Whether the team features need more teaching before a wider test.

## 9. Changelog

- 2026-12-11 — Draft plan from issue #78 and the 2026-12-11 review. No player contacted.
- 2026-12-12 — Pablo approved the plan. Added strong bot squads (§3.4), with prerequisites and a consent line. The map waits until the maps are ready. Recruitment is pending. Added raid log lines for pings, spectating, drops and rejoins (M1, M9, M16). M13 uses the raid log headers. Added M15.
