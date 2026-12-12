# SPEC-0034 — Visibility in crowded fights

| Field | Value |
|---|---|
| Status | Draft. Pablo must approve §8 before implementation. |
| Owner | Tactical feedback |
| Reviewers | Pablo, rendering and HUD owners |
| Created | 2026-12-11 |
| GDD sections | [§1, §3.2–3.3, §4.1, §7 and §9](../gdd.md) |
| Tracking | [#68](https://github.com/nycrew-studios/riftide/issues/68) · P0 |

## 1. Problem

At 00:12 in the local Citadel Grounds review, names and damage numbers cover the fighters.
The gold spin covers their feet. Bright effects obscure attack edges on pale stone.
Players need to see where to move and which ally needs help.

### Code audit at `8d15f1b`

| Path | Current behaviour |
|---|---|
| `web/src/ui/botOverlay.ts` | Projects full names, class, rival team and status for bots and allies. It skips human rivals. |
| `web/src/actors/actorView.ts`, `gearTierCue.ts` | Draw health, team rings, rarity trim and separate projected tier labels. |
| `web/src/main.ts`, `web/src/feedback/floatText.ts` | Each hit creates a separate moving number. No shared layout protects the hero. |
| `web/src/feedback/hitFeedback.ts` | Uses team 1 for friendly arcs and hazards. A missing arc can produce a guessed wedge. Slashes and stars draw after the warning mesh. |
| `web/src/world/fogOfWar.ts`, `main.ts` | Torch fog can pass exact hidden coordinates to a sound ripple. Missing nameplate visibility defaults to true. |
| `web/tests/raidDensity.visual.ts`, `downed.visual.ts` | The first measures open loot panels. The second captures a revive. Both select 1280×720. Neither reproduces the crowded fight. |

## 2. References

Use the threat priority from the review's [League of Legends clarity reference](https://www.leagueoflegends.com/en-us/news/dev/clarity-in-league/).
Keep the Hades II ground contrast from GDD §9. Avoid bright full-area fills because they cover feet.
Use the [style bible](../../asset_pipeline/style_bible.md) and the [Citadel mood board](../../asset_pipeline/riftide_asset_moodboard.html) for surface and character colours.

## 3. Player-facing behaviour

These proposals extend [SPEC-0018](0018-raid-loot-side-panels-and-raid-density.md) without changing panel sizes.
Keep the action stack from [SPEC-0017](0017-action-bar-and-pinned-refusals.md).
Keep the world rings from [SPEC-0001](0001-downed-and-revive-feel.md).

### Priority and overlap

Use the urgency order in [SPEC-0027](0027-rescue-extraction-and-danger-audio.md).
Apply it to visual cues even with sound off.

1. Protect the local silhouette, foot ring, facing mark, hostile attack edges and endangered ally symbols.
2. Preserve rescue and extraction progress, smoke and flare symbols, and Help and Danger from [SPEC-0021](0021-squad-pings-and-ultimate-readiness.md).
3. Place health bars, short names, other pings and local damage totals.
4. Place other damage totals, class text, tier labels and decorative effects only in free space.

Draw a dark outer stroke and a coral `#EA665D` inner stroke along the hostile boundary.
Use inward teeth for hostile control, broken lines for allied areas and a solid floor ring with a pointer for self.
Use a cross for a downed ally and brackets for an ally under attack.
Keep the two strokes visible above particles and below opaque bodies and walls.
Draw the visible arc up to each foot. Keep the foot contour at a crossing.
Reduce the brightness of overlapping effects before reducing a warning.
Use a moving inner fuse mark. Keep the outer boundary fixed to the current sim shape.

Project protected regions before placing text.
Include the hero silhouette, foot ring, visible hostile strokes, ally symbols, action cards and touch controls.
Try above, left, then right of each actor. Sort equal priorities by distance to self, then actor ID.
If no position fits, omit the lower priority label.
Move a blocked ally symbol to the squad row with a direction arrow.
Use the same layout for HTML labels and projected world markers.

### Labels and numbers

- Keep a health bar and the first 6 grapheme clusters of an eligible name. Add an ellipsis only when the name is longer.
- Use compact labels whenever projected labels collide or a full label would enter a protected region. Restore full detail when space returns.
- Keep rarity trim. Show the full permitted name, class and tier in a fixed side detail row on hover or keyboard focus.
- Provide a touch inspection button that cycles visible eligible actors. Use the same cycle action for keyboard access.
- Keep combat input separate. Never add a name for an anonymous rival. Clear the detail row immediately on sight loss.
- Render the first damage amount immediately. Add subsequent amounts to the same number during a fixed window from the first hit.
- Group by victim, source, local direction of damage and existing display kind. Keep incoming, outgoing and third-party hits separate.
- Keep heavy emphasis, healing, blocked hits, guard breaks, downs and kills separate. Never add damage to healing.
- Show the sum and count, for example `60 (3 hits)` for 3 hits of 20 each.
- Use the victim as the anchor. Never use a hidden source as a substitute. Drop low-priority labels at the cap.
- Keep individual hit flashes, sim events and damage statistics unchanged.

### Direction and accessibility

Use camera-relative sectors from SPEC-0027. Keep the sector icon and short text visible with sound on or off.
Use a static shape and progress marks in reduced-motion mode. Keep the symbol distinct in monochrome.
A sector indicates direction only. Never show a range, path, target lock or exact hidden position.
Use the nearest free screen edge outside the controls for an off-screen cue.
Combine equal symbols in one sector with a count. Put overflow ally cues in their squad rows.
When sectors compete, order by urgency, then earliest active tick, then oldest cue.
Keep the highest priority arrow in each occupied sector before allocating a second arrow.
A sight break removes exact enemy cues on the next rendered frame.
A visible hazard can remain after its caster disappears. Anchor it only to the hazard.
If an anonymous sound is allowed, use its sector only. Otherwise remove the direction too.
Never project the hidden noise coordinates as a ground ripple.
Do not add sounds, threats or automatic portal markers to either map.

## 4. Rules & tunables (sim)

Change no damage, timing, hitbox, sight, movement or target rule.
Read the viewer's actual team and the raid's solo policy.
Use the server's permitted view and the current local sight result together.
Do not treat fading opacity, old roster coordinates or missing visibility as permission.
Use the followed ally's permitted view for spectators. Clear all cached cues on a view change.

### Event and snapshot mapping

| Input | Proposed presentation and lifetime |
|---|---|
| `EV_MOVE_START(actor,move)`, `ActorSnapshot.moveFrame`, `getDebugShapes()` | Mark visible hostile windup. Draw the sim's projected arc, sphere or capsule. Switch to the active stroke on `active`. Clear on cancel, replacement, recovery or sight loss. |
| `EV_HAZARD(actor,move,value=fuse,value2=slot,detail=radius in mm,x,z)` | Match `HazardSnapshot.id` to the slot. Use current centre, radius and progress. Remove on `EV_HAZARD_BURST`, snapshot removal or visibility loss. Separate slot reuse by spawn tick. |
| `EV_HIT(actor=source,other=victim,value=damage,reaction)` | Merge visible damage using event ticks. Mark an ally under attack on a damaging hit. Use only an authorized direction for a local hit. |
| `EV_DOWN(actor=victim)` / `EV_EXECUTE(other=target)` | Replace brackets with a cross. Keep the execution ring separate. Clear that ring on `EV_EXECUTE_END` or invalid state. |
| `EV_REVIVE(other=target)`, `reviveProgress`, `EV_REVIVE_END(detail)`, `EV_REVIVED(actor=target)` | Show the ring and pulse marks. Show a break for nonzero detail. Show success only on revival. Keep a downed cross after a failed rescue. |
| `EV_DOWN_OUT`, `EV_KO`, `EV_EXTRACT`, `EV_DESPAWN` | Remove that actor's active warning, labels and totals. Reconcile against current roster and actor state before drawing. |
| `EV_SEAM_CHARGE`, `EV_SEAM_OPEN`, `EV_SEAM_CHANNEL`, `EV_SEAM_CHANNEL_END` | Use `value` as seam index. Mirror the beacon cadence, open symbol, countdown marks and close or cut from SPEC-0027. A shut seam alone gives no success. |
| `EV_SEAM_SHUT`, `EV_SEAM_READY` | Clear the sector and countdown for `value=index`. Do not mark a dormant portal. |
| `EV_GADGET(value=1/2,value2=slot)` | Use a star for flare and a cloud for smoke at the visible zone. Clear with the zone. Use only a permitted sector outside sight. |
| Anonymous cue / squad message | Use SPEC-0027's phase and sector or SPEC-0021's validated point and expiry. Never derive an enemy coordinate from either. |

**Missing data.** `combat_core/src/hits.cpp` returns all hitboxes for a move.
The bridge exports shape activity but omits a group's next active interval.
The debug shape describes the attack geometry. The sim checks overlap with the victim's hurtbox and checks for intervening rock.
Use the sim's effective outline for the preview. Do not promise that every point inside deals damage.
The current fallback wedge cannot describe Nova.
`poses/moves/wz_nova.json` has no hitboxes. Its 3.8 m hazard starts on frame 14 with a 2-tick fuse (0.033 s).
`poses/moves/spinning_attack.json` has 4 arc groups. Only the last group specifies stagger.

Propose a read-only sim preview for the next authored shape, phase, control type and cast ID.
Use the effective sim radius and transform. Never copy move data into TypeScript.
Show Nova's preview on the first visible windup frame. Replace it with the hazard when it exists.
For unknown ground targets, show a cast symbol until the sim provides a permitted shape.
Use an outline for the next spin group during gaps. Never show the gap as active damage.
If a late event arrives after the attack ends, skip the warning and record the missed interval.

Proposed presentation values belong in a new `web/src/feedback/tacticalLayout.ts`.
Use 60 ticks/s. Use CSS pixels after viewport scaling.

| Key | Default | Bounds |
|---|---|---|
| `shortNameLength` | 6 grapheme clusters | 4–10 |
| `mergeTicks` | 12 ticks (0.2 s), exclusive end | 6–18 ticks (0.1–0.3 s) |
| `allyHitTicks` | 60 ticks (1 s) after the latest hit | 30–90 ticks (0.5–1.5 s) |
| `maxTotals` | 4 per viewport | 2–6 |
| `edgeWidthPx` | 2 px per stroke | 2–4 px |
| `edgeContrast` | 3:1 against adjacent ground for at least 1 stroke | 3:1–7:1 |
| `maxEdgeSymbols` | 4 per viewport | 2–6 |

Trace visible shape IDs, phase, screen bounds, text placement and suppression reasons under `?trace=1`.
Use `vfx`, `hud` and `float` entries. Keep the list of contributing hit ticks with each sum.
Do not log hidden source data in presentation entries.

## 5. Feel matrix

| Phase | Animation, self / others | SFX from SPEC-0027 | VFX | HUD | Camera / haptics |
|---|---|---|---|---|---|
| Windup | Keep authored poses | Hostile control below 28 m | Outlined preview | Direction when permitted | No added motion |
| Active / overlap | Keep strikes and dodges | Prioritize local impacts | Active strokes above effects | Compact names, grouped totals | Keep existing hit response |
| Ally hit / down | Keep reaction / fall | Impact / priority down | Brackets / cross | Squad row and direction | No added motion |
| Rescue / exit | Keep channel poses | Breaths at 18 m / clicks at 28 m | Ring / circle marks | Progress and permitted sector | Unchanged |
| Gadget deployment | Keep throw | Flare / smoke below 28 m | Star / cloud | Sector if permitted | Unchanged |
| Completion / cut | Keep result pose | Outcome / cut per §3 of SPEC-0027 | Check / broken ring | Clear expired marks | Unchanged |
| Sight loss | Hide unseen actor | Only permitted anonymous cues | Remove actor effects | Clear inspection and exact arrows | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — Given the §7 fight, when effects overlap, then no text intersects protected regions. Both floor types retain the required edge contrast. Extend `web/tests/raidDensity.visual.ts`.
2. **AC-2** — Given Nova and a spin, when each phase occurs, then match the sim preview and active shape within 1 CSS pixel. Verify all 4 groups, cancellation and late delivery. Extend `web/tests/feel/client_trace.feel.ts` and `web/tests/raidDensity.visual.ts`.
3. **AC-3** — Given damage of 20 at ticks 0, 6, 11 and 12, when grouped, then show totals of 60 and 20. Separate other victims, sources and heals. Add `web/tests/tacticalLayout.spec.ts`.
4. **AC-4** — Given overlapping labels, when a player inspects a visible actor, then show the permitted class and tier. Clear on sight loss. Verify keyboard, pointer and touch in `web/tests/raidDensity.visual.ts`.
5. **AC-5** — Given a muted player, when a squadmate falls, then retain the cross and rescue state through overlapping attacks. Verify every §4 symbol without colour or motion in `web/tests/downed.visual.ts`.
6. **AC-6** — Given 2 allies and 1 rival, when teams swap or smoke breaks sight, then preserve hostile classification and remove hidden cues. Verify the rival and spectator views in `web/tests/feel/multiplayer.feel.ts`.

## 7. Test plan

This draft needs 0 builds and 0 tests.
After approval, include the sim preview, client trace, multiplayer and headless visual checks in the combined pass.
Keep the SPEC-0018 loot performance case separate from the new fight case.

1. Use `?trace=1`, manual steps and the scenario ABI. Use Citadel Grounds doorway `d_shall_center` and Sunken Vault doorway `d_vestibule_hall`.
2. Use each doorway centre as the origin. Place self at (0, 1) m and allies at (−1, 1) and (1, 1) m.
3. Place a rival Mage at (0, −1) m and a rival Swordmaster at (1, −1) m. Start the spin. Start Nova 15 ticks (0.25 s) later.
4. Repeat with one ally down and the other reviving. Capture windup, overlap, interruption and sight loss. Verify a dark room and pale stone with fixed lighting.
5. Inspect each capture at 1920×1080, 1280×720 and 844×390 with `?touch=1` on mobile. Repeat muted and in monochrome.

Use a clean frame from the same camera for ground contrast samples.
Use `scenario().place` and `queueInput` for scripted actors. Require both `MOVE_START` events in the trace.
Use separate runs for the uninterrupted rescue and the hostile interruption.
For the uninterrupted case, keep both rescuers outside the attack boundaries. Retain the same camera direction.
Compare projected geometry with the visible stroke after postprocessing.
Exclude wall and body occlusion from the edge sample. Require visible floor samples for each attack.
Use the real online harness separately. Its clients cannot use the offline scenario ABI.

## 8. Out of scope / open questions

Leave invalid prompts with #65. Leave class bindings, portal discovery, map design and balance unchanged.

- [x] **Coordinator trial decision, 2026-12-12.** Use a 1 s ally warning after damage. Give hostile warnings priority.
- [x] **Coordinator trial decision, 2026-12-12.** Use compact labels on overlap. Group damage for 12 ticks from the same source to the same target.
- [ ] **Pablo** — Approve the early sim preview and the sector policy from SPEC-0027.
- [ ] **Rendering owner** — Confirm the contrast threshold and the measurement method on both surfaces.

## 9. Changelog

- 2026-12-11 — Draft from #68 and the rendering, visibility and trace audit.
