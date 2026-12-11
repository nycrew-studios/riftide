# SPEC-0014: Deploy veil, moving the First Raid Brief off the play space

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §2 Core loop (Dive Into Rift), §3.2 Kit, §4.1 Belt / Safe Pocket |
| Tracking | [UI exploration](../ui-open-design-exploration.md) · Open Design `hud/` (DeployVeil, BriefTab) and `lobby/` (DIVE → deploy) · feel review backlog #13 |

## 1. Problem

Feel review, playtest note (2026-12-10): *"The First Raid Brief stays over the top-centre HUD during the first minute of the raid."*

`OnboardingStrip` ([onboardingStrip.ts](../../web/src/ui/onboardingStrip.ts)) shows 4 tip cards for `ONBOARDING_AUTO_HIDE_SEC = 60` seconds at the top centre. A mode banner ("SWORDMASTER · THE SUNKEN VAULT · 1 ALLY / 2 RIVAL BOTS") is stacked under it ([03-raid-hud-early](../ui-open-design/current/03-raid-hud-early-1920.jpg)). Together they cover the area where enemies come from in the first fight. There is also no "drop-in" moment: the Guildhall cuts straight to gameplay. The brief's `[F] Loot · Rift · Revive` card is also the only place revive is taught (feel review observation).

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Arc Raiders** | An elevator ride up to the surface gives a few seconds of framing (map, squad, conditions) before control. | A short deploy moment that carries the briefing. |
| **Escape from Tarkov** | Map, time and conditions on the loading screen; the HUD stays empty after spawn. | Use loading/queue time for information. |
| **Apex Legends** | Squad banner during the drop, then out of the way. | A squad and map line that collapses away once you have control. |
| **Open Design `hud/` + `lobby/`** | The lobby's single DIVE lands on a **deploy veil**: map name in display type, "Deploying · Trio with Sera and Odile · 12 raiders", a countdown, a *Drop now* button and **five** brief tiles (kit, belt, F search & revive, Tab pack & Safe Pocket, and *Listen: Rift tears hum, they are not on your map*). On drop it folds into a collapsible **First Raid Brief** card at the top left under the squad frames, which auto-collapses after 9 s; on touch it stays folded. | The veil, the five tiles (the Listen tile teaches the GDD §7.2 no-markers rule), and the corner card. We add an `F1` reopen. We do **not** copy the veil's transparency: in OD's render the world's room outlines show through the brief text. |

## 3. Player-facing behaviour

- **When it shows:**
  1. Queue or loading after pressing DIVE (online or local).
  2. Then the first moment of control.
  - The veil never blocks input once the hero is controllable.
- **Veil content:**
  - Map name and art.
  - Mode (Solos/Trios) and the live Rift Storm modifier.
  - Squad names and classes.
  - Five brief tiles: today's four `ONBOARDING_TIPS` (with revive taught explicitly: "[F] Search chests · **revive a downed ally**") plus **Listen · Extraction: Rift tears hum; follow the sound, they are not on your map**.
  - The scrim behind the text is ≥ 85 % opaque, so no world geometry shows through the text.
  - Queue state ("Finding raid… 0:12") when online.
- **Hand-over:** on the first playable tick the veil fades and wipes upward over 600 ms. The tiles fold into a **First Raid Brief** card at the top left, under the squad frames. It auto-collapses to its title bar after 9 s. The mode line collapses into the timer cluster.
  - Nothing is drawn at the top centre.
- **Reopen:** `F1` or a tap on the tab opens the brief as a non-modal side card. It closes on any move or attack input.
- **First raid vs later:**
  - First raid on an account: the veil holds for at least 4 s (skippable with any key).
  - Later raids: the veil only covers the real load or queue time. "Don't show the brief" in Settings hides the cards but keeps the map and squad line.
- **Others see:** nothing. This is local UI.

## 4. Rules & tunables (sim)

No sim rules. The veil is presentation only and reads queue/load state the client already has.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Minimum veil time, first raid | `web/src/ui/deployVeil.ts` · `FIRST_RAID_MIN_MS` | 4000 ms | 0–8000 ms | Skippable |
| Wipe-out duration | `deployVeil.ts` · `WIPE_MS` | 600 ms | 300–1000 ms | |
| Old auto-hide | `onboardingStrip.ts` · `ONBOARDING_AUTO_HIDE_SEC` | removed | | The top-centre strip is retired |
| Persisted dismiss | `meta/settingsStore.ts` · `onboardingDismissed` | reused | | Now hides only the cards |

Events: none new. It uses the existing raid-start / first-snapshot signal and the online queue state.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Veil (load/queue) | Slow parallax on map art / not needed | Low Rift drone bed, self | Teal Rift shimmer at the veil edge | Map, storm, squad, brief cards, queue time | Camera holds a wide shot of the spawn |
| Hand-over | Veil wipes up 600 ms; cards fly to the corner tab | Deploy "whoosh" + Rift tear, self | Tear-open flash at the hero | Brief tab appears; top centre stays empty | Camera eases from wide to gameplay zoom over 600 ms |
| Reopen (F1) | Side card slides in 160 ms | Paper flick, self | None | Brief side card | None |

## 6. Acceptance criteria

1. **AC-1:** Given a raid in progress, when any time after the first playable tick is sampled, then no onboarding/brief element intersects the top-centre band (x 30–70 %, y 0–25 %). → `web/tests/visual.spec.ts` (Gate 6 rect check)
2. **AC-2:** Given a first raid, when the hero becomes controllable, then the veil is gone within `WIPE_MS` and input is accepted on that tick. → `web/tests/deployVeil.spec.ts` (new)
3. **AC-3:** Given a raid, when `F1` is pressed, then the brief side card opens, and the next move input closes it. → `web/tests/deployVeil.spec.ts`
4. **AC-4:** Given the brief tiles, when they render, then one teaches revive with the `[F]` key and one teaches that extraction is found by sound, not the map. → `web/tests/deployVeil.spec.ts`
5. **AC-5:** Given the veil over a lit world, when contrast is sampled under the brief text, then it is ≥ 4.5:1. → `web/tests/visual.spec.ts`

## 7. Test plan

- Impact areas: UI/HUD/CSS, so Vitest plus the 3-viewport Playwright gate.
- New: `web/tests/deployVeil.spec.ts`. Update Gate 6 and Gate 10 screenshots.
- Manual:
  1. Clear the `onboardingDismissed` setting and dive. You should see the veil, then the wipe, then the Brief tab.
  2. Press `F1`, then move. The card should close.
  3. Dive online and check that the veil shows the queue time.
  4. At 844×390, check that the veil fits without scrolling.

## 8. Out of scope / open questions

- [ ] Deploy SFX and the camera ease touch the feel layer. Should they ship with this spec or wait for the feel-review owner? **Pablo decides.**
- [ ] Do we keep a mode line in the HUD at all after the hand-over, or only in the pause menu? **Pablo decides.**
- The lobby's DIVE consolidation (one primary CTA) is part of the lobby layout spec (follow-up), not this one.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
