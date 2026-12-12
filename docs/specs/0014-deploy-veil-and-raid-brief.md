# SPEC-0014: Deploy veil, moving the First Raid Brief off the play space

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §2 Core loop (Dive Into Rift), §3.2 Kit, §4.1 Belt / Safe Pocket, §6.3 World premise |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 7 · prototype [`riftcut-d2/hud/`](../ui-open-design/prototype/riftcut-d2/hud/index.html) step `deploy` ([DESIGN_NOTES](../ui-open-design/prototype/riftcut-d2/hud/DESIGN_NOTES.md)) · feel review backlog #13 |

## 1. Problem

Feel review, playtest note (2026-12-10): *"The First Raid Brief stays over the top-centre HUD during the first minute of the raid."*

`OnboardingStrip` ([onboardingStrip.ts](../../web/src/ui/onboardingStrip.ts)) shows 4 tip cards for `ONBOARDING_AUTO_HIDE_SEC = 60` seconds at the top centre. A mode banner ("SWORDMASTER · THE SUNKEN VAULT · 1 ALLY / 2 RIVAL BOTS") is stacked under it ([03-raid-hud-early](../ui-open-design/current/03-raid-hud-early-1920.jpg)). Together they cover the area where enemies come from in the first fight. There is also no "drop-in" moment: the Sanctuary cuts straight to gameplay. The brief's `[F] Loot · Rift · Revive` card is also the only place revive is taught (feel review observation).

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Arc Raiders** | An elevator ride up to the surface gives a few seconds of framing (map, squad, conditions) before control. | A short deploy moment that carries the briefing. |
| **Escape from Tarkov** | Map, time and conditions on the loading screen; the HUD stays empty after spawn. | Use loading/queue time for information. |
| **Apex Legends** | Squad banner during the drop, then out of the way. | A squad and map line that gets out of the way once you have control. |
| **Riftcut design 2** (decided) | The deploy veil: a teal shard banner with the map name over a ≥ 90 % scrim, the sub-line "Trio with Sera and Odile · 12 raiders · dropping in **N** s", the First Raid Brief as five "field orders" columns on ledger paper, and an amber **Drop now** button (`Space`) with the same number on a chip. **No countdown ring.** When the count ends (or Drop now) the veil fades and the paper folds into a brief card at the top left, under the squad frames. Screens: [hud-deploy-1920](../ui-open-design/proposed/riftcut-d2-hud-deploy-1920.jpg), [hud-deploy-touch](../ui-open-design/proposed/riftcut-d2-hud-deploy-touch.jpg), [hud-play-1920](../ui-open-design/proposed/riftcut-d2-hud-play-1920.jpg) (folded brief). | All of it. We add an `F1` reopen. |

## 3. Player-facing behaviour

- **When it shows:**
  1. Queue or loading after pressing Dive (online or local).
  2. Then up to the first moment of control.
  - The veil never blocks input once the hero is controllable.
- **Veil content:**
  - Map art under a scrim of ≥ 90 % (`rgba(8,9,14,.92)` at the centre to `.97` at the edge), so no world geometry shows through text.
  - One teal `.rc-banner` with the map name, and the sub-line: mode and squad ("Trio with Sera and Odile"), raider count, the live Rift Storm modifier, and the count ("dropping in **5** s").
  - The brief on one `.rc-ledger` sheet ("Field orders · first raid"), five columns:
    1. **Your kit** (`LMB RMB Shift Q E R`): light chain, heavy, leap, two skills and an ultimate, set by your class.
    2. **Tactical Belt** (`1 2 3 4`): four quick slots; a potion heals over 5 s.
    3. **Search & revive** (`F`): hold F at a chest, or over a downed squadmate.
    4. **Satchel & Safe Pocket** (`I`, `Tab`) — Only slot 1 protects valuables and consumables. You drop keys, weapons and armour if you fall.
    5. **Listen · Extraction**: a rift tear hums; follow the sound, tears are never on your map.
  - **Drop now** (`.rc-btn--primary --lg`, keycap `Space`) with a number chip that matches the banner count.
- **The count:** there is no ring. The seconds to the drop show in the banner sub-line and on the Drop now chip. On touch the sub-line is hidden, so only the button counts.
  - Local raid, first raid on the account: the count is the remaining veil time (§4), and Drop now skips it. A later local raid has no load time, so it has no count and hands over at once.
  - Online, while the queue has not matched: the sub-line reads "Finding raid… 0:12" (elapsed), the chip is hidden and Drop now is disabled ("Waiting for raid"). Once the server gives a start time, the count takes over.
- **Hand-over:** on the first playable tick (or Drop now), the veil fades out over `WIPE_MS`. The brief lands as a card at the top left, under the squad frames, open on desktop and folded to its title bar on touch. It folds by itself after `BRIEF_FOLD_MS`. The mode line goes into the clock + haul plate at the top right.
  - Nothing is drawn at the top centre, and nothing in the middle 40 % × 40 % (SPEC-0018).
- **Brief card in raid (`.rc-raid`):** paper at alpha .86, width `--hud-mate-w` (240 px @1920, 212 @1280, 186 touch), title 18 / 16 / 14 px, rows ≥ 12 px. Toggle button ≥ 44 px on touch.
- **Reopen:** `F1` or a tap on the card title toggles it open. It folds on any move or attack input.
- **First raid vs later:**
  - First raid on an account: the veil holds for at least `FIRST_RAID_MIN_MS` (Drop now or any key skips it). The sim does not step during the hold, and a key held through hand-over reaches the game.
  - Later raids: the veil only covers the real load or queue time. "Don't show the brief" in Settings hides the field orders and the corner card but keeps the map and squad line.
- **Others see:** nothing. This is local UI.

## 4. Rules & tunables (sim)

No sim rules. The veil is presentation only and reads the queue/load state the client already has.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Minimum veil time, first raid | `web/src/ui/deploy/deployModel.ts` · `FIRST_RAID_MIN_MS` | 4000 ms | 0–8000 ms | Skippable |
| Local-raid count, first raid only | `deployModel.ts` · `LOCAL_DROP_S` | 5 s | 0–10 s | Prototype counts 5. Later local raids have no count |
| Veil fade-out | `deployModel.ts` · `WIPE_MS` | 320 ms | 200–1000 ms | Prototype fade |
| Brief auto-fold | `deployModel.ts` · `BRIEF_FOLD_MS` | 9000 ms | 4000–20000 ms | Desktop only; touch starts folded |
| Veil scrim | `ui/deploy/deploy.css` · `--hud-scrim-veil` (from `riftcut/tokens.css` · `--rc-scrim-veil`, `--rc-scrim-veil-edge`) | .92 centre, .97 edge | ≥ .90 | AC-5 |
| Old auto-hide | `onboardingStrip.ts` · `ONBOARDING_AUTO_HIDE_SEC` | removed | | The top-centre strip is retired |
| Persisted dismiss | `meta/settingsStore.ts` · `onboardingDismissed` | reused | | Now hides only the brief |

Events: none new. It uses the existing raid-start / first-snapshot signal and the online queue state.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Veil (load/queue) | Banner slams in (`.is-slam`); count ticks / not needed | Low rift drone bed, self | Teal seam on the banner | Map, squad, storm, field orders, count on banner + Drop now | Camera holds a wide shot of the spawn |
| Hand-over | Veil fades `WIPE_MS`; the paper lands top-left (`is-landing`) | Deploy whoosh + rift tear, self | Tear-open flash at the hero | Brief card top-left; top centre and middle stay empty | Camera eases from wide to gameplay zoom over 600 ms |
| Reopen (F1) | Card unfolds 160 ms | Paper flick, self | None | Brief card open | None |

## 6. Acceptance criteria

1. **AC-1:** Given a raid in progress, when any time after the first playable tick is sampled, then no brief element intersects the top-centre band (x 30–70 %, y 0–25 %) or the middle 40 % × 40 %. → `web/tests/visual.spec.ts` (Gate 6 rect check)
2. **AC-2:** Given a first raid, when the hero becomes controllable, then the veil is gone within `WIPE_MS` and input is accepted on that tick. → `web/tests/deployVeil.spec.ts` (new)
3. **AC-3:** Given the veil with a known drop time, when it renders, then the banner count and the Drop now chip show the same whole seconds, and the veil contains no ring or circular progress element. → `web/tests/deployVeil.spec.ts`
4. **AC-4:** Given the brief, when it renders, then it has five columns, one teaches revive with the `F` key, one teaches that extraction is found by sound, not the map, and no text contains "guild". → `web/tests/deployVeil.spec.ts`
5. **AC-5:** Given the veil over a lit world, when contrast is sampled under the brief text, then it is ≥ 4.5:1. → `web/tests/visual.spec.ts`
6. **AC-6:** Given a raid, when `F1` is pressed, then the brief card opens, and the next move input folds it. → `web/tests/deployVeil.spec.ts`

## 7. Test plan

- Impact areas: UI/HUD/CSS, so Vitest plus the 3-viewport Playwright gate.
- New: `web/tests/deployVeil.spec.ts`. Gate 12 asserts `#onboarding-strip` and `#onboarding-dismiss-btn`; it changes in the same PR to the veil and brief card. Update Gate 6 and Gate 10 screenshots.
- Manual:
  1. Clear the `onboardingDismissed` setting and dive. You should see the veil and its count, then the fade, then the brief card top-left.
  2. Press `F1`, then move. The card should fold.
  3. Dive online and check that the veil shows the queue time and a disabled Drop now.
  4. At 844×390, check that the veil fits without scrolling and Drop now counts.

## 8. Out of scope / open questions

- [ ] Deploy SFX and the camera ease touch the feel layer. Should they ship with this spec or wait for the feel-review owner? **Pablo decides.**
  - **Default taken:** neither ships with the UI slice. No camera change, and no sound (the audio set has no deploy whoosh; `tear_open` and `dodge_whoosh` are other cues and are not reused). The feel-review owner picks them up later.
- [ ] Do we keep a mode line in the HUD at all after the hand-over, or only in the pause menu? **Pablo decides.**
  - **Default taken:** kept. It sits in the top-right clock + haul plate as a small cell (squad word over the map name, e.g. `Duo` / `Sunken Vault`), hidden on touch. The old top-centre raid-start banner (class · map · bots) is removed.
- [ ] Online: does the server send a start time the veil can count down to, or only "match found"? If only the latter, the online veil shows no count. **Netcode owner.**
  - **Default taken:** only "match found". `onlineClient.ts` receives `raid_start { port, ticket }` and the lobby state (`queueSquads`, `queueSecondsLeft`, the bot-fill launch ETA of the queue). Neither is a start time for the raid. The online veil therefore shows "Finding raid… m:ss" (time since the match was found), the chip is hidden and Drop now is disabled. It hands over on the first playable tick. `DeployModel.setStartAt()` takes a start time when the server adds one.
- The Dive tab flow (Party → Map → Dive) is SPEC-0015's. The Extracted / Fallen settlement is a separate phase 7 item.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
- 2026-12-11: Aligned with the decided Riftcut design 2. "Guildhall" becomes the Sanctuary (no guild fiction). No countdown ring: the count is in the banner sub-line and on the Drop now button chip (button only on touch). The brief is five field-orders columns on one ledger sheet, folding into a top-left card (open on desktop, folded on touch) with raid density sizes. Scrim raised to ≥ 90 %; veil fade 320 ms as in the prototype; brief auto-fold 9 s named as a tunable. AC-3 added for the count and AC-4 for the no-guild copy. References point at the riftcut-d2 HUD prototype.
- 2026-12-11: Implemented in `feat/ui-riftcut-p7-veil` (phase 7). Choices where the spec left room:
  - Review fix (master decision, SPEC-0014 §3): only a **first** local raid holds, for `max(LOCAL_DROP_S, FIRST_RAID_MIN_MS)` (sim paused from `startRaid`, 0 ticks under the veil, input off). Later local raids have no load time and hand over at once (the veil may flash for up to `WIPE_MS` or not show). This replaces the first draft, which held every local raid for 5 s. An online raid is never held, so `FIRST_RAID_MIN_MS` does not apply online: the veil hands over on the first playable tick (AC-2).
  - Online, the veil starts when the lobby reports `in_raid` (match found), not during the pre-match queue. The queue stays in the Dive panel, which has its own Cancel. A raid rejoin shows no veil and no card.
  - Any key skips the veil (not Esc, F-keys, modifiers); the key never reaches the game.
  - The card folds on any key press or pointer press outside it after hand-over; F1 or a tap on the title toggles it. "Don't show the brief" is on the veil ledger and on the card; the Settings toggle is left to the hub screens slice.
  - The Rift Storm modifier has no client data yet, so the banner shows it only when the HUD state supplies one.
  - QA entry points `__riftide.selectClass` and `quickDive` start without the veil unless called with `{ deploy: true }`.
  - Extracted / Fallen settlement restyled over the paintings: kit banner, one ledger with the haul on `createItemSlot()`, stat plates and **Return to Sanctuary** (`#settle-hall-btn`).
- 2026-12-11: Phase 7 review fixes: the hold starts in `startRaid` (explicit raid-start call, no elapsed-time guess); a held key reaches `Input` at hand-over; the online "ONLINE RAID LIVE" banner is removed (the veil and the mode line cover it); QA entry points pass the skip flag through `startRaid`; the local count freezes while the pause menu is open, and the pause menu sits above the veil; the settlement plates keep **Rivals** and **Damage** next to Haul value, XP and Slain / Items lost (five plates, as the prototype).
