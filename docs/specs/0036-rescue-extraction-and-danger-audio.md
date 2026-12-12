# SPEC-0036 — Rescue, extraction and danger sounds

| Field | Value |
|---|---|
| Status | Implementing the first audio pass. See the decisions in §3. |
| Owner | Tactical feedback |
| Reviewers | Pablo, audio and netcode owners |
| Created | 2026-12-11 |
| GDD sections | [§3.2–3.3, §4.1 and §7](../gdd.md) |
| Tracking | [#67](https://github.com/nycrew-studios/riftide/issues/67) · P0 |

## 1. Problem

A player cannot hear whether a rescue or an extraction continues under attack.
The local bot review and the code use revision `8d15f1b`.
The selected event log and stereo mixes give these results.

| Recording | Simulation ticks, inclusive | Interval below −60 dBFS in both channels |
|---|---|---|
| Rescue | 158–457, actor 0 revives actor 11 | 3.138–7.722 s |
| Final extraction | 14496–14795, actors 0 and 11 exit | 62.644–67.227 s |

The Mage review reports 63 plays of `cast_1` and 55 of `firebolt_boom`.
The selected event log omits sound entries.
These counts do not prove that a listener missed a warning.

### Code audit

- `web/src/main.ts` calls `cast_gather` on `EV_REVIVE`. The alias in `web/src/feedback/sfxManifest.ts` resolves to `tear_channel`.
- `EV_REVIVED` uses `potion_drink`. The next drink commits at tick 554. Keep the drink cues from [SPEC-0002](0002-heal-over-time-consumables.md).
- The interact handler plays the final channel sound before the sim accepts the action. Event and frame paths share a portal state cache.
- `web/src/trace/eventPresentation.ts` marks `SEAM_CHANNEL`, `GADGET` and `HAZARD` silent. The end events stop no audio.
- `web/src/feedback/audio.ts` traces requested priority. The beacon trace precedes the mute and range checks. Neither proves audible output.
- `playWorld` accepts only range overrides above 28 m. Passing 18 m today would leave the 28 m default in effect.
- `wasm/net_wasm.cpp` drains the event ledger. It forwards a retraction only for KO. An end event alone cannot guarantee cleanup.

## 2. References

[**SPEC-0001**](0001-downed-and-revive-feel.md) takes the audible rescue risk from Hunt: Showdown.
Keep its 18 m range and gasp. Omit spoken instructions that compete with the warning.
Use the two stages from the GDD's ARC Raiders reference. Keep the public beacon separate from the nearby countdown.

## 3. Player-facing behaviour

### Decisions for the first playable pass, 2026-12-12

Pablo delegated reversible audio decisions to the integration owner.
Implement the following subset against `ccbf8ed`.

1. Use only existing client events and authorized snapshots. Change no gameplay rule, visibility rule or network message.
2. Use original nonverbal Web Audio sounds. Keep drink, single-stage tear and public beacon sounds intact.
3. Use 18 m for rescue and 28 m for the final channel. Play breaths every 30 ticks (0.5 s) and clicks every 60 ticks (1 s).
4. Stop active channel sounds on interruption or reset. During mute, advance progress silently. Never replay missed beats.
5. Use the priority bus, the existing voice limits and a 0.2 s repeat limit for distant combat during urgent cues.
6. Add smoke, flare and a warning for selected visible hostile casts. Leave new visual signals in the SPEC-0034 draft.
7. Support the SPEC-0003 integration. Use a positive `REVIVE.value` as the channel duration in ticks. Otherwise use the current tuning.
8. Accept the presentation pitch on `reviveStart`. Default to 1. Trace the requested pitch in `data.pitch`.

The stone example uses 180 ticks (3 s) and pitch 1.3. The integration owner supplies the pitch.
Keep item checks and channel rules in SPEC-0003. Do not infer stone use from the duration.

Defer anonymous through-wall messages, the full mix ranking and the human listening study.
The deferred design below does not authorize new information or network work.

### Sound design

Use original samples of friction, air and resonant impacts. Remove the electronic pitch sweeps and sustained chords.
Preserve the cue names, playback ranges, timing and priority.

- Start a rescue with cloth movement. Alternate an inhale and an exhale every 0.5 s. End with a gasp or a short cloth snap.
- Start extraction with a sliding bolt. Use a descending series of dry clicks. End with a heavy door sound or a loose catch.
- Give smoke a low pop and a long hiss. Give the flare a sharp strike and an irregular crackle.
- Use two fast drum strikes for danger. Make the second strike louder.

A cut ends either rhythm immediately. Each action has a different cut sound.

### Who hears each cue

| Source | Participants | Other allies and rivals | Behind a wall |
|---|---|---|---|
| Rescue at the downed player | Both hear all phases | Same phases below 18 m | Muffled, same limit |
| Final channel at the portal | Channel owner hears all phases | Same phases below 28 m | Muffled, same limit |
| Smoke and flare at deployment | Thrower uses world range | Below 28 m | Muffled, same limit |
| Hostile control | Threatened side only | Below 28 m from a visible source or visible hazard | No extra warning for a hidden source |
| Public charge and stabilization | All teams | Linear gain to zero at 180 m | Same public gain |
| Extraction result | Each extracted player | No personal result for observers | Private |

Use the listener's current position. Silence starts at the range limit.
In the first pass, require an available participant or visible rival before starting a channel sound.
For permitted sources, use world pan and `distanceGain(distance, range)`.
Allow shorter ranges in `playWorld`. Keep linear falloff for the public portal.
Use the existing 700 Hz low-pass filter and 0.45 gain for wall occlusion.
Never use the thrower's position for a gadget landing.

**Deferred delivery design.** The host clears hidden players' channel and downed state in `netcode/src/los_culling.cpp`.
A rival can lack the event entirely.
Do not expand actor visibility in `netcode/src/los_culling.cpp`.
For permitted hidden sounds, propose a host message per listener with an opaque action ID, phase, tick, sector, gain band and occlusion flag.
Use 8 camera-relative sectors after conversion from world direction.
Send only a quantized world bearing. Use near and far bands split at half range.
Pan to the sector centre. Use gain at the band's midpoint.
Omit actor IDs, coordinates, exact distance, names and cancellation causes.
Send a stop on range loss. Replace the anonymous cue on reveal without a second onset.
Use the same opaque ID across both forms. Refresh hidden cues on each beat without sending past beats.
Use the same permitted information offline. Never infer hidden positions from cached actors.
Spectators use only the authorized view of the followed ally. Clear cues on a view change.

[**SPEC-0034**](0034-crowded-fight-visibility.md) shows the same phases and directions even when sound is disabled.
Apply visibility before audio settings or voice limits. Never create an automatic map pin.

### Target mix order, highest first

1. **A** covers hostile control, local damage, squad downs and personal channel outcomes.
2. **B** covers rescue and extraction phases, public beacons, smoke, flare and squad Help or Danger.
3. **C** covers local attacks, other squad pings and visible nearby combat.
4. **D** covers distant repeated combat and decorative effects.

The first pass uses the existing priority and combat buses. It gives urgent samples priority over ordinary samples.
The following finer rules remain proposals.
Within a rank, prefer the participant, then the nearer source, then the earlier event.
Never evict a higher rank. For equal rank, discard the least important voice by this order.
Reserve 2 sample voices for A or B. Keep the separate synthesized beacon path.
Use the priority bus for A and B. Duck C and D on urgent onsets only.
Keep the existing priority for boss roars and guard breaks. Never let repeated impacts evict a control warning.
Keep the current limiter. Never compound gain reductions on simultaneous warnings.
During A or B, admit at most 1 D voice per resolved sample per repeat window across actors.
Treat remote combat beyond half the normal range as D. Keep local hits outside this limit.

## 4. Rules & tunables (sim)

Change no combat rule. Read effective raid values after preset overrides.
Use 60 ticks/s. The following existing defaults stay fixed in this proposal.

| File | Key | Default | Bounds for this work |
|---|---|---|---|
| `poses/balance.json` · `raid` | `down.revive_ticks`, `seam.channel_ticks` | 300 ticks (5 s) each | Existing data only |
| Same | `seam.charge_ticks` | 3600 ticks (60 s) | Preserve 0 for single-stage maps |
| `poses/raid.json` | `seam.sound_m` | 180 m | Unchanged |
| `web/src/feedback/sfxMix.ts` | `MAX_VOICES`, `MAX_IMPACT_VOICES` | 12, 3 voices | Unchanged |
| Same | `MAX_HEAR_DIST_M`, `DUCK_GAIN`, `RETRIGGER_WINDOW_S` | 28 m, 0.72, 0.045 s | Unchanged |

Channel values belong in `web/src/feedback/tacticalAudio.ts`. The repeat window belongs in `web/src/feedback/sfxMix.ts`.
Share range and sector values with the host through one data source if Pablo approves hidden cues.

| Key | Default | Bounds |
|---|---|---|
| `RESCUE_RANGE_M` | 18 m | Fixed by SPEC-0001 |
| `BREATH_TICKS` | 30 ticks (0.5 s) | 24–45 ticks (0.4–0.75 s) |
| `CLICK_TICKS` | 60 ticks (1 s) | 30–60 ticks (0.5–1 s) |
| `DISTANT_REPEAT_S` | 0.2 s (12 ticks) | 0.1–0.3 s |
| Deferred `reservedVoices` | 2 voices | 1–3 voices |
| Deferred `bearingSectors` | 8 sectors | 4 or 8 |

### Event mapping

Read `combat_core/src/{downed,seams,gadgets,hazards}.cpp` through `wasm/combat_wasm.cpp`.
Use `SimEvent` fields below. The prefixes `rescue_`, `exit_`, `deploy_` and `control_` denote new samples.
Generate the samples in `web/src/feedback/tacticalSounds.ts`. Cache them in the Web Audio engine. Keep the Ogg manifest separate.

| Trigger and payload | Client action |
|---|---|
| `EV_DOWN(actor=victim, other=attacker, value=bleed ticks)` | Keep the hurt cue. Promote a squad down to A. Do not identify an unseen attacker. |
| `EV_REVIVE(actor=helper, other=target, value=optional duration)` | Start `rescue_start` at the target. Play `rescue_breath` at each positive multiple of 30 elapsed ticks while progress continues. |
| `EV_REVIVE_END(actor=helper, other=target, detail)` | Stop first. Play `rescue_cut` for 1 release, 2 hit, 3 movement, 4 command, 5 reach, 6 helper down or 7 target gone. Keep the release text silent per SPEC-0017. |
| `EV_REVIVED(actor=target, other=helper, value=HP)` | Play `rescue_gasp` once at the target. End detail 0 only stops the rhythm. |
| `EV_SEAM_CHARGE` / `EV_SEAM_OPEN` with `value=index` | Keep activation and stabilization once per phase. During charging keep the pulse interval of `2.35 − 1.6 × progress` s. |
| `EV_SEAM_CHANNEL(actor=owner, value=index)` | Read `SeamInfo.twoStage`. For the final channel, play `exit_latch` at the seam. Use `channelProgress` for `exit_tick` at 4, 3, 2 and 1 s remaining. Remove speculative playback. Preserve the single-stage tear. |
| `EV_SEAM_CHANNEL_END(actor=owner, value=index, detail)` | Stop. For 0, wait for a confirmed extraction before playing `exit_close` for observers. Play `exit_cut` for 1 hit, 2 movement, 3 command, 4 reach or expiry, 5 KO. Apply these samples only to two-stage portals. |
| `EV_EXTRACT(actor=beneficiary, value=index)` | Play existing `extract_success` once for self. Replace the door sound for that listener. Never infer success from `SEAM_SHUT`. |
| `EV_GADGET(actor, value, value2=zone slot, detail=duration, x,z)` | Play `deploy_flare` for 1 and `deploy_smoke` for 2 at the zone. Ignore stim 3. Use zone state if the bridge substitutes actor coordinates at the origin. |
| `EV_MOVE_START(actor, move)` | Use `control_warn` for visible rival casts of `wz_nova`, `wz_meteor` and `zzz_sw_judgement`. Replace their ordinary onset. |
| `EV_HAZARD(actor, move, value=fuse, value2=slot, detail=radius in mm, x,z)` | Deferred. Warn on first visible hazard if the cast lacked a warning. Use the hazard position. |
| `EV_HAZARD_BURST(value=hit count, value2=slot)` | End that hazard warning. Keep the existing impact separate. |

In a later pass, use the sim's effective stagger, knockdown or launch metadata for control.
Expose the classification and cast identity from the sim as new presentation data.
Examples include `wz_nova`, `wz_meteor`, `zzz_sw_judgement` and the final group of `spinning_attack`.
Warn once per cast. A later burst must never start the warning.
Nova needs the move start because its fuse lasts only 2 ticks (0.033 s).

### Lifetime and trace

Key each channel by raid, type, participant, target or seam, and start tick.
Merge event and snapshot changes. Process terminal events before scheduling audio for the same tick.
`poses/net.json` confirms revival and extraction but defaults to prediction for channel ends.
Stop predicted beats immediately. Require a confirmed result before playing success online.
Use the confirmed `EXTRACT` group for each seam and tick. Give each listener either the door sound or the personal result.
Use `reviveProgress` or `SeamInfo.channeler` and `channelProgress` to reconcile each update.
Resume at the current phase after a late snapshot. Skip missed beats.
Stop pending sources on the first update with an end, invalid state, death, despawn, extraction, seam closure, raid end, disconnect or scene change.
Stop on mute. Resume only future beats after unmute. Cleanup alone never plays a result.

Update event declarations and `web/tests/feel/coverage.spec.ts` together.
Trace the cue ID, play decision, effective priority and channel key in `window.__riftideTrace`. Use event causes for starts and outcomes.
Do not use the 2-tick cause fallback for channel beats. Anonymous cues remain deferred.

## 5. Feel matrix

| Phase | Animation, self / visible others | SFX, audience in §3 | VFX | HUD | Camera / haptics |
|---|---|---|---|---|---|
| Rescue starts | Keep kneel / held pose | Cloth, 18 m | Ring starts | Reviving / Being revived | Unchanged |
| Rescue continues | Keep loop / held pose | Breath, 18 m | Ring fills | Progress and breath marks | Unchanged |
| Rescue ends | Stand / Get_Up | Gasp, 18 m | Ring completes | Check mark | Unchanged |
| Rescue stops | Leave kneel / remain down if alive | Cloth cut, 18 m | Ring breaks | Cut icon and permitted cause | Unchanged |
| Charge / open | Keep current poses | Accelerating beacon / stable tone, 180 m | Beacon / circle | Pulse / open symbol | Unchanged |
| Final channel | Keep stationary pose | Latch / clicks, 28 m | Circle marks | Countdown | Unchanged |
| Exit / interruption | Extract / retain current pose | Door or catch, 28 m | Close / break | Result or cut icon | Unchanged |
| Gadget lands | Keep throw | Hiss or rising crackle, 28 m | Cloud or flare | Distinct symbol | Unchanged |
| Control begins / ends | Keep windup / strike | Two drum strikes / impact, 28 m | Boundary / clear | Direction / clear | No added motion |

## 6. Acceptance criteria

1. **AC-1** — Given a 300-tick revive, when it completes, then hear 1 start, 9 breaths and 1 gasp. A drink keeps its own sound. Extend `web/tests/audio.spec.ts` and `web/tests/feel/client_trace.feel.ts`.
2. **AC-2** — Given either channel, when each nonzero end reason occurs, then hear 1 cut and no later beat or success. Verify silent cleanup on every §4 lifetime exit. Extend `web/tests/feel/client_trace_audio.feel.ts`.
3. **AC-3** — Given a public charge, when 2 players extract, then preserve acceleration and play 4 countdown clicks. Each beneficiary hears 1 personal result. A refused press starts nothing. Extend `web/tests/feel/client_trace_audio.feel.ts` and `web/tests/feel/multiplayer.feel.ts`.
4. **AC-4** — Given overlapping casts, when smoke, flare and hostile Nova occur, then distinguish all 3 onsets. Verify rank, caps, repeat suppression and friendly exclusions. Extend `web/tests/combatSfx.spec.ts` and `web/tests/audio.spec.ts`.
5. **AC-5 (partial, anonymous delivery and new visuals deferred)** — Given listeners across a wall, when range or visibility changes, then enforce §3 in audio, muted HUD and delivered data. Extend `netcode/tests/los_culling_test.cpp` and `web/tests/feel/multiplayer.feel.ts`.
6. **AC-6 (deferred human study)** — Given the stereo captures, when listeners perform §7, then record each incorrect action, side or distance judgement. Require correct identification on both teams before acceptance.
7. **AC-7** — Given a 180-tick rescue and pitch 1.3, when the channel completes, then hear 5 breaths. Check the onset pitch in `web/tests/audio.spec.ts`.
8. **AC-8** — Alternate the breath samples by simulation beat. Verify the cache and the 0.5 s limit in `web/tests/audio.spec.ts`.

## 7. Test plan

The integration owner runs one combined verification pass on omarchy-mini.
Include the audio, combat cue and event coverage tests. Include the client and multiplayer traces.
Defer the following listening procedure until a human session.
Replace the old `tear_channel` expectations in both feel tests and the client's `potion_drink` rescue assertion.
Keep the existing visible-ring checks.

1. Use alpha, bravo and charlie against delta. Record synchronized stereo mixes and traces for both teams locally.
2. Repeat both channels once to completion and once with a hit. Repeat with Mage attacks, smoke and flare.
3. Swap sides. Compare left and right at 4 m and 14 m with and without a wall.
4. Have a listener identify each phase, direction and nearer source without video on headphones and small speakers.
5. Mute sound. Repeat with video only. Compare answers with the event log and check for missing or duplicated warnings.

For the range test, sample 0.1 m inside, at and 0.1 m outside 18 m, 28 m and 180 m.
Check eligibility separately from measured gain. The mixer discards very low gain near a limit.
Repeat with the `80` and `bad` network profiles from `poses/net.json`.

## 8. Out of scope / open questions

Keep healing stone eligibility with SPEC-0003. Keep prompts with #65. Leave portal discovery, timing and combat balance unchanged.

- [x] **Integration owner** — Approve the first pass in §3. Keep the remaining design reversible.
- [ ] **Pablo** — Decide whether to authorize anonymous cues for hidden sources in a later network change.
- [ ] **Audio owner** — Conduct the deferred listening study before accepting the full mix.
- [ ] **Pablo** — Review the remaining priority rules and accessibility changes with SPEC-0034.

## 9. Changelog

- 2026-12-11 — Draft from #67, the local stereo measurements and the code audit.
- 2026-12-12 — Record the first playable scope before implementation.
- 2026-12-12 — Replace electronic tones with cloth, breath, mechanical sounds, sparks and drum strikes.
- 2026-12-12 — Assign SPEC-0036 to audio. Keep the squad signals number in PR #90.
