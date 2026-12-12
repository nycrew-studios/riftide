# SPEC-0026: Squad recap, contributions and party retry

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | (none yet) |
| Created | 2026-12-11 |
| GDD sections | §2 (settlement), §3.3 (downed, revive, recovery), §5.1 item 1 (free kit), §3.1 (1-click class switch), §7.1 (Trios), §8.3 item 2 (server LOS culling) |
| Tracking | [#77](https://github.com/nycrew-studios/riftide/issues/77). Related: [#76](https://github.com/nycrew-studios/riftide/issues/76), [#65](https://github.com/nycrew-studios/riftide/issues/65), [#73](https://github.com/nycrew-studios/riftide/issues/73), [#78](https://github.com/nycrew-studios/riftide/issues/78), epics [#25](https://github.com/nycrew-studios/riftide/issues/25) and [#32](https://github.com/nycrew-studios/riftide/issues/32) |

## 1. Problem

After a squad loses, the result screen shows only personal totals. In the review's Drowned Parish defeat it showed 411 damage, 4 lost items and 0 XP. It did not say that Sera went down while the hero stayed near Torin. The team gets no idea for the next attempt.

After the result, starting again together is slow or unclear:

- Online, **Dive Again** goes back to the hub ([`main.ts:1264-1271`](../../web/src/main.ts)). Each player then readies again from the Party step, with no shared view of who is ready.
- Offline, **Dive Again** starts the same raid at once with the same class ([`main.ts:1265-1270`](../../web/src/main.ts)). It skips the kit check, the free kit and a class change.

Gameplay review, 2026-12-11, `8d15f1b` (local, scripted, bots): *"Show the last 8 s of relevant events. Name the attacker, the interrupted action and the teammate who intervened. Respect what the squad could see. Show at most 2 useful contributions per player. Retain the party after settlement. Offer a shared retry with a free kit and the same objective. Keep a direct route to change class."*

## 2. References

- **League of Legends, death recap:** a short list of the damage that killed you, by source. We take the short, factual list. We skip the full damage table: it rewards blame, not a plan.
- **Apex Legends, squad summary and "play again with squad":** the squad stays together and each member confirms. We take the explicit ready step and the kept squad. We skip the automatic re-queue.
- **Deep Rock Galactic, mission end:** each player sees team actions, not a score board. We take "what the team did for each other". We skip any ranking between players.

## 3. Player-facing behaviour

The settlement screen keeps its banner, ledger and plates ([SPEC-0014](0014-deploy-veil-and-raid-brief.md) phase 7). #76 owns the item groups and gold labels. This spec adds 3 parts in a Trios raid. Solos raids get only part C (retry), without squad rows.

### 3.1 Part A: last 8 seconds (recap)

- **When shown:** on the settlement of a player who died, and on the settlement of a survivor when at least 1 squadmate died. An extraction with the whole squad alive shows no recap.
- **Window:** the 8 s (480 ticks) before the **anchor**. The anchor is the player's own death tick. For a survivor, it is the death tick of the last squadmate who died.
- **Content:** at most 6 lines, oldest first, each with a time offset (`−6.2 s`). Line kinds:
  1. `Sera went down — Rival Swordmaster` (`EV_DOWN`).
  2. `Orin's revive on Sera stopped — hit by Rival Ranger` (`EV_REVIVE_END`, interrupted).
  3. `Sera was revived by Orin` (`EV_REVIVED`).
  4. `Kade (rival) started an execution on Sera` / `… stopped by Torin` (`EV_EXECUTE`, `EV_EXECUTE_END`).
  5. `Torin threw Smoke` (`EV_GADGET`, squad only).
  6. `Sera took 640 damage in 1.1 s from 3 rivals` (a summary of `EV_HIT` on one squad member, one line for each squad member, the largest 2 only).
  7. `Sera fell` (`EV_DOWN_OUT`, `EV_KO` of a squad member).
- **Visibility:** a line names a rival only when the squad could see that rival on that tick (§4.2 rule 2). Otherwise it says `an unseen attacker`. No line shows a rival's position, health, gear or loot.

### 3.2 Part B: contributions

- **Up to 2 per player**, for every squad member, also for a member who died first. A member with none shows `—`.
- **Allowed kinds**, in priority order. Each needs a verified result for a squadmate:
  1. `Revived Sera — Sera escaped` (a completed revive whose target later extracted).
  2. `Stopped an execution on Sera` (the execution ended by a hit from this player on the executor on the same tick).
  3. `Revived Sera` (a completed revive, no escape).
  4. `Opened the portal the squad used` (`EV_SEAM_OPEN` by this player, and at least 1 squadmate extracted through that seam).
- **Never a contribution:** damage dealt, kills, downs dealt, items looted, items carried home for a squadmate (decision of 2026-12-12), or time alive. These give no line, so the screen gives no reason to farm them.
- Each kind counts once for each pair of players in a raid.

### 3.3 Part C: retry with the squad

- **Where:** a "Squad" panel on the settlement screen, and the same panel at the top of Dive · Party while the squad has not queued.
- **Kept state:** the squad, the map, the queue (Solos or Trios), Fill squad and the shared objective of #73 when it exists. Personal contracts stay personal.
- **One row for each member:** portrait, name, class, and a status:
  - `In raid` (still playing), `Watching` (dead and spectating), `Reviewing` (on settlement), `Ready`, `Disconnected (holds 120 s)`, `Left`.
- **Own controls:**
  1. `Take free kit` when the weapon or chest slot is empty (the existing free kit op). Shows `Kit ready` when the slots are full.
  2. `Change class` opens the class switcher over the panel. The player stays in the squad and keeps the panel.
  3. `Ready for retry` (toggle). Nobody becomes ready automatically.
  4. `Not this time` makes the player leave the squad at once (decision of 2026-12-12). The other members see the row change to `Left` and the line `Sera left the squad.` The player goes to the hub as a squad of one.
- **Queue start:** the existing rule. A squad whose members are all ready is queued ([`lobby.h:6-13`](../../netcode/include/net/lobby.h)). A member who is `In raid` or `Watching` blocks the start until they come back.
- **Time to ready:** the client records the time from the last member's result to the queue start (§4.4).
- **Same map:** the squad played the map in the raid before, so every member normally can queue it again. No map has an entry fee today. When a later map has an entry fee or another entry rule, and a member cannot meet it, the panel shows one message to the whole squad. The message names the member and the reason, for example `Sera cannot pay the 200 gold entry fee.` The ready of that member is blocked. The others can change the map or wait. A new spec that adds an entry fee must use this message.
- **Offline:** the bot allies are the squad. **Dive Again** opens the same panel with the same map and bots. It no longer starts the raid at once.

### 3.4 Edge cases

- **Surviving teammate:** the dead player's row of the survivor says `In raid`. The dead player can spectate (existing) or go to settlement. The recap of a player who died first can change when the squad's last death comes later. Draft: it does not change; the survivor's settlement shows its own recap (§8 Q2).
- **Spectating:** a dead player who spectates sees the settlement when they leave or when the raid ends (existing, [`raid_host.cpp:1239`](../../netcode/src/raid_host.cpp)). The recap is ready at that moment.
- **Disconnect:** today a player who is offline when their result arrives is removed from the squad ([`lobby.cpp:763-781`](../../netcode/src/lobby.cpp)). This spec holds their slot for `party.disconnect_hold_s`. A login inside that time rejoins the squad. After it, the row says `Left`.
- **Declined retry:** `Not this time` removes that member at once. The remaining members keep the squad, the map and the queue. With Fill squad on, the queue fills the empty slot. No vote and no kick.
- **Farming:** contributions and the recap give no XP, gold or contract progress. Part B never counts a kind twice for the same pair of players in one raid.

## 4. Rules & tunables

### 4.1 What the code does today (checked on `8d15f1b`)

| # | Fact | Source |
|---|---|---|
| G1 | The settlement shows Haul value or Kept value, XP, Slain or Items lost, Rivals and Damage. It has no squad data. | [`settlementView.ts:198-211`](../../web/src/ui/meta/settlementView.ts) |
| G2 | The lobby keeps a squad after a raid. Each member comes back with `ready = false` when their result arrives. A member who is offline at that time is removed from the squad. | [`lobby.cpp:763-781`](../../netcode/src/lobby.cpp), [`lobby.h:6-19`](../../netcode/include/net/lobby.h) |
| G3 | A dead player's result is sent at death. The player can still watch until they leave or the raid ends. | [`raid_host.cpp:1211-1245`](../../netcode/src/raid_host.cpp) |
| G4 | The result line carries `counts`: monster kills by kind, players killed and seams torn. Nothing counts revives, interrupted executions or carried items. | [`raid_counts.h:1-31`](../../netcode/include/net/raid_counts.h) |
| G5 | The sim emits the events that parts A and B need: `EV_DOWN`, `EV_REVIVE`, `EV_REVIVE_END`, `EV_REVIVED`, `EV_EXECUTE`, `EV_EXECUTE_END`, `EV_DOWN_OUT`, `EV_KO`, `EV_HIT`, `EV_GADGET`, `EV_SEAM_OPEN`, `EV_EXTRACT`. | [`events.h:10-117`](../../combat_core/include/combat/events.h) |
| G6 | The server computes per-peer visibility and redacts snapshots. A dead spectator inherits a living squadmate's visibility. | [`los_culling.h`](../../netcode/include/net/los_culling.h), test `LosCulling.DeadSpectatorInheritsLivingTeammateVisibility` ([`los_culling_test.cpp:486`](../../netcode/tests/los_culling_test.cpp)) |
| G7 | The free kit (`free_kit` online, `localTakeFreeKit` offline) and the class switch exist as account ops. | [`account_stash.cpp:118-144`](../../netcode/src/account_stash.cpp), [`localInventory.ts:411-430`](../../web/src/meta/localInventory.ts), [`account.cpp`](../../netcode/src/account.cpp) |
| G8 | Online **Dive Again** goes to the hub. Offline **Dive Again** restarts the raid at once. | [`main.ts:1264-1271`](../../web/src/main.ts) |
| G9 | The client's predicted world can emit events before the server confirms them. A recap built on the client can show events that did not happen, or data from a predicted actor. | [`event_ledger.h:1-16`](../../netcode/include/net/event_ledger.h) |

### 4.2 Rules

1. **Server builds it.** Online, the raid host builds the recap and the contributions from the authoritative events. It adds them to each squad member's result line as `recap` and `contrib`. The client only shows them. Offline, the same pure builder runs in the client on the local world's events (§8 Q1).
2. **Visibility filter.** For each event in the window, the builder keeps the rival's identity only when the rival was in the squad's union visibility set on that tick (the same set that culling uses, G6). Hidden rivals become `an unseen attacker`. Events between rivals only are dropped.
3. **Window and cap.** Window `recap.window_ticks`. At most `recap.max_lines` lines. When there are more, the builder keeps downs, deaths, revive and execution ends first, then hit summaries.
4. **Contribution checks.** Each kind in §3.2 is a fixed rule over events and outcomes. No kind reads damage totals. Each kind counts once for each pair of players in a raid. The builder keeps the 2 highest-priority kinds for each player.
5. **Party hold.** The lobby keeps a disconnected member's squad slot for `party.disconnect_hold_s` after their result. A login inside the hold rejoins the squad.
6. **Not this time.** The existing `kLeave` lobby request ([`lobby.cpp:557-561`](../../netcode/src/lobby.cpp)): the member leaves and becomes a squad of one. No new lobby state. The lobby view shows the leaver as `Left` to the others for the rest of the settlement.
7. **No reward.** Parts A, B and C write no XP, gold, item or contract change.
8. **Entry rule message.** When a map has an entry rule that a member cannot meet, the lobby refuses that member's ready with a reason. The lobby sends the reason to every member of the squad. No map has such a rule today. The hook exists: `saves_.ready_refusal` already refuses a ready for a broken item ([`lobby.cpp:563-564`](../../netcode/src/lobby.cpp)), but today only that member gets the reason.

### 4.3 Tunables

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Recap window | `poses/raid.json` · `recap.window_ticks` (new) | 480 (8 s) | 240–900 (4–15 s) | Read by the builder only. Not a sim rule, so the raid checksum does not change. |
| Recap lines | `poses/raid.json` · `recap.max_lines` (new) | 6 | 3–10 | |
| Hit summary lines | `poses/raid.json` · `recap.hit_summaries` (new) | 2 | 0–3 | |
| Contributions shown | `poses/raid.json` · `recap.contrib_per_player` (new) | 2 | 1–3 | Issue #77 asks for 2. |
| Disconnect hold | `poses/net.json` · `lobby.party.disconnect_hold_s` (new) | 120 | 0–600 | 0 restores today's behaviour (G2). |

### 4.4 Events and messages

- **Result line:** `recap: [{t, kind, actor, other, detail}]` with names resolved per squad, and `contrib: {<name>: [{kind, other, item?}]}`. `RaidCounter` (G4) gains `revives`, `revives_escaped`, `executions_stopped` and `portals_used` for each player. These counts are facts, not rewards.
- **Lobby view:** each squad member gains `status` (§3.3).
- **Telemetry:** `party_retry {squad_size, members_ready, ms_last_result_to_queue, left, disconnected}` through the existing client telemetry path. The #78 pilot reads it.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Recap appears | Lines appear one by one, 80 ms apart. Reduced motion: all at once. | None: UI sounds are out of scope (SPEC-0011). | None: a static screen. | "Last 8 seconds" card under the banner. | None. |
| Contributions | Rows appear with the recap. | None: UI sounds are out of scope (SPEC-0011). | None. | 1 row for each squad member, up to 2 lines each. | None. |
| Member changes status | Status chip changes colour (150 ms). | None: UI sounds are out of scope (SPEC-0011). | None. | Status text from §3.3. | None. |
| Ready toggled | Own row checkmark (150 ms). | None: UI sounds are out of scope (SPEC-0011). | None. | `Ready for retry` button shows the pressed state. Panel line `2/3 ready`. | None. |
| Queue starts | The panel slides to the Dive step's queue line (220 ms). | None: the existing queue feedback is kept. | None. | Existing queue line ([`diveRecap.ts`](../../web/src/ui/meta/diveRecap.ts) `queueStateLine`). | None. |
| Left / disconnected | Row dims. | None: UI sounds are out of scope (SPEC-0011). | None. | `Left` with the line `Sera left the squad.`, or `Disconnected (holds 120 s)` with a countdown. | None. |

## 6. Acceptance criteria

1. **AC-1** — Given a raid where Sera goes down to a rival that the squad sees and then dies, when Sera's result line is written, then `recap` holds a `down` line and a `fell` line that name the rival, inside the 480 ticks before Sera's death tick. → `netcode/tests/recap_test.cpp` (new, `Recap.NamesAVisibleAttacker`)
2. **AC-2** — Given the same raid where the rival stays outside the squad's visibility set, when the result is written, then the lines say `an unseen attacker` and the line data holds no rival id, class or position. → `recap_test.cpp` (`Recap.HidesAnUnseenAttacker`)
3. **AC-3** — Given a window with more than `max_lines` events, when the recap is built, then it holds exactly `max_lines` lines, with downs, deaths and revive ends before hit summaries. → `recap_test.cpp` (`Recap.KeepsTheMostImportantLines`)
4. **AC-4** — Given Orin revives Sera and Sera later extracts, and Orin deals 900 damage, when contributions are built, then Orin's first line is `Revived Sera — Sera escaped` and no line mentions damage. → `recap_test.cpp` (`Contrib.ReviveThatLedToAnEscape`)
5. **AC-5** — Given Orin revives Sera 3 times in one raid, when contributions are built, then the revive kind appears once for that pair. → `recap_test.cpp` (`Contrib.OncePerPair`)
6. **AC-6** — Given Bea extracts with an item that Ana brought in, and Bea did nothing else for the squad, when contributions are built, then Bea's row shows `—`. → `recap_test.cpp` (`Contrib.CarriedItemIsNoContribution`)
7. **AC-7** — Given a 3-member squad back from a raid, when 1 member presses `Not this time`, then that member is in a squad of one, the other 2 see `Left` on that row, and the map and queue of the 2 are unchanged. When the 2 then press `Ready for retry`, the squad of 2 is queued. → `netcode/tests/lobby_test.cpp` (`Lobby.NotThisTimeLeavesTheSquad`)
8. **AC-8** — Given a member who is offline when their result arrives, when they log in within `disconnect_hold_s`, then they are in the same squad. When they log in after it, they are in a squad of one. → `lobby_test.cpp` (`Lobby.DisconnectHoldKeepsTheSlot`)
9. **AC-9** — Given a squad where 1 member is still `In raid`, when the other 2 are ready, then the squad is not queued until the third member comes back and readies. → `lobby_test.cpp` (`Lobby.InRaidMemberBlocksTheRetry`)
10. **AC-10** — Given the settlement panel, when `Take free kit` and `Change class` are used, then the player stays in the squad, the kit and class change, and the player is not ready. → `web/tests/diveFlow.spec.ts` (extend: the retry panel is a Party sub-state) and `web/tests/epic5_meta.spec.ts`
11. **AC-11** — Given an offline raid that ends, when **Dive Again** is pressed, then the retry panel opens with the same map and bots, and the raid starts only after `Ready for retry`. → `web/tests/diveFlow.spec.ts` (extend)
12. **AC-12** — Given a dead player who spectates, when the player switches targets and then leaves to the settlement, then the recap is shown and the spectate rules of `nextSpectateTarget` are unchanged. → `web/tests/spectate.spec.ts` (extend)
13. **AC-13** — Given 3 clients in a real online Trios raid where 1 member dies and 2 extract, when all 3 press `Ready for retry`, then the squad queues once, every client shows the same recap lines for the dead member, and the telemetry records `ms_last_result_to_queue`. → `web/tests/feel/multiplayer.feel.ts` (new case `retry: 3 clients`, `npm run test:feel:mp`)
14. **AC-14** — Given the settlement screen with recap, contributions and the squad panel, when it renders at `1920x1080`, `1280x720` and `844x390 ?touch=1`, then nothing overlaps the ledger or the plates. → `web/tests/visual.spec.ts` (settlement case)

## 7. Test plan

- **Impact areas** (from `make test-plan` once code changes): `netcode/` (ctest), `poses/` (native and WASM determinism, because `raid.json` changes; the recap keys are not sim rules), `web/src/ui/meta` and `web/src/meta` (Vitest, Playwright visual at the 3 viewports), online feel (`multiplayer.feel.ts`).
- **New tests:** `netcode/tests/recap_test.cpp`, new cases in `lobby_test.cpp`, `diveFlow.spec.ts`, `spectate.spec.ts`, `visual.spec.ts` and `multiplayer.feel.ts`.
- **Combined pass:** run the SPEC-0026 and #76 changes in one test pass on the linked "mini" machine (AGENTS.md principle 10).
- **Manual playtest (3 people, online, 5 steps):**
  1. Dive as a Trios squad. Let 1 player die to a rival while the others are out of sight.
  2. The dead player reads the recap and says what they will do next time.
  3. Each player names 1 contribution of another player from the screen.
  4. One player takes the free kit and changes class. All press `Ready for retry`.
  5. Record the time from the last result to the queue start, and any question the players ask.

## 8. Out of scope / open questions

- [ ] **Q1 (blocking, engineering):** Where does the offline builder get the visibility set? Draft: a small visibility function moves from `netcode/src/los_culling.cpp` into `combat_core` so that both paths share it. The alternative is an offline recap without the filter, because one player sees the whole local world.
- [ ] **Q2 (Pablo):** Does an earlier death's recap update when the last squadmate dies later? Draft: no. Each settlement has its own fixed recap.
- [x] **Q3 (Pablo, 2026-12-12):** `Not this time` leaves the squad at once (§3.3).
- [x] **Q4 (Pablo, 2026-12-12):** Map access on a retry is not a normal case, because the squad played the map already. Only an entry rule, for example an entry fee, can block it. Then one squad-wide message names the member and the reason (§3.3, §4.2 rule 8). No map has an entry fee today.
- [ ] **Q5 (Pablo, with #73):** Which shared objective is kept? Draft: the objective of #73 when it exists. Until then, map, queue and Fill squad only.
- [ ] **Q6 (design, with #65):** The spectator view said `Squad of 4` for a squad of 3 in the review. The recap must read squad size from the result, not from the spectator HUD. #65 owns the HUD fix.
- Out of scope: a full death recap card for Solos (feel backlog item 10), any reward for contributions, ranking, MVP awards, voice, cross-squad invites, item labels of #76.

## 9. Changelog

- 2026-12-11 — Draft from issue #77 and the 2026-12-11 gameplay review. Checked against `8d15f1b`. Not added to the spec index yet.
- 2026-12-12 — Pablo: `Not this time` leaves the squad. Map access is not a retry case; an entry rule shows a squad-wide message. A carried or returned item is not a contribution: removed that kind, `items_carried` and the old AC-6.
