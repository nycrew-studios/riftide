# Will the same three players choose another raid?

[GitHub #78](https://github.com/nycrew-studios/riftide/issues/78) · Proposed human pilot · 12 December 2026

**No players have participated.** The sheets contain planned assignments only. The team must approve the protocol, builds and equipment before the pilot.
The primary outcome is a choice by an intact trio. A bot run cannot supply this evidence.

## Prepare the comparison

1. Copy the sheets into the approved study location. Keep completed sheets and any recordings outside this repository.
2. Use anonymous party codes and stable seat numbers. Keep names, account IDs, voice recordings and contact details out of the sheets.
3. Record the baseline build A and revised build B in the [report](report.md). Identify each change and its approval.
4. Choose one map available in both builds. Freeze the map version, portal settings, server region and input setup.
5. Prepare two separate lobbies of 12 people each. Each lobby contains four fixed trios with no bot fill or substitutes.
6. Issue equivalent kits for every raid. Match each class across teams on item IDs, rarity, perks, lives, consumables and healing stones.
7. Use one Swordmaster, one Ranger and one Mage per trio. Keep each person's class and seat fixed across raids 1–4.
8. Verify each kit before deployment. Reset the test inventory between raids. Record deviations instead of deleting failed runs.
9. Confirm permission to observe play and the optional return window. Explain that anyone can stop. Use only approved evidence sources.

The [GDD §7](../../gdd.md#71-match-structure--fair-queues) defines the queue and extraction rules.
Keep the 60 s portal charge, 5 s channel and 3 m radius fixed.
Test the 35 s proposal in a separate [#74](https://github.com/nycrew-studios/riftide/issues/74) session.

## Assign parties and builds

| Lobby | Friends, voice | Friends, no voice | New, voice | New, no voice | Raid 1 | Raid 2 | Raid 3 | Raid 4 |
|---|---|---|---|---|---|---|---|---|
| L1 | T01 | T02 | T03 | T04 | A | B | B | A |
| L2 | T05 | T06 | T07 | T08 | B | A | A | B |

Friends have played together before. New groups have no prior shared sessions. Assign one trio per cell.
Keep the voice condition fixed. Give both conditions the same in-game signals. Record actual voice availability and use separately.
Use the same scenario plan for both lobbies in each round. Each trio sees A twice and B twice.
Match the starting conditions by round across lobbies. Record actual starts and seeds where available.
Keep breaks and build changes outside the retry timer. Give neither build a preferred label in front of players.

## Run four scheduled raids

Read the same prompt before each raid.

> Choose your route together. Try to bring loot home. You decide when to help, retreat or leave. Afterward, prepare for another raid together.

1. Record the actual build, raid ID, map, start time and deviations in [raids.csv](raids.csv).
2. Ask each trio to identify its planned destination. Record the first destination before any objective cue.
3. Use [events.csv](events.csv) for observed actions and rescue chances. Have one observer cover each trio or review approved replays.
4. Record the outcome and spectator time of each person in [players.csv](players.csv).
5. After rounds 1–3, observe the party's normal retry flow. Record the time until all three confirm readiness.
6. Complete [team-raids.csv](team-raids.csv). Keep the fourth raid's optional choice separate from the three scheduled transitions.

Use these candidate observations in every raid. A proposed mechanic might be unavailable. Record that condition. Do not prompt a specific action.

| Candidate | Evidence to record |
|---|---|
| [#70 Class cooperation](https://github.com/nycrew-studios/riftide/issues/70) | Record a visible mark and ally response, an interrupt that stops pursuit or a Mage covering a rescue. Record the opponent's response. |
| [#71 Rescue](https://github.com/nycrew-studios/riftide/issues/71) | Record each down, first visible danger, first chance to act, stone availability, attempt, interruption and outcome. |
| [#73 Sunken Bell](https://github.com/nycrew-studios/riftide/issues/73) | Compare quiet loot and an approved Bell event. Record a route change, defense, handoff, retreat or capture. The Citadel Bell Cache is a different objective. |
| [#77 Party retry](https://github.com/nycrew-studios/riftide/issues/77) | Observe the recap, party membership, objective, kit changes and individual confirmations. Note where players need assistance. |

## Record raw observations

Use the same clock for each interval. Use seconds from raid start for gameplay. Use UTC timestamps for readiness and return decisions.
Enter `0` for an observed zero, `NA` for an inapplicable field and `UNK` for missing evidence. A blank cell means pending entry.
Use `yes`, `no` or `UNK` for decisions. Cite an anonymous replay tick or observer note in each evidence field.

Join rows by lobby, round and trio. Use seat numbers 1–3 within each trio.
Use event kinds `team_action`, `down`, `revive_start`, `spectate`, `route` and `retry`.
Give each event a unique ID. Copy the down event ID to the matching revive rows.
For a down, use the fallen player as the actor. For a revive, use the rescuer as the actor.
Record party departures, kit changes, recap actions and facilitator pauses in the retry notes.
For round four, mark scheduled retry fields `NA`. Use the follow-up sheet for the optional fifth raid.

- **Team actions.** Use one event row per distinct coordinated action. Identify actor, teammate and outcome. Count a signal and its response once. Record rescues separately.
- **Rescue chance.** Use one row per down. Record whether a standing teammate could legally start a revive before the down ended. Use replay evidence. Mark uncertain eligibility `UNK`.
- **Attempts.** Record one row per revive start. Link retries to the same down ID. Count a successful rescue once per down. Distinguish extraction while downed from revival.
- **Escape.** Count only confirmed extractions. Report both individual escapes and trios with all three members extracted. Keep partial escapes visible.
- **Spectating.** Sum actual spectator intervals for each player. Exclude time downed, disconnected or already in the hub. Record interval boundaries in the event log.
- **Retry.** Start at the final member's raid outcome. Stop at the first instant all three original members confirm readiness together. A Dive Again click alone does not qualify.
- **Delays.** Subtract only timed facilitator pauses. Exclude matchmaking after readiness. Record observed waiting time and the reason if readiness never occurs. Leave the completed duration `NA`.

The [raid counters](../../../netcode/include/net/raid_counts.h) omit several of these observations.
Check the [settlement controls](../../../web/src/ui/meta/settlementView.ts) and [queue readiness](../../../web/src/ui/meta/diveTab.ts) against observer timestamps.

## Offer raid five

After raid four, use the same neutral offer for both lobbies. Do not show the pilot target. Ask each member privately before group discussion.

> The scheduled raids are complete. Would you like to play one more raid with the same two teammates? There is no extra reward. You can stop now.

Record all three answers in [follow-up.csv](follow-up.csv). Count an intact acceptance only for three independent yes answers from the original trio.
Record unanimous acceptance, joint readiness and an actual fifth start separately. A declined offer is different from a missing response.
Use the same preselected fifth build for both lobbies. Keep raid five outside the A/B analysis.
If a lobby cannot start, record the reason. Do not replace a member or convert a queue failure into a refusal.

## Check for a voluntary return

1. Record the session end after raid five or after departure for nonparticipants. Add 168 hours for each deadline.
2. At the deadline, check approved records for each of the eight original trios. Do not send a reminder or offer a reward.
3. Count a regroup when all original members join the same party after the session and within the deadline.
4. Record the earliest verified regroup and any later raid start separately. Exclude raid five and a party left open from the pilot.
5. Mark unavailable evidence `UNK`. A confirmed absence requires complete observation of the window.
6. Complete the [report](report.md). Keep the decision pending if the evidence cannot support it.
