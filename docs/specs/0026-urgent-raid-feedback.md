# SPEC-0026 — Urgent sounds and combat visibility

| Field | Value |
|---|---|
| Status | Draft. The gameplay owner approved warning priority, combined damage and visible threats only. |
| Owner | Gameplay |
| Reviewers | Audio and HUD leads |
| Created | 2026-12-12 |
| GDD sections | §3.3 and §7 |
| Tracking | [#67](https://github.com/nycrew-studios/riftide/issues/67) and [#68](https://github.com/nycrew-studios/riftide/issues/68) |

## 1. Problem

The review found silence during a rescue and an exit. A potion and a successful revive shared one sound.
In Grand Hall, names and repeated damage covered the fighters. Pale stone reduced the contrast of attack edges.

## 2. References

Keep the portal beacon in `web/src/feedback/audio.ts` and the action progress in SPEC-0017.
Use the existing revive ring from SPEC-0001. Keep the label limits from SPEC-0018.
These cues already identify the person and the elapsed time. Avoid a second progress bar.

## 3. Player-facing behaviour

The client gives imminent control, rescue and escape priority over routine hits.
The rescuer and patient hear a rising pair of notes. The player escaping hears a lower pulse.
A short falling note means interruption. Each success has its own ending. Drinking keeps its current sound.
Keep the accelerating public portal beacon independent of the final channel.

Keep the local silhouette, ally distress symbol and visible attack edges clear. Move labels before moving a warning.
When labels collide, keep the callsign first. Hide the bot prefix and class suffix. Keep full class and gear details in the roster or kit view.
Keep the team number and downed state on the short label. Retain the full label in the accessible name.
Reserve the local hero, visible raiders and the finisher arrow before placing damage numbers and labels.
Lift damage and healing numbers above occupied space. Try the original column first.
If the HUD blocks that column, try the nearest gap on a higher row within one number width.
Use only visible obstacles to choose the side. Keep the original position when no higher row fits.
Draw warning edges after transparent spell effects. Solid objects still block the warning.
Combine repeated damage to the same visible actor from the same source and damage category. Keep healing, critical hits and guard breaks separate.
An edge arrow can point only to a visible source with a confirmed combat warning. Remove it on loss of sight, cancellation or impact.
Never predict a hidden attack. Spectators use the followed player's view.
When a rival leaves torch sight, remove the attack shape and target markers immediately.
The silhouette can finish fading. Keep muffled footsteps behind walls. Never draw a ring at the sound source.
Use the current view for hits, blocks and guard breaks. A cached actor can be outside that view.
If only the victim is visible, show contact at the victim without revealing the attack direction.
Keep damage, hit-stop and the victim's reaction unchanged. Restore direction only for new impacts after sight returns.

The first direction cue covers a confirmed finisher. EV_EXECUTE names both participants.
Give this warning priority over routine swings that share the recording. Keep the existing hearing range and volume.
Show a violet chevron beside the downed player. Point it at the visible attacker.
Use the current camera projection and the current visibility result on every frame.
Hide the chevron when the channel ends, the actors overlap, or the viewer loses sight.
Show the rescue or finisher ring only while its target is visible. Keep the channel timer running during sight loss.
General attacks do not identify a victim before impact. Keep those attacks out of this cue.
Use the simulation arc for visible hostile windups. Keep both contrast bands inside its radius and angles.
The outer band is dark. The adjacent light band stays visible on dark stone.
Keep the interior translucent. Fill it from the inner edge as the simulation advances.
Do not draw a guessed melee arc for a move that has no arc. Preserve separate projectile and hazard effects.
Clear the warning on loss of sight, interruption or the first active frame.
Place smoke and flare audio at the active zone. Only play a rival zone sound when the effect is visible.
Use the same check for the rival zone and its sound. Test sight to the near edge of smoke.
Keep the range check and the wall check to the centre. Another smoke cloud can block the view.

## 4. Rules and tunables

No changes to simulation timing, damage, sight, or attack shapes. Use confirmed events and existing visibility.
The following client values are proposals. Presentation must never advance an interaction.

| Setting | Source | Initial value | Bounds |
|---|---|---|---|
| Merge window from first hit | `web/src/feedback/floatText.ts`, `DAMAGE_WINDOW_TICKS` | 12 ticks (0.20 s) | 1–18 ticks |
| Proposed repeat suppression per ordinary cue and source | `web/src/feedback/sfxMix.ts`, pending audio review | 6 ticks (0.10 s) | 0–12 ticks |
| Channel pulse interval | `web/src/feedback/channelAudio.ts`, `ChannelAudio.pulse` | 60 ticks (1 s) | 30–90 ticks |
| Local world sound falloff | `sfxMix.ts`, existing MAX_HEAR_DIST_M | 28 m | Existing limit |
| Finisher chevron offset | `web/src/ui/finisherWarning.ts` | 38 CSS px | 28–48 CSS px |
| Compact label proximity | `web/src/ui/raidLabels.ts` | 160 × 40 CSS px | 100–240 × 24–56 CSS px |
| Dark and light boundary bands | `web/src/feedback/attackWarning.ts` | 2 pixels each | 1–3 pixels each |

The current mixer checks repeats by cue across all sources for 45 ms (`RETRIGGER_WINDOW_S`).
An urgent cue can replace a routine cue during this interval. A routine cue cannot replace an urgent cue.
The proposed 6-tick limit per source still needs approval.

Use REVIVE, REVIVE_END and REVIVED for rescue. Use SEAM_CHANNEL and SEAM_CHANNEL_END for the final channel.
Check the end reason before playing a conclusion. Stop scheduled pulses on death, cancel, mute, disconnect, spectate change and scene disposal.
Use the existing GADGET event and authorized gadget state to distinguish smoke from flare. Only signal control if the simulation identifies a visible threat.
Keep one loop per raid, actor and interaction. Event confirmation must not replay a predicted start.

## 5. Feel matrix

| Phase | Animation | Sound and audience | Visual effect | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Rescue starts | Existing kneel | Rising notes for participants | Existing ring | Ally and time | Unchanged |
| Exit starts | Existing stance | Low pulse for traveller | Portal rim | Exit and time | Unchanged |
| Progress | Hold pose | Distinct participant pulses | Ring advances | Existing bar | Unchanged |
| Success | Rise or exit | Rescue chord or exit cadence | Ring closes | Revived or escaped | Unchanged |
| Interrupt | Release pose | Falling note for participants | Clear ring | Existing reason | Unchanged |
| Smoke or flare | Keep throw | Hiss or bright snap for authorized listeners | Cloud or star | Distinct shape | Unchanged |
| Imminent control | Keep telegraph | Short warning for affected player | Contrasting inside and outside edges | Visible bearing only | Unchanged |
| Confirmed finisher | Existing kneel | Existing finisher sound | Violet ring | Visible attacker chevron | Unchanged |
| Repeated hits | Keep reactions | Reduce identical hits during warnings | Combine matching totals | Preserve distress symbol | No added shake |
| Hidden attacker hits a visible victim | Keep hit-stop and reaction | Keep the victim's contact sound | Scatter sparks without a bearing | Show the result without directional motion | Omit the directional kick and keep haptics unchanged |

Proposed audience rule for all phases: nearby allies and rivals hear permitted world starts and endings within 28 m.
Use the existing wall filter for audible public events. Never reveal a hidden actor through a new sound, marker or label.
Keep progress private to participants. Muting leaves all visual cues active.

## 6. Acceptance criteria

1. **AC-1** — Given a rescue and an exit, each start, pulse, cancel and success differs from drinking. Verify in `audio.spec.ts` and `client_trace.feel.ts`.
2. **AC-2** — Given a crowded fight, a repeat burst cannot suppress urgent cues. Smoke and flare differ. Check wall filtering and disposal in `combatSfx.spec.ts`.
   Play a routine swing, the confirmed finisher and another swing within 45 ms. Only the finisher can replace the first swing.
3. **AC-3** — Given a doorway, repeated hits combine only within their group. Verify the merge window in `actionBar.spec.ts`. Check label clearance in `raidDensity.visual.ts` and `downed.visual.ts`.
   At 844×390, check that the damage numbers clear the centre of the fight on both floors.
4. **AC-4** — Given a muted listener, each urgent signal has a visible equivalent. Breaking sight removes hostile direction on that frame. Check `multiplayer.feel.ts`.
5. **AC-5** — A visible finisher points toward the attacker until cancellation or sight loss. Check `downed.visual.ts` and `downedPresentation.spec.ts`.
   Hide both rings on target sight loss. Verify the original progress and interruption expiry after sight returns.
6. **AC-6** — Check arc geometry, cancellation, visibility and active frames in `hollow.spec.ts`. Inspect windups on both floors in `raidDensity.visual.ts`.
   Check that a fading silhouette supplies no warning until the rival returns to sight.
7. **AC-7** — In `hollow.spec.ts`, compare two hidden attackers on opposite sides of a visible victim.
   Neither hit, block nor guard break supplies an attack direction. A hidden victim shows no impact.
   Restore sight and check that new hits supply opposite directions. Check the camera kick in `client_trace.feel.ts`.

## 7. Test plan

1. Use the same seeded doorway fight on dark Citadel stone and pale Parish stone.
2. Capture 1920×1080, 1280×720 and 844×390 touch. Compare repeated hits, ally distress and sight loss.
3. Record stereo output for both teams near, far and behind a wall. Repeat with mute.
4. Ask each listener to identify event, direction and distance without reading the trace. Record errors and blocked cues.

## 8. Open questions

- [ ] Audio lead — Approve the proposed audience, interval and repeat limits after listening.
- [ ] Combat lead — Which confirmed control events carry the affected player and a visible source?
- [ ] HUD lead — Confirm the merge window and the shortest readable label on touch.

## 9. Changelog

- 2026-12-12 — Applied the visible threat rule to camera movement, sparks and damage text after contact.

- 2026-12-12 — Recorded the agreed priority and visibility rules. The remaining settings need review.
- 2026-12-12 — Distinguished the current 45 ms repeat check from the proposed limit per source. Identified the pulse timer and damage merge test.
