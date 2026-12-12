# SPEC-0028 — Portal discovery and contested extraction

| Field | Value |
|---|---|
| Status | Draft for a controlled playtest. No change to live rules. |
| Owner | Gameplay lead |
| Reviewers | Simulation, audio, HUD and playtest leads |
| Created | 2026-12-12 |
| GDD sections | [§7.2 and §8.3](../gdd.md) |
| Tracking | [#74](https://github.com/nycrew-studios/riftide/issues/74), [#67](https://github.com/nycrew-studios/riftide/issues/67), [#25](https://github.com/nycrew-studios/riftide/issues/25) |

## 1. Problem

The brief tells players to follow the sound. The compass already shows the bearing and distance to distant portals before activation.
In the recording for #74, two players escaped together at tick 14,795. No rival challenged them.
We need to separate the effect of navigation help from the effect of waiting time.

## 2. References

[GDD §7.2](../gdd.md) uses Arc Raiders as the reference for a public charge and a contested exit.
Keep the public warning and shared circle. Skip automatic map pins because the [map decision](../gdd-changes/2026-12-10-portal-alerts-are-audio-only-layout-only-maps-with-squad-pin.md) reserves marking for players.

**Source check.** The checkout and `origin/main` at `ccbf8ed` use [the same extraction rules](../../combat_core/src/seams.cpp).
[The compass](../../web/src/ui/extractionCompass.ts) hides shut portals and nearby labels within 12 m. It otherwise shows bearing, distance and state.
[The client](../../web/src/main.ts) already accelerates the beacon as the charge progresses.
The discovery rule below is new. No current event confirms that a player discovered a portal.
Both versions of `triggerPortalChargeAlert` print 60 s. In C, read `chargeTicksTotal` from the simulation for that banner.

## 3. Player-facing behaviour

Compare these conditions in separate paired sessions. Keep the same map, seed, equipment and opposing routes within each pair.

| Session | Navigation | Charge | Purpose |
|---|---|---|---|
| A | Current compass | 60 s | Establish the baseline |
| B | Direction only after evidence | 60 s | Compare discovery against A |
| C | Current compass | 35 s | Compare waiting time against A |

**Proposed B.** Show a direction arrow after personal sight, a squad mark from a witness, or a beacon within hearing range.
Use the player's authorized view for sight. A generic ping stays a location and cannot confirm a hidden portal.
Keep a personal sight cue for this raid. Expire a squad cue with its ping. End a beacon cue with its signal.
Combine sources into one arrow. Hide the arrow when no source remains or the portal shuts.
Show no exact range or remote countdown. Keep the local interaction prompt.

Determine beacon eligibility before applying user volume or mute. Show a pulsing arrow with the same timing and direction to muted players.
Do not infer eligibility from audio playback. Spectators inherit only the permitted viewpoint. Rivals can use their own sight and the public beacon.
Neither map gains automatic portal markers. No cue identifies the activator, occupants or their teams.

**All sessions.** Use the existing interaction within 2.5 m after the preset unlocks. The first action starts charging.
Players can leave during the charge. A second action at the open portal starts the 5 s channel.
Any hit, movement input, configured interrupt command, knockout or loss of reach stops the channel.
The player can retry while open. An active channel at expiry can finish or break.
Success extracts all live participants inside the circle on that tick, including downed allies and rivals. Late arrivals stay.

## 4. Rules & tunables (sim)

Use 60 ticks per second. Only C changes simulation data in an isolated fixture. Keep the shipped configuration unchanged.
The [loader](../../combat_core/src/data.cpp) accepts up to 864,000 ticks for a raid time. The experiment uses narrower limits.

| Tunable | File · key | Default | Test bounds | Notes |
|---|---|---|---|---|
| Charge | `poses/balance.json` · `seam.charge_ticks` | 3,600 ticks (60 s) | 2,100 or 3,600 ticks (35 or 60 s) | Use a two-stage preset |
| Stabilized window | Same · `seam.open_ticks` | 3,600 ticks (60 s) | Fixed | Keep the active-channel exception |
| Channel | Same · `seam.channel_ticks` | 300 ticks (5 s) | Fixed | Count the accepted input tick |
| Cooldown | Same · `seam.shut_ticks` | 7,200 ticks (120 s) | Fixed | Success or expiry |
| Reach and group radius | `poses/raid.json` · `seam.reach_m`, `seam.extract_radius_m` | 2.5 m, 3 m | Fixed | Only the channeler needs interaction reach |
| Beacon | Same · `seam.sound_m` | 180 m | Fixed | Match the existing client range |
| First activation | Same · `presets.loop_test.seam.first_tear_tick` | 10,800 ticks (180 s) | Fixed for this preset | Compare runs after unlock |

[Events](../../combat_core/include/combat/events.h) carry the portal index in `value`.
`EV_SEAM_CHARGE` and `EV_SEAM_OPEN` include the initiator and coordinates. Use the location for the beacon.
`EV_SEAM_CHANNEL` identifies the channeler. `EV_SEAM_CHANNEL_END.detail` supplies the result.
`EV_EXTRACT` identifies each departing actor. `EV_SEAM_SHUT` and `EV_SEAM_READY` change availability.
Never derive an extraction from a client timer. Use the existing C++ visibility rules for any new witness check.

## 5. Feel matrix

Each row proposes a presentation. Reuse [the existing sounds](../../web/src/feedback/audio.ts) and coordinate pending channel cues with #67.

| Phase | Animation (self / others) | SFX (listener / range) | VFX | HUD | Camera / haptics |
|---|---|---|---|---|---|
| Discovery | Both keep movement | No extra sound | Visible portal only | B shows an eligible arrow | Follow / none |
| Trigger | Both keep current pose | Public `seam_charge_alert` and activation beacon, 180 m | Existing glow | Direction pulse for eligible listeners | Follow / none |
| Charge | Both move freely | Public accelerating beacon, 180 m | Beacon pulses | Matched pulses with or without audio | Follow / none |
| Open | Both keep current pose | Public stabilized beacon, 180 m | Floor circle | Local interaction prompt | Follow / none |
| Channel | Self stands still, others see the pose | Self hears `tear_channel`, progress per #67 | Circle stays lit | Local progress bar | Follow / none |
| Break | Self resumes movement, others see reaction | Local cancellation per #67 | Stop channel effect | Clear bar and show cause | Follow / none |
| Success or expiry | Departing actors disappear, survivors remain | Local success only on extraction | Circle closes | Outcome or unavailable prompt | Existing outcome view / none |

## 6. Acceptance criteria

These names describe proposed additions. Existing tests do not establish the experimental results.

1. **AC-1** — Given A and B, when sight, marks or beacons change, then only eligible B clients see a direction cue. Neither map adds portal pins. Test `web/tests/full_map.spec.ts` · `portalDiscoveryVisibility`.
2. **AC-2** — Given matched listeners, when one mutes audio, then both receive the same beacon pulses in range. Neither receives a pulse beyond range. Test `web/tests/feel/client_trace.feel.ts` · `mutedPortalParity`.
3. **AC-3** — Given A and C, when a player triggers the portal, then opening follows 3,600 or 2,100 ticks respectively. Both require 300 channel ticks and a 3 m circle. Test `web/tests/feel/seams.spec.ts` · `chargeVariants`. Check the matching banner in `web/tests/feel/client_trace.feel.ts` · `portalChargeLabel`.
4. **AC-4** — Given standing and downed players on both teams, when the channel completes, then everyone inside leaves on the same tick. Anyone outside or entering later stays. Test `web/tests/feel/seams.spec.ts` · `sharedExitBoundary`.
5. **AC-5** — Given interrupted and simultaneous attempts, when the host resolves them, then interruptions cancel progress and each player extracts at most once. Test `combat_core/tests/seams_test.cpp` · `Seams.ContestedExitOrder` and `Seams.InterruptAndRetry`.
6. **AC-6** — Given paired human runs, when observers compare the logs, then each run records idle time, approaches, interruptions and route changes. Use `PortalDiscovery.ContestedPairs` in §7.

## 7. Test plan

Expected areas include simulation, replay, audio, HUD and maps. Resolve the actual plan from changed paths before implementation.
Extend the existing `Seams.TwoStageTriggerChargeStabilizeAndGroupExtract` coverage.
Add a proposed `seams` replay to the native and WebAssembly comparison. Use matched fixtures for A and C.
Place actors at 2.99, 3.00 and 3.01 m. Move one into range one tick late.
Interrupt tick 299, retry, submit two requests for one portal and complete two different portals on the same tick.
Compare event order, player outcomes and checksums within each fixture. Inspect all three supported viewports.

**Human test — `PortalDiscovery.ContestedPairs`**

1. Assign two squads to the portal and a rival approach. Record the preset, seed and audio settings.
2. Alternate A/B order. Repeat with audio muted. Check the two maps, a witness ping and the arrow.
3. Alternate A/C order in a separate session. Exchange roles. Interrupt one channel and contest the next.
4. Record stationary non-channel seconds during charge, first entries into the circle, interruption causes and changes of destination after cues.
5. Compare each pair by team. Record survivor states and exit ticks. Keep 60 s pending review.

## 8. Out of scope / open questions

- [ ] Design and visibility leads — Approve personal sight duration, witness eligibility, spectator rules and arrow precision.
- [ ] Audio and accessibility leads — Agree on occlusion, muted pulse timing and #67 cancellation cues.
- [ ] Playtest lead — Approve the sample size, idle definition and decision criteria before comparing results.
- [ ] Gameplay lead — Decide whether to retain A, adopt B or test a different charge after reviewing both comparisons.

Exclude loot changes, permanent discovery, portal scheduling changes and automatic map pins.

## 9. Changelog

- 2026-12-12 — Drafted separate navigation and charge experiments for #74. No gameplay changes.
