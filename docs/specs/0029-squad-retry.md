# SPEC-0029 — Squad recap and shared retry

| Field | Value |
|---|---|
| Status | Draft for review. No change to live behavior. |
| Owner | Gameplay lead |
| Reviewers | Lobby, account, HUD and playtest leads |
| Created | 2026-12-12 |
| GDD sections | [§§3.3, 5, 7.1 and 8.3](../gdd.md) |
| Tracking | [#77](https://github.com/nycrew-studios/riftide/issues/77), [#76](https://github.com/nycrew-studios/riftide/issues/76), [#75](https://github.com/nycrew-studios/riftide/issues/75), [#78](https://github.com/nycrew-studios/riftide/issues/78) |

## 1. Problem

The Parish loss in #77 showed 411 damage, four lost items and zero XP.
Those totals did not tell the squad which rescue succeeded or when the last attempt failed.
The squad also needs a way to agree on another raid without losing its plan.

## 2. References

The [GDD](../gdd.md) draws on League of Legends for team play and Escape from Tarkov for equipment risk.
Use a short team summary and a kit check. Skip damage rankings and enemy replays. They distract from cooperation and can reveal hidden information.

**Source check.** The local checkout and `origin/main` at `ccbf8ed` share these constraints.

- [RaidSettlementReport](../../web/src/meta/types.ts) stores totals and item results. It lacks an authorized event history and per-member contributions.
- [Settlement](../../web/src/ui/meta/settlementView.ts) calls [HUD](../../web/src/ui/hud.ts), then [the raid client](../../web/src/main.ts). Online restart returns to the menu. Offline restart reuses the last practice roster.
- [DiveFlow tests](../../web/tests/diveFlow.spec.ts) expect Party and Kit check after settlement. [Online readiness](../../web/src/meta/onlineBackend.ts) already uses a squad preset.
- [The lobby](../../netcode/src/lobby.cpp) resets readiness. [Raid counts](../../netcode/src/raid_counts.cpp) clear the recorded downer after a revive. They do not provide verified rescue credits.

## 3. Player-facing behaviour

**Proposal.** Keep the existing outcome and [#76](https://github.com/nycrew-studios/riftide/issues/76) item ledger.
Show a short chronological list of important events from the last 8 s of the viewer's own attempt.
End at confirmed elimination or extraction. A recoverable down does not end the attempt.
If the player spectates, keep this window fixed. Offer the recap when the player leaves spectating.

Show only events that the viewer could receive at the event tick. Use relative time, plain actions and permitted squad names.
Examples include “You fell”, “Ally completed a rescue” and “Your extraction stopped”.
Exclude enemy names, unseen actions, hidden locations, unsearched items and future spectator knowledge.
If the authorized list is empty, show the normal outcome without a timeline. Rivals receive no squad recap.

Show up to two distinct contributions per member from the whole raid. Prefer completed rescues, then confirmed equipment returns if #75 supplies a receipt.
Group repeat successes of the same kind into one line. Never award points, rewards or rankings for damage, downs or repeated rescues.
Keep equipment returns absent until an approved system verifies them. A pickup, drop or inventory change cannot prove a return.

1. Keep the party, map, mode and agreed objective. Show surviving members as “In raid”. Keep spectating available.
2. Offer **Free kit** and **Change class** through the existing account actions. Wait for the server to accept the kit.
3. Return each member unready. Require a separate **Ready** action from each connected player after settlement.
4. Queue the party once after every member confirms the same plan. Keep the server's normal access and equipment checks.
5. On decline, show **Stay in Sanctuary**. Cancel the shared retry without removing the player or sending anyone alone.

Block a retry while a member is still playing, spectating, disconnected or waiting for settlement.
On reconnect, restore the current party state and require fresh confirmation. Reject stale confirmations after membership, kit, class, map or objective changes.
If the objective becomes unavailable, explain why and require a new choice. Never change maps silently.
Keep existing solo and offline restart behavior.

## 4. Rules & tunables (sim)

No combat, XP or economy rule changes. The proposed recap reads confirmed events at 60 ticks per second.
The server filters each viewer's history before transmission. The client must never receive a hidden event for later filtering.

| Tunable | File · proposed key | Current default | Proposed bounds | Notes |
|---|---|---|---|---|
| Final window | `netcode/src/raid_recap.cpp` · `kRecapTicks` | Absent | Fixed 480 ticks (8 s) | Include the outcome tick and the preceding 479 ticks, limited by raid start |
| Contribution lines | Same · `kMaxContributionKinds` | Absent | 0–2 lines per player | Maximum 2 distinct kinds |
| Readiness | `netcode/src/lobby.cpp` · current party plus proposed plan revision | No shared retry revision | One current confirmation per member | No automatic ready timer |

**Existing inputs.** [Simulation events](../../combat_core/include/combat/events.h) identify actors and ticks.
`EV_DOWN` starts a down. `EV_KO` or `EV_EXTRACT` anchors the final window for that player. Use the confirmed outcome tick for a timeout.
`EV_SEAM_CHANNEL_END.detail` identifies interruption or completion.
`EV_REVIVED.actor` names the recovered player and `other` names the rescuer. Credit a verified squad rescue once per event.

**New work.** Produce a viewer-specific recap from host history. Discard unconfirmed events and deduplicate replayed confirmations by raid and authoritative event identity.
Use only evidence the viewer could access at that time. An unavailable history stays empty.
Carry the agreed objective separately from the existing map preset. Bind readiness to the current party and plan revision.
The server rejects duplicate or obsolete retry requests. The result cannot grant items twice.

## 5. Feel matrix

All cues below are proposals. Local UI sounds have no world range. Other clients hear no menu sounds.

| Phase | Animation (self / others) | SFX (self / others) | VFX | HUD | Camera / haptics |
|---|---|---|---|---|---|
| Down or spectate | Existing poses for all | Existing raid sounds for eligible listeners | Existing down effects | Watch or return, teammate status | Existing follow / none |
| Outcome | Local panel opens, others unchanged | Existing local outcome cue / none | Existing outcome art | Timeline and item ledger | Static / none |
| Contributions | Static rows for eligible viewers | None / none | No award burst | Up to two lines per member | Static / none |
| Kit or class | Existing hero selection, party sees confirmed change | Local menu click / none | Existing selection highlight | Kit, class and refusal reason | Static / none |
| Waiting or ready | Party status updates for members | Local click / none | Existing ready indicator | Show each member's state | Static / none |
| Decline or disconnect | No actor change | None / none | Clear ready indicator | Reason and safe return | Static / none |
| Queue accepted | Existing queue transition for members | Existing local queue cue / none | Existing queue state | Party and objective | Existing deploy flow / none |

## 6. Acceptance criteria

All test names below describe proposed additions.

1. **AC-1** — Given events at outcome minus 480 and 479 ticks, when settlement arrives, then only the latter enters the window. Reject hidden and post-outcome events before transmission. Test `netcode/tests/raid_recap_test.cpp` · `RaidRecap.ViewerWindow`.
2. **AC-2** — Given a completed rescue, duplicate confirmations, damage and a pickup, when the recap renders, then only the verified rescue earns a line. Limit each player to two kinds. Test `web/tests/squadRecap.spec.ts` · `verifiedContributions`. Include an optional return receipt fixture.
3. **AC-3** — Given a surviving teammate, when a fallen player changes spectate targets, then the personal recap stays fixed and retry waits. Test `web/tests/spectate.spec.ts` · `preserveOutcomeDuringSpectate`.
4. **AC-4** — Given a retained party and objective, when a member requests a kit or changes class, then the plan persists and readiness resets. Test `web/tests/diveFlow.spec.ts` · `retryFromKitCheck`.
5. **AC-5** — Given three members, when all confirm one plan, then the server queues once. A decline, disconnect, invalid plan or stale confirmation blocks entry. Test `netcode/tests/lobby_retry_test.cpp` · `LobbyRetry.CurrentPlanOnly`.
6. **AC-6** — Given three clients, when the party retries, then all see their own permitted recap and the same readiness state. Record time to readiness. Test `web/tests/feel/multiplayer.feel.ts` · `threeClientSquadRetry`.

## 7. Test plan

Expected areas include the host, lobby, protocol, client bridge, settlement, Dive and HUD. Resolve the actual plan from changed paths.
Inspect desktop and touch layouts at 1920×1080, 1280×720 and 844×390 with touch enabled on the last size.

1. Start three squad clients with one agreed objective. Give two clients different sight of an event.
2. Complete a rescue. Eliminate one member and keep a teammate alive. Check spectating and the blocked retry.
3. Finish the raid. Compare the three reports and inspect the server payloads for hidden facts. Keep #76 item labels intact.
4. Request a free kit and change class. Decline once, disconnect once and reconnect. Confirm that old readiness never starts a raid.
5. Confirm all three players. Record elapsed time from the last settlement becoming available to the server accepting the final ready action.

Report declines and disconnects separately for #78. Exclude matchmaking delay. Compare with a manual return through Party on the same build.

## 8. Out of scope / open questions

- [ ] Design — Approve the recap ordering, contribution kinds and behavior when nobody earns a line.
- [ ] Privacy and server leads — Approve visibility rules, retention and reconnect handling for the filtered history.
- [ ] Gameplay — Define the source of an agreed objective. Confirm behavior when a leader leaves or a member changes equipment.
- [ ] Economy — Confirm whether #75 will supply a verified return receipt. Do not assume an ownership change.
- [ ] Playtest lead — Agree on the readiness comparison and permitted measurement fields with #78.

Exclude automatic queue entry, new rewards, changes to rescue timing and changes to item ownership.

## 9. Changelog

- 2026-12-12 — Drafted the personal recap, squad contributions and explicit retry proposal for #77.
