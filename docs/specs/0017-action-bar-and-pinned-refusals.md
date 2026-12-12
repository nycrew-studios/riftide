# SPEC-0017: Action bar and pinned refusals

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran (HUD owner) |
| Created | 2026-12-11 |
| GDD sections | §3.3 Downed & squad recovery, §4.1 Tactical Belt / Safe Pocket, §7.2 Extraction |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 5 · prototype [`riftcut-d2/hud/`](../ui-open-design/prototype/riftcut-d2/hud/index.html) ([DESIGN_NOTES](../ui-open-design/prototype/riftcut-d2/hud/DESIGN_NOTES.md), "Where each action shows now") · kit `.rc-action`, `.rc-toast--refusal` in [KIT_NOTES](../ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md) · amends [SPEC-0001](0001-downed-and-revive-feel.md) §3.1 · presents [SPEC-0002](0002-heal-over-time-consumables.md) · used by [SPEC-0013](0013-kit-bar-and-tactical-belt.md), [SPEC-0018](0018-raid-loot-side-panels-and-raid-density.md) |

## 1. Problem

Progress and refusals are scattered over the raid screen, and the worst of them sit in the middle:

- **Progress is text in the prompt.** Revive, tear and portal channel show as `REVIVING NAME… 43% (HOLD F)` / `PORTING OUT… 60%` inside `.interact-prompt` (`web/src/ui/hud.ts`). Search has its own `.scan-progress-fill` in the loot drawer and a bar inside each unrevealed tile. Downed and give-up have their own `#downed-panel`. Drink has only the belt tile fill.
- **Refusals are a centre banner.** `EV.ITEM_REFUSED` shows one generic `showBanner('CANNOT EQUIP OR STORE · CHECK CLASS, SLOT, OR SAFE POCKET RULES')`; cooldown, mana and stamina each show a centre banner too ([main.ts](../../web/src/main.ts)). The player has to read the middle of the screen, then work out which control it was about.
- **Some refusals never arrive.** `EV_COMMAND_DROPPED` (empty belt slot, full HP, downed) is not forwarded by the bridge (`UNFORWARDED_EVENTS` in [eventPresentation.ts](../../web/src/trace/eventPresentation.ts)), so pressing `1` at full HP does nothing visible. The utility-slot potion at full HP is refused with `REFUSE_BUSY` ([gadgets.cpp](../../combat_core/src/gadgets.cpp)), the same code as "someone is tearing this seam".

The decided design 2 rule: **the centre of the raid screen stays clear.** Every in-progress action goes in one action bar directly above the kit bar, and every refusal is pinned beside the control that was used.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Arc Raiders** | Use / revive / search progress is a short bar near the bottom of the screen, with the item name. | One bar, bottom centre, with a name. |
| **Diablo IV** | Error barks ("Not enough Fury") near the skill bar, not centre screen. | Reasons beside the bar. |
| **Riftcut design 2** (decided) | `#actions` above the kit, one `.rc-action` per running action (icon, label · what, time, track, hint row), newest on top, two at most; states `is-in`, `is-interrupted` (coral, shake, cause), `is-done` (✓). Refusal: coral outline + shake on the control and a `.rc-toast--refusal` pinned above it, lifted over the action bar when one is showing. Screens: [hud-drink-1920](../ui-open-design/proposed/riftcut-d2-hud-drink-1920.jpg), [hud-search-1920](../ui-open-design/proposed/riftcut-d2-hud-search-1920.jpg), [hud-downed-1920](../ui-open-design/proposed/riftcut-d2-hud-downed-1920.jpg), [hud-downed-touch](../ui-open-design/proposed/riftcut-d2-hud-downed-touch.jpg), [hud-extract-charge-1920](../ui-open-design/proposed/riftcut-d2-hud-extract-charge-1920.jpg), [hud-extract-1920](../ui-open-design/proposed/riftcut-d2-hud-extract-1920.jpg), [hud-refusal-1280](../ui-open-design/proposed/riftcut-d2-hud-refusal-1280.jpg), [hud-drink-refusal-1280](../ui-open-design/proposed/riftcut-d2-hud-drink-refusal-1280.jpg). | All of it. World markers stay world markers: SPEC-0001's revive ring under the pair (`web/src/feedback/reviveRing.ts`), the extraction circle and beacon, the small "Searching" tag over a chest. |

## 3. Player-facing behaviour

### 3.1 The action bar

- **Where:** `#raid-actions` (`.rc-actions`), centred directly above the kit bar, 22 px above its tallest plate, growing upward. On touch it sits above the belt, between the stick and the thumb arc. At 1920×1080 and 1280×720 it never enters the middle 40 % × 40 % of the screen; touch is an open question (§8).
- **Empty** when nothing is in progress. Each running action is one `.rc-action`: icon, **label · what**, time text, a track with the fill, and an optional hint row.
- **Sources.** The UI only reads sim state; it never times anything itself.

| Action | Shown while | Fill (0..1) | Label · what | Time text | Hint row |
|---|---|---|---|---|---|
| Drink | `drinkProgress(hero)` is non-null ([drinkFeedback.ts](../../web/src/feedback/drinkFeedback.ts), the 0.75 s commit) | `drinkProgress()` | Drinking · {item} | seconds left, one decimal | Walking at 50 % · a hit, attack or dodge cancels it |
| Search | the hero's open chest/body has `scanning` (`ChestContainerInfo` / `BodyContainerInfo`) | (revealed + `scanProgress`) / slots | Searching · {place} | `n/N` revealed | Moving or a hit cancels it |
| Reviving | `RaidStatusInfo.heroRevivingSlot ≥ 0` | `heroRevivingProgress` | Reviving · {name from roster} | seconds left (`down.revive_ticks`) | Hold F · moving or a hit cancels it |
| Being revived | `heroBeingRevivedProgress > 0` | `heroBeingRevivedProgress` | Being revived · by {reviver, from `EV_REVIVE`} | seconds left | none |
| Downed | `heroDowned` | `heroBleedRatio` (drains) | Downed · bleeding out | `heroBleedSeconds` | **Hold G · Call for help**, **Hold F · Give up** (hold fills; give-up hold `giveUpHoldTicks`) |
| Rift tear charging | the seam the prompt already picks is charging (`SeamInfo.chargeTicksLeft`, `chargeTicksTotal`) | 1 − left / total | Rift tear charging · loud | seconds left | none |
| Extracting / tearing | `SeamInfo.channelProgress` on the seam whose `channeler` is the hero | `channelProgress` | Extracting · stay inside the circle (two-stage) or Tearing the rift | seconds left (`seam.channel_ticks`) | Stepping out resets it |

- **Stacking:**
  - At most **2** bars (`MAX_STACK`). Newest on top.
  - **Downed + being revived** is the one designed pair: "Being revived" stacks above the downed bar, and the downed bar reads "Downed · bleed-out paused" with its fill dimmed (`.is-paused`), because the sim pauses the bleed while a revive channel runs ([downed.cpp](../../combat_core/src/downed.cpp)).
  - If a third action would show, the lowest priority one is hidden until a slot frees. Priority: downed / being revived > reviving > extracting > search > drink > tear charging.
- **States:**
  - **In:** slides up 160 ms (`is-in`).
  - **Interrupted:** turns coral, shakes once, the time becomes ✕ and the hint is replaced by the cause; it holds for `INTERRUPT_HOLD_MS`, then leaves. Causes come from the sim's end details:

| End event · detail | Text |
|---|---|
| `EV_REVIVE_END` `REVIVE_HIT` / `MOVED` / `REACH` / `COMMAND` / `DOWN` | Interrupted · Hit / Moved / Out of reach / Cancelled / {name} went down. On the downed side it names the reviver: "Interrupted · Hit · Sera took a hit". `RELEASED` clears silently. |
| `EV_SEARCH_CLOSE` `SEARCH_HIT` / `COMMAND` / `REACH` | Search stopped · Hit / Cancelled / Out of reach (`CLOSED`, `SWITCH`, `GONE`, `DOWN` clear silently) |
| `EV_SEAM_CHANNEL_END` `CHANNEL_HIT` / `MOVED` / `COMMAND` / `REACH` | Extraction reset · Hit / Moved / Cancelled / Stepped out (`KO` clears) |
| Drink: the hero leaves the drink move before its commit frame | Drink cancelled · potion kept |

  - **Done:** the time becomes ✓, the hint drops, and the bar leaves after `DONE_HOLD_MS` ("Searched" holds `SEARCH_DONE_HOLD_MS`). A T4/T5 reveal pulses the search bar (`is-sting`).
- **`.interact-prompt` keeps only the verb** ("F Search vault chest", "F Revive Sera", "F Extract"). No percentages, no seconds.
- **Downed (amends SPEC-0001 §3.1):** the self-HUD "bleed ring" of SPEC-0001 is this downed bar. Hold G calls for help and Hold F gives up, as SPEC-0001 says; while downed, G never opens the ping wheel. The kit and belt stay, dimmed (SPEC-0013). SPEC-0001's world-space revive ring under the pair is unchanged.

### 3.2 Pinned refusals

- A refused input does three things: the control gets `.is-refused` (coral outline, 2 × 4 px shake), the "nope" sound plays, and a `.rc-toast--refusal` with the reason is pinned **above that control**.
- **The control** is the one the player used: a kit plate, a belt tile, the interact prompt, or a satchel/coffer slot (SPEC-0018). Command refusals map to a plate or tile by the event's move/command through the current bindings. Raid-action refusals (`EV_ITEM_REFUSED`) map to the control the client sent that `RaidOp` from. With no known control, the toast sits above the kit bar's centre, never at screen centre.
- When the action bar is showing, the toast lifts above it.
- It shows for `REFUSAL_MS`, then fades over 200 ms. A repeated press replaces the toast (no stacking); one toast per control.
- **No `showBanner()` for refusals.** The centre banner stays only for raid moments (raid start, portal open, Fallen).

## 4. Rules & tunables (sim)

The sim decides every refusal and every progress value; the client maps codes to text. Reason strings live in one table, `web/src/ui/hud/refusalReasons.ts`.

**Reason codes.** "Exists" means the sim emits it and the client receives it today; "not forwarded" means the sim emits it but the bridge drops it.

| Situation | Sim event · code | Status | Text |
|---|---|---|---|
| Skill on cooldown | `EV_COOLDOWN_BLOCKED` (move, value: frames left) | Exists | {Skill} ready in N.N s |
| Not enough mana | `EV_MANA_BLOCKED` | Exists | Not enough mana |
| Not enough stamina | `EV_DODGE_FAILED` | Exists | Not enough stamina |
| Belt slot empty | `EV_COMMAND_DROPPED` · `DROP_EMPTY` | Not forwarded | Empty slot · fill it from your satchel (I) |
| Empty utility slot (`RAID_USE_UTILITY`) | `EV_ITEM_REFUSED` · `REFUSE_EMPTY` (value2 −1) | **Sim adds** (today the use returns with no event) | Empty slot · fill it from your satchel (I) |
| Utility on cooldown, on a belt tile | `EV_ITEM_REFUSED` · `REFUSE_BUSY` | Exists | {Item} ready in N.N s (snapshot `utility` cooldown) / Not ready yet |
| Belt potion at full HP | `EV_COMMAND_DROPPED` · `DROP_FULL_HEALTH` | Not forwarded | Already at full health |
| Any command while downed | `EV_COMMAND_DROPPED` · `DROP_DOWNED` | Not forwarded | Can't act while downed |
| Utility-slot potion at full HP | `EV_ITEM_REFUSED` · **`REFUSE_FULL_HEALTH`** | **Sim adds** (today `REFUSE_BUSY`) | Already at full health |
| Belt press while a drink runs | `EV_COMMAND_DROPPED` · **`DROP_BUSY`** | **Sim adds** (today the press waits in the buffer and ends as the generic `DROP_EXPIRED`) | Already drinking |
| Satchel full | `EV_ITEM_REFUSED` · `REFUSE_FULL` | Exists | Satchel full |
| Weapon/armour into the Safe Pocket | `EV_ITEM_REFUSED` · `REFUSE_SAFE_SLOT` | Exists | Weapons and armour can't go in the Safe Pocket |
| Wrong worn slot / non-consumable on the belt | `EV_ITEM_REFUSED` · `REFUSE_WRONG_SLOT` | Exists | That doesn't go there / Only consumables go on the belt |
| Wrong class | `EV_ITEM_REFUSED` · `REFUSE_WRONG_CLASS` | Exists | {Class} can't use this |
| Raid action while downed | `EV_ITEM_REFUSED` · `REFUSE_DOWNED` | Exists | Can't do that while downed |
| Out of reach | `EV_ITEM_REFUSED` · `REFUSE_REACH` | Exists | Out of reach |
| Take before reveal | `EV_ITEM_REFUSED` · `REFUSE_UNREVEALED` | Exists | Still searching |
| Tear too early / busy / shut | `REFUSE_EARLY` / `REFUSE_BUSY` / `REFUSE_SHUT` | Exists | The rift can't be torn yet / Someone is already tearing it / This tear has healed shut |
| Locked, key, sigil, stack, lever | `REFUSE_LOCKED` / `KEY` / `ONE_SIGIL` / `STACK` / `OPEN` | Exists | Locked / You need a Bell sigil / You can carry one Bell sigil / Doesn't stack there / Already open |
| Out of the raid | `REFUSE_DEAD` / `REFUSE_OVER` / `REFUSE_NOT_DOWN` | Exists | silent (no toast) |

Sim and bridge changes:

1. Add `REFUSE_FULL_HEALTH` to `ItemRefusal` (`combat_core/include/combat/events.h`) and use it in `gadgets.cpp` for the full-HP utility potion. Add it to `item_refusal_name` (`raid.cpp`).
2. Add `DROP_BUSY` to `DropDetail`: a belt-heal press while the actor's drink move runs is dropped at once with this detail, for every actor (players and bots), from the frame the press arrives to the end of the drink, recovery frames included. The potion is not used. Before this change such a press was buffered and could start a second drink when the first ended; this is a feel change. The protocol version goes to 36.
3. Forward `EV_COMMAND_DROPPED` in `wasm/combat_wasm.cpp` `map_event_type`, add it to `EV` in `web/src/sim/types.ts`, and move it from `UNFORWARDED_EVENTS` to `EVENT_PRESENTATION` with channel `hud`. The client presents it for the hero only and only for `DROP_EMPTY`, `DROP_FULL_HEALTH`, `DROP_DOWNED`, `DROP_BUSY`.
4. New enum values are appended, so existing replays and checksums keep their values.
5. `raid_use_utility` (`gadgets.cpp`) emits `EV_ITEM_REFUSED` · `REFUSE_EMPTY` (op `RAID_USE_UTILITY`) for an empty utility slot. It is an event only: no state change, so the checksum is the same. The client sends a press on an empty belt slot, and the refusal pins on that tile.

**Client tunables** (presentation only):

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Max bars | `web/src/ui/hud/actionBar.ts` · `MAX_STACK` | 2 | 1–3 | |
| Interrupted hold | `actionBar.ts` · `INTERRUPT_HOLD_MS` | 1200 ms | 600–2500 | |
| Done hold | `actionBar.ts` · `DONE_HOLD_MS` / `SEARCH_DONE_HOLD_MS` | 600 / 1400 ms | 300–2000 | |
| Bar width | `riftcut/hud.css` · `--hud-act-w` | 390 px @1920 · 360 @1280 · 296 touch | | Raid density |
| Label / time / icon | `riftcut/hud.css` | 17 / 18 / 29 px @1920 · 15 / 16 / 25 @1280 · 14 / 15 / 22 touch | ≥ 12 px | |
| Bar fill alpha | `--rc-raid-*` (SPEC-0018) | .78 (.8 downed), .94 on hover | | |
| Refusal toast time | `web/src/ui/hud/refusalToast.ts` · `REFUSAL_MS` | 1800 ms + 200 ms fade | 800–3000 | |
| Downed hold buttons | hint row | ≥ 44 px on touch | | |

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start | Bar slides up 160 ms / others see the actor's own animation (drink, kneel, crawl) | The action's own start cue (cork pop, kneel cloth, lid) per SPEC-0001/0002 | World marker only (revive ring, extraction circle, chest tag) | Bar with label, time, hint; prompt keeps only the verb | None |
| Loop / channel | Fill advances each frame (`transform` only) / not needed | The action's loop (revive hum 18 m, heartbeat when downed) | None new | Time text counts down | Downed: SPEC-0001's desaturation |
| Paused (downed while revived) | Downed fill dims, pulse off / not needed | Heartbeat slows | None | "bleed-out paused" | None |
| Success | ✓, bar leaves after `DONE_HOLD_MS` / others see the outcome anim | The action's success cue (chime, gasp, reveal) | None new | "Searched", regen tag (SPEC-0002) | Touch: light haptic |
| Interrupted | Coral, one shake / not needed | Cut sting, self | SPEC-0001's ring shatter (world) | "Interrupted · {cause}" | Touch: error haptic |
| Refusal | Control shakes 2 × 4 px, 160 ms / not needed | "Nope", self | Coral outline | Toast pinned above the control, lifted over the bar | Touch: error haptic |

## 6. Acceptance criteria

1. **AC-1:** Given a hero snapshot mid-drink (`drinkProgress` 0.4), when the action model runs, then it returns one `drink` bar with fill 0.4 and label "Drinking · Healing Potion". Given the same for each row of the §3.1 sources table, it returns that bar with the listed fill and time text. → `web/tests/actionBar.spec.ts` (new, Vitest)
2. **AC-2:** Given `heroDowned` and `heroBeingRevivedProgress` 0.3, when the model runs, then it returns two bars, "Being revived" above "Downed", and the downed bar is paused with "bleed-out paused". Given three candidate actions, it returns the two highest priority ones. → `web/tests/actionBar.spec.ts`
3. **AC-3:** Given full HP, when belt key `1` is pressed in a live client, then a toast "Already at full health" is pinned above belt slot 0 and `showBanner` is not called. → `web/tests/playtest_fixes.spec.ts`
4. **AC-4:** Given every `ItemRefusal` and the four presented `DropDetail` values, when the reason table is checked, then each maps to a text or an explicit `silent`, and the table test fails on a new enum value with no entry. → `web/tests/refusalReasons.spec.ts` (new)
5. **AC-5:** Given a full-HP hero with a potion in a utility slot, when it is used, then `EV_ITEM_REFUSED` carries `REFUSE_FULL_HEALTH`. Given a hero drinking, when a belt-heal command arrives, then `EV_COMMAND_DROPPED` with `DROP_BUSY` is emitted on that tick and the belt count is unchanged. → `combat_core/tests/refusal_test.cpp` (new)
6. **AC-6:** Given the bridge, when the forwarded event set is checked, then `COMMAND_DROPPED` is forwarded and declared in `EVENT_PRESENTATION`. → `web/tests/feel/coverage.spec.ts`
7. **AC-7:** Given `EV_REVIVE_END` with `REVIVE_HIT` while the hero is being revived, when it is handled, then within 1 frame the revive bar is `is-interrupted` and reads "Interrupted · Hit", and it is gone after `INTERRUPT_HOLD_MS`. → `web/tests/actionBar.spec.ts`
8. **AC-8:** Given 1920×1080, 1280×720 and 844×390 `?touch=1` with a downed + being-revived stack, when the HUD renders, then the action bar's bottom edge is above the kit bar's (belt's, on touch) top edge with a gap ≤ 24 px and its centre x is within 4 px of the kit bar's; at 1920×1080 and 1280×720 its rect does not intersect the middle 40 % × 40 % of the viewport. → `web/tests/visual.spec.ts` (Gate 6)
9. **AC-9:** Given a revive or seam channel running, when the prompt renders, then `.interact-prompt` contains no progress digits (no `%`, no seconds). → `web/tests/actionBar.spec.ts`
10. **AC-10:** Given a traced drink, when the trace is read, then the `action_bar` hud entry appears on the drink's start tick and reaches fill 1 on its commit tick (± 1 frame), and a cancelled drink logs "Drink cancelled · potion kept" on the cancel tick. → `web/tests/feel/client_trace.feel.ts`
11. **AC-11:** Given a recorded replay, when it is replayed after the new enum values, then the replay hash is identical. → `wasm/verify_determinism.mjs`

## 7. Test plan

- Impact areas: `combat_core` (two enum values, one emit site, a new drop path) plus the WASM rebuild and determinism gate; the bridge; UI/HUD (Vitest + 3-viewport Playwright); the feel trace.
- New: `web/tests/actionBar.spec.ts`, `web/tests/refusalReasons.spec.ts`, `combat_core/tests/refusal_test.cpp`. Gate 6 gains the action-bar rect checks. `#downed-panel` is removed; any gate that reads it changes in the same PR.
- Manual:
  1. Drink at half HP, take a hit mid-drink: "Drink cancelled · potion kept", count unchanged. Drink again: ✓ and the regen tag.
  2. Search a chest: the bar counts `n/N`, then "Searched". The middle of the screen stays empty.
  3. Get downed, hold G, have an ally revive you, and have the ally get hit once: two bars, then "Interrupted · Hit", then a retry.
  4. Press `1` at full HP, Q on cooldown, and drag a sword to the Safe Pocket: three different reasons, each above its control.

## 8. Out of scope / open questions

- [ ] The heavy-attack charge gauge (`RaidStatusInfo.charging`, `chargeLevel`, `chargeProgress`, today `hud.ts`'s "CHARGING HEAVY") is a combat input, not an action. Does it move into the action bar or stay a small gauge by the kit? **Haran decides.** (Note: the port plan lists `chargeProgress` as the portal charge; it is the heavy charge. The portal charge is `SeamInfo.chargeTicksLeft`.)
  - Default taken in Phase 4 (SPEC-0013 §9): the heavy charge is a small fill on the Heavy plate. It does not enter the action bar.
  - Default taken in Phase 5 (UI): confirmed. The heavy charge stays on the Heavy plate. The action bar shows only the portal charge (`charge` card, lowest priority).
- [ ] "Extracting · squad 3/3 in the circle" (prototype) needs a count of squadmates inside `extractRadiusM`. The client can derive it from roster positions; is that acceptable as display, or should the sim send it? **Haran decides.**
  - Default taken: the client derives the count from roster positions against `extractRadiusM` (`squadInCircle` in `actionModel.ts`). It is display only. The sim does not send it.
- [ ] Hold G "call for help" is specified in SPEC-0001 but not built yet; the downed bar shows the button only once it exists. **SPEC-0001 owner.**
  - Default taken: Hold G does not exist in the code, so the UI slice builds only Hold F · Give up. The downed card gets a second button when Hold G lands.
- [ ] `giveUpHoldTicks` is hard-coded to 90 in the bridge rather than read from `down.give_up_hold_ticks`. Fix in this spec's bridge PR or separately? **Pablo decides.** Default taken: fixed in the sim/bridge PR.
  - Done in the sim/bridge slice. The UI reads the same tunable through the hold callback.
- [ ] On touch (844×390) the downed + being-revived stack with its 44 px hold buttons reaches about y = 180 of 390 (prototype measurement), inside the middle 40 % × 40 % box (y 117–273). Accept it on touch, shorten the hint row there, or put the hold buttons beside the stick? **Pablo decides.**
  - Default taken: the hint row is shortened. At 820 px height or less and on touch, the downed card puts the Give up button in the track row. The stack still reaches the centre box on touch only (bar top y = 205 of 390 at 844×390). On desktop the stack stays outside the middle 40 % × 40 % box.
- The ping wheel still opens around the player while G is held (a momentary menu, not a progress circle). Moving it is out of scope.

## 9. Changelog

- 2026-12-11: Draft, from the decided Riftcut design 2 and port plan phase 5. Amends SPEC-0001 §3.1 (the self-HUD bleed ring becomes the downed bar in the action bar; Hold G / Hold F unchanged).
- 2026-12-11: sim/bridge slice. Default taken for §8 giveUpHoldTicks: fixed in this bridge change (reads `down.give_up_hold_ticks`).
- 2026-12-11: UI slice (AC-1..4, 6..10; SPEC-0013 AC-3). Action bar, pinned refusal toasts and `COMMAND_DROPPED` presentation. Notes:
  - Layout: a `.hud-kitwrap` wrapper centres the action bar on the kit bar, not on the kit + belt cluster.
  - The interact prompt shows the verb only (`HOLD F · REVIVE NAME`, `[F] EXTRACT`). Seconds and digits moved into the bar, so the open-state rift countdown seconds are gone from the prompt.
  - The client-gated "rift unlocks in N s" banner is now a toast pinned to the prompt (`ITEM_REFUSAL.EARLY` text).
  - The downed card is compact (button in the track row) at 820 px height or less and on touch. On touch the first-raid brief hides while the downed or revived card shows.
  - Silent event count in `tests/feel/coverage.spec.ts` is 14, not 15, because this slice also presents `SEARCH_CLOSE` (AC-6).
  - Debug hook `window.__riftide.setDebugRaidStatus(patch|null)` is HUD-only. Gate 6 and screenshots use it.
  - Gate 6 selectors: `#raid-actions`, `.rc-action[data-action]`, `#give-up-btn`. `#downed-panel` is removed.
  - Open for Phase 6: the loot drawer still draws its own `.scan-progress-*` search bar (`itemSlot.spec.ts` tests it). The action bar already carries the search card.
- 2026-12-11: Review fixes. Notes:
  - Sim: an empty utility slot emits `EV_ITEM_REFUSED` · `REFUSE_EMPTY` (§4 item 5). Event only; the WASM is rebuilt and `verify_determinism` matches.
  - A refused raid action is matched by its op (`EV_ITEM_REFUSED.value`) to a per-op memo of sends that expires after 2 s. A belt use pins on the last pressed tile (`lastBeltUseIndex`).
  - Only presses are presented: a drop of a held or released input (`LIGHT_HOLD`, `*_RELEASE`) shows nothing. The same text on the same control refreshes the toast with no new cue or shake.
  - The tear charge bar shows only for the seam the interact prompt picks, while the hero is within 2.65 m. Only the hero's own channel hides the prompt.
  - A finished tear or extract shows ✓. A T4/T5 reveal stings the search bar. The action stack takes pointer events only on its buttons.
  - AC-9 reads "no progress digits (no `%`, no seconds)". `setDebugRaidStatus` works only with `?trace=1`.
