# Class cooperation review for #70

12 December 2026 · Local base `8d15f1b` · [Issue #70](https://github.com/nycrew-studios/riftide/issues/70) · [SPEC-0022 draft in PR #82](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/specs/0022-class-cooperation-openings.md)

Pablo chose the signal alone. This decision replaces the issue's comparison with one ally extension.
Only the Ranger who owns the mark can refresh it or receive its bonus.
The target sees “Marked” without a name while that Ranger has sight.
The client uses the same status area as other penalties. The touch layout adjusts the position of the squad and raid brief.
Keep the fixed level 1 kits in [GDD §3.2](../gdd.md). Add no team damage multiplier.

The local tests cover current gameplay. The team still needs the human trial.

## Local scenario results

All 35 focused WASM cases passed on 12 December 2026. The original 13 gameplay cases use the existing level 1 kits.
Two further Swordmaster cases cover repeated casts and recovery. Three cases cover the Nova boundary. One case changes the radius to 4.25 m in an isolated bundle.
One revive test extends the passive duration to 600 ticks in an isolated copy.
The 17 balance cases check custom values and input validation. They check expiry for all 3 classes.

- [Ranger](../../web/tests/feel/teamCombat.spec.ts) · The first hit dealt 30 damage. A second hit from that Ranger dealt 33.
  A different Ranger dealt 30. Each mark expired 240 ticks after its owner's last hit. An ally hit did not refresh it.
- [Swordmaster](../../web/tests/feel/teamCombatSword.spec.ts) · The pursuer lost control for at least 45 ticks.
  The ally gained at least 40 ticks of running distance. A forward dodge avoided the strike and all 5 bursts.
- [Mage](../../web/tests/feel/teamCombatMage.spec.ts) · The rival landed after the 300-tick rescue finished.
  A rival who waited outside the burst hit the rescuer before completion.

### Mark events

The native two-Ranger replay recorded four `mark` events. The second Ranger refreshed the mark at tick 304.
The first Ranger's marks expired at ticks 250 and 499. The second Ranger's mark expired at tick 544.

The offline bridge reports the owner, target and remaining ticks. The mark carries no position.
Each end event distinguishes expiry, replacement, a down or an exit. A down hides the signal while the personal bonus counts down.
A revive can restore only the remaining time. The online bridge discards these raw events.
The separate online signal path and the anonymous target tag still need implementation.
The tests confirmed that an early revive restored the remaining time. An exit, a replacement and a down followed by surrender each ended the signal once.

## Simulation evidence

The five scripts in `replays/team_combat_*.json` pin combat and raid checksums. `web/tests/wasm.spec.ts` also checks their outcomes.
The native and WASM results matched in all 20 replays. The 5 new scripts use the default rules.
The 7 practice scripts still use the isolated ally configuration.

### Ranger balance comparison

The native comparison used a temporary copy of `team_combat_ranger_mark.json`.
The Rangers fired in alternating order. The second hit from each Ranger came 249 and 209 ticks after their first hits.

| Window | Bonus | Hit 1 | Hit 2 | Hit 3 | Hit 4 |
|---|---|---|---|---|---|
| 240 ticks | 10% | 30 | 30 | 30 | 33 |
| 300 ticks | 20% | 30 | 30 | 36 | 36 |
| 180 ticks | 20% | 30 | 30 | 30 | 30 |
| 300 ticks | 0% | 30 | 30 | 30 | 30 |

### Acceptance criteria

| Criteria | Current implementation | Missing evidence or change |
|---|---|---|
| AC-1 | `poses/balance.json` sets 240 ticks, 3 stacks and a 100 per mille Ranger bonus. | All 13 default and 7 practice replays retained their native checksums and end ticks. |
| AC-2, AC-4–6 | `projectiles.cpp` calculates damage before `phase1_on_hit_landed`. Each Ranger stores a separate target and timer. | The two Rangers hit at ticks 10, 95, 259 and 304. Only hit 4 earned a bonus. The separate scenario checks the exact expiry tick. |
| AC-7–8 | `zzz_sw_judgement.json` has a melee hitbox on frames 17–22. Frame 18 starts a separate 2.3 m hazard with a 4-tick fuse. | The interrupt replay staggered the rival at tick 17 and knocked the rival down at tick 40. The dodge replay recorded an evade at tick 17. |
| AC-9–10 | `wz_nova.json` starts a 3.8 m launch hazard on frame 14 with a 2-tick fuse. `downed.cpp` checks hits on the reviver. | The rush triggered a launch at tick 316. The rescue ended at tick 405. A rival who waited interrupted the rescue at tick 381. |

## Control timing

The simulation calculates `World::reaction_ticks_left(actor)` after each hit.
It predicts the tick of `EV_REACTION_END` if the reaction continues without another hit or cancellation.
A reaction can change during a cast. Use the latest snapshot.
The value includes hit-stop, flight, bounces, time on the ground and recovery.
A zero value means there is no active reaction to time. A hit can still stop motion briefly without starting a reaction.

The [native reaction cases](../../combat_core/tests/reactions_test.cpp) compared each prediction with the actual end event.
The test added 5 ticks of hit-stop. Predictions changed by 5 ticks for stagger, launch and knockdown.
The query preserved the checksum and emitted no events. It returned zero for missing, idle, downed and knocked-out actors.

The original reaction code and tests reproduced 3 stale expectations.
The current balance file specifies a 0.65 m flinch and a 1.35 m push stagger.
The grunt overhead uses heavy flinch. The test allows that reaction by removing the player's usual resistance in the fixture.
All 17 native reaction cases passed after correcting those expectations. The game data did not change.

The [Judgement cases](../../web/tests/feel/teamCombatSword.spec.ts) used 3 Swordmasters against one rival.
The melee hit and blast of each cast shared one control limit. The first cast staggered the rival for 40 ticks.
The second stagger lasted 20 ticks. The third cast still dealt damage and caused hit-stop, but started no reaction.
A separate pillar knockdown ended on the predicted tick after the bounce.

The actor snapshot carries 29 values. The browser reads `reactionTicksLeft` at offset 28.
The player can be invulnerable during get-up. This counter alone cannot establish whether an ally can hit the rival.

### Judgement delivery

Protocol 41 adds `raidStatus.openings`. Each entry identifies a rival player slot and gives the hit tick and predicted reaction end tick.
The host checks sight separately for each squad member. The offline game uses the same filter.
The message omits the caster's identity and position. It contains no signal for the rival.
The browser suppresses early messages until the local simulation reaches the hit tick.
In the 4-client test, all 3 squad members received the same final hit and end ticks.
The rival received no timing. The client cleared each entry by its end tick.
The ring still needs decisions on its shape and recovery phase.

## Sight and presentation

- **AC-3, AC-12, Q4.** Protocol 40 introduced filtered marks. Protocol 41 sends each viewer a replacement list when visible marks change. The target receives an anonymous flag.
  The host filters world records, inputs and snapshots. `los_culling.cpp` can include audible actors. The host also retains actors briefly after sight ends.
  `World::signal_sight` checks each viewer separately. It uses the current simulation state. The server removes culled target identifiers from visible Rangers in filtered snapshots.
  The pillar test confirmed immediate sight loss while the other viewer retained sight. A friendly flare restored sight through smoke for one team only.
  The snapshot test checked the hidden reference, the independent timer and stacks, and the restored target with a flare.
  Hearing and recent visibility still allow an actor in a snapshot. A signal must also pass the current sight check.
  `mark_session_test.cpp` checks smoke, sight recovery, Solo isolation and expiry. `multiplayer.feel.ts` checks delivery to 4 clients across 2 squads.
- **AC-11, AC-14.** `raidStatus.marks` contains visible player slots, expiry ticks and the anonymous flag. Only offline play exposes raw mark fields. `novaBoundary.ts` draws the Mage warning from cast start. Other hazards retain their existing rings.
  The client trace shows “Marked” after a projectile hit. A pillar blocks the signal. Sight recovery restores it without extending the 240-tick timer.
  The target receives no owner name. The multiplayer check verifies the tag on the rival and its absence on all 3 squad members.
  The Mage trace checked the first cast tick for an ally and a rival. A pillar hid both warnings.
  Sight recovery restored the circle. The live hazard replaced the preview at frame 14 and the burst removed it at frame 16.
  Extend the trace to check the ally glyph and actual reduced control duration.
  Spectators cannot see the dead player's flag. The host still needs the followed player's view.
  The preview and live hazard both use `World::hazard_radius`. The tests checked 3.8 m and 4.25 m and an interrupted cast.
  The radius test changed the move data. It did not equip a reach modifier.
  Use #68 for contrast and #69 for squad pings.
- **Q5–6.** Pablo must decide whether monsters receive the signals. Art must select the glyph and ring shapes.

## AC-13 human 3v3 trial

1. Play 4 mixed rounds and 4 rounds with 3 Rangers against a mixed squad. Keep gear equal.
2. Use voice chat for 2 rounds per group. Reverse the order for the second group.
3. Record ticks until the first ally action. Count ally hits during marks, interrupted chases, protected revives and successful counters.
4. Ask each player who made the kill or rescue possible. Compare answers and response times across both voice conditions.

### Recording sheets

These are blank templates. The 8 rounds and 48 player responses have no results yet.
Record the build, map, gear, control scheme and slot assignments with each session.
Use the same slot codes throughout. Keep the squad assignments when changing classes.

- [Rounds](class-trial/rounds.csv) gives a proposed order for the 8 rounds. Enter verified totals for each round.
  Use zero for an observed count of zero. Leave unobserved counts blank.
- [Signals](class-trial/signals.csv) records each mark, interrupt or Nova. Use a common simulation clock for each round.
  Record the first ally action that uses the opportunity. Identify its source in the recording.
  Keep an opportunity with no response. Leave its action tick blank and record the outcome.
  Count one hit once even if two Rangers mark the same target. Exclude a Ranger's own bonus hits.
- [Responses](class-trial/responses.csv) records the answers of all 6 players after each round.
  Ask each player separately before showing the replay. Use slot codes for teammates and record uncertain answers.

Subtract the signal start tick from the first action tick. Divide by 60 to convert ticks to seconds.
Report the median delay and the fraction of opportunities with no response for each signal, team composition and voice condition.
Compare matched groups. Record missing cues and missed pings separately from counters.
Run the full comparison after the squad signals are visible. The anonymous target tag alone cannot test ally recognition.
