# SPEC-0013: Kit bar and 4-slot Tactical Belt

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Hiran (combat kit owner) |
| Created | 2026-12-11 |
| GDD sections | §3.2 Fixed MOBA kits, §4.1 Tactical Belt |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 4 · prototype [`riftcut-d2/hud/`](../ui-open-design/prototype/riftcut-d2/hud/index.html) ([DESIGN_NOTES](../ui-open-design/prototype/riftcut-d2/hud/DESIGN_NOTES.md)) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md), [SPEC-0012](0012-item-slot-component.md) · presents [SPEC-0002](0002-heal-over-time-consumables.md) (drink) · action bar and refusals in [SPEC-0017](0017-action-bar-and-pinned-refusals.md) · raid density in [SPEC-0018](0018-raid-loot-side-panels-and-raid-density.md) |

## 1. Problem

The bottom bar of the raid HUD ([03-raid-hud-early](../ui-open-design/current/03-raid-hud-early-1920.jpg)) disagrees with both the GDD and the sim:

- **5 belt slots vs 4.** `CONSUMABLE_BELT_SIZE = 5` in [consumables.ts](../../web/src/sim/consumables.ts), but `combat_core` has `kBeltSlots = 4` ([defs.h](../../combat_core/include/combat/defs.h)), GDD §4.1 says 4, and the pack drawer shows "Belt 1–4". Slot 5 is a client-only shortcut with no sim slot behind it. Gate 12 in `web/tests/visual.spec.ts` still asserts keys `1–5`.
- **The kit reads as Q W E R.** GDD §3.2 defines the kit by role: Light (LMB), Heavy (RMB), Mobility (Shift), Q, E and the R ultimate. In MOBA mode, RMB moves and Heavy sits on `W`. The bar shows neither the roles nor the dodge, and doesn't change with the control scheme.
- **Refusals are generic or silent.** `EV.ITEM_REFUSED`, `COOLDOWN_BLOCKED`, `MANA_BLOCKED` and `DODGE_FAILED` each show a centre `showBanner()` ([main.ts](../../web/src/main.ts)). Pressing `1` at full HP shows nothing, because `EV_COMMAND_DROPPED` is not forwarded to the client.
- **Downed hides the kit.** Today the kit is replaced by a downed panel, so a downed player loses track of cooldowns and belt counts.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **League of Legends** | Ability bar with a conic cooldown sweep and seconds, plus keycaps that follow the player's bindings. | Conic sweep plus seconds, and keycaps read from the bindings. |
| **Arc Raiders** | Quick-use slots show a fill while the item is applied, and a small reason line when the item can't be used. | Slot fill during use, and a reason anchored to the slot. |
| **Riftcut design 2** (decided) | `.rc-ability` cut octagon plates in role order LMB · RMB · Shift · Q · E · R (R wider), a keycap under each, conic `__cd` sweep with big seconds, brass rim and a burst when ready. A separate 4-slot belt of `.rc-tile--dark` tiles with counts and a radial fill while drinking. The action bar (`.rc-action`) sits directly above the kit. While downed the kit and belt stay, dimmed to .35. Screens: [hud-play-1920](../ui-open-design/proposed/riftcut-d2-hud-play-1920.jpg), [hud-play-1280](../ui-open-design/proposed/riftcut-d2-hud-play-1280.jpg), [hud-play-touch](../ui-open-design/proposed/riftcut-d2-hud-play-touch.jpg), [hud-refusal-1280](../ui-open-design/proposed/riftcut-d2-hud-refusal-1280.jpg), [hud-drink-1920](../ui-open-design/proposed/riftcut-d2-hud-drink-1920.jpg), [hud-downed-1920](../ui-open-design/proposed/riftcut-d2-hud-downed-1920.jpg). | All of it. The prototype's keycaps are fixed WASD labels; we make them follow the active control scheme. |

## 3. Player-facing behaviour

- **Who / when:** always visible in raid, bottom centre. Hidden only under the deploy veil (SPEC-0014) and full-screen moments (Extracted, Fallen).
- **Kit bar:** six `.rc-ability` plates in role order: **Light · Heavy · Mobility · Q · E · R**.
  - Each keycap shows the *current* binding for the active control scheme (WASD: `LMB · RMB · Shift · Q · E · R`; MOBA: `A/LMB · W · Space · Q · E · R`; the default Shift bind dodges on Space in MOBA, see §9).
  - R (`--ult`) is about 1.2× the size of the others. Small gaps split Light/Heavy, Mobility and Q/E/R.
  - On cooldown: conic sweep plus seconds (one decimal under 5 s). When it comes back: brass rim and a short burst (`.is-ready`, `.is-burst`).
  - The skill name is in the tooltip / accessible label only.
- **Tactical Belt:** exactly **4** slots mapped 1:1 to sim `belt[0..3]`, hotkeys `1–4`, beside the kit. Each slot is an `ItemSlot` (SPEC-0012) in `.rc-tile--dark` form: art, count, keycap below. Key `5` is unbound in raid.
- **Drink (SPEC-0002):** while `drinkProgress()` is non-null, the slot shows a radial fill over the 0.75 s commit, and the action bar shows "Drinking · Healing Potion" (SPEC-0017). A cancel drains the fill and the slot flashes amber; the action bar names it "Drink cancelled · potion kept".
- **Refusal:** a refused press on a plate or belt tile gets `.is-refused` (coral outline, shake) and the "nope" sound. The reason toast is pinned above that control, and lifts above the action bar when one is showing. Reasons and timings are SPEC-0017's. No centre banner.
- **Downed:** the kit and belt **stay in place, dimmed to .35** and not interactive. The downed bar (and "being revived" above it) sit in the action bar over them, at full strength. A press shows "Can't act while downed" on that control. The `G Ping` hint and touch Ping button dim, because G is "call for help" while downed (SPEC-0001).
- **Touch (844×390):** the kit becomes a thumb arc on the right, with Light (76 px) as the primary and the others (48 px) around it. The belt is 4 chips (46 px) at the bottom centre, left of the arc, as in the prototype. The action bar sits above the belt, between the stick and the arc.
- **Raid density (SPEC-0018):** dark tiles and plates at alpha .58, solid (.94) on hover/focus; outlines stay solid.
- **Others see:** nothing; this is local HUD. Others see the drink animation (SPEC-0002).

## 4. Rules & tunables (sim)

No new sim rules. The belt size is already `kBeltSlots = 4`; the client is brought into line with it. The refusal events this bar presents, and the ones the sim must add, are listed in SPEC-0017 §4.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Belt size (client) | `web/src/sim/consumables.ts` · `CONSUMABLE_BELT_SIZE` | **4** (was 5) | must equal `kBeltSlots` | AC-1 |
| Ability / ult plate | `riftcut/hud.css` · `--hud-ab` / `--hud-ult` | 58 / 70 px @1920 · 48 / 58 @1280 · 48 / 48 touch | touch ≥ 44 px | Design 2 raid density |
| Belt tile | `riftcut/hud.css` · `--hud-belt` | 48 @1920 · 42 @1280 · 46 touch | touch ≥ 44 px | |
| Dim while downed | `riftcut/hud.css` · `.is-downed` kit/belt opacity | .35 | .25–.5 | Action bar stays at 1 |
| Cooldown readback precision | `web/src/ui/hud/kitBar.ts` · `CD_DECIMALS_UNDER` | 1 decimal under 5 s | 0–10 s | |

Events and state consumed:

- Cooldowns, stamina and mana from the existing actor telemetry.
- `drinkProgress()` ([drinkFeedback.ts](../../web/src/feedback/drinkFeedback.ts)) for the slot fill; it reads the hero's `moveName` / `moveFrame`, so no new event is needed.
- Refusals through SPEC-0017's reason mapper.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Ability ready | Brass rim + burst 160 ms / not needed | Soft "ready" tick for R only, self | None | Sweep ends, keycap lights | None |
| Ability on cooldown press | `.is-refused` shake / not needed | "Nope", self | Coral flash | Toast "{Skill} ready in N.N s" above the plate (SPEC-0017) | Touch: error haptic |
| Drink start | Radial fill on the tile / drink anim (SPEC-0002) | Cork pop (SPEC-0002) | None | Fill over 0.75 s + "Drinking" action bar | None |
| Drink cancelled | Fill drains / not needed | Short glass clink, self | Amber flash | Action bar "Drink cancelled · potion kept" | None |
| Belt refusal (full HP etc.) | Tile shake / not needed | "Nope", self | Coral flash | Specific reason toast above the tile | Touch: error haptic |
| Downed | Kit + belt fade to .35 over 200 ms / not needed | SPEC-0001's down cues | None | Downed bar above the kit (SPEC-0017) | SPEC-0001 |

## 6. Acceptance criteria

1. **AC-1:** Given the client build, when `CONSUMABLE_BELT_SIZE` is compared with `kBeltSlots` as declared in `combat_core/include/combat/defs.h` (the bridge does not export it), then they are equal (4), and the belt renders exactly 4 keycaps `1–4`. Tile `i` shows the worn `utility_{i+1}` item, and key `i+1` and a click both send `USE_UTILITY` on that slot; a bag potion is not on the belt. → `web/tests/kitBar.spec.ts` (new) + `web/tests/visual.spec.ts` (Gate 12, updated from `1–5` in the same PR)
2. **AC-2:** Given the MOBA scheme, when the kit bar renders, then its keycaps read `A/LMB, W, Space, Q, E, R` (Space is the key that dodges there; a rebound dodge key shows as bound). Given the WASD scheme, they read `LMB, RMB, Shift, Q, E, R`. → `web/tests/kitBar.spec.ts`
3. **AC-3:** Given full HP, when belt key `1` (healing potion) is pressed, then belt slot 0 gets `.is-refused` within 1 frame of the refusal event and no centre banner is shown. (The reason text is SPEC-0017 AC-3.) → `web/tests/kitBar.spec.ts` + `web/tests/playtest_fixes.spec.ts`
4. **AC-4:** Given the hero goes down, when the HUD renders, then the kit bar and belt are still in the DOM and visible with opacity ≤ .5, and the downed action bar's rect sits directly above the kit bar. → `web/tests/kitBar.spec.ts` + `web/tests/visual.spec.ts` (Gate 6b)
5. **AC-5:** Given 1920×1080, 1280×720 and 844×390 `?touch=1`, when the raid HUD renders, then the kit bar, belt, action bar, minimap and player frame do not overlap, sizes match §4 within 1 px, and touch targets are ≥ 44 px. → `web/tests/visual.spec.ts` (Gate 6, helper `web/tests/hudGeometry.ts`)

## 7. Test plan

- Impact areas: UI/HUD/CSS and `web/src/sim/consumables.ts` (client), so Vitest plus the 3-viewport Playwright gate. No `combat_core` change.
- New: `web/tests/kitBar.spec.ts`. Extend Gate 6 overlap rects to include the belt and the action bar; update Gate 12's belt keys to `1–4`. `#consumable-belt` stays as the belt's id.
- Manual:
  1. Dive at full HP and press `1`: the reason sits above slot 1, with the "nope".
  2. Use Q and watch the sweep and seconds.
  3. Switch the control scheme in Settings and check that the keycaps change.
  4. Get downed: the kit stays, dimmed, with the downed bar above it.
  5. On touch, check the thumb arc reach.

## 8. Out of scope / open questions

- [ ] What was key `5` used for? If players rely on it, which item moves where when the belt shrinks to 4? **Pablo decides.**
  - Default taken: key `5` is unbound in raid. The 5th slot held the 5th distinct consumable (tonic first, then by count). Pressing it queued `CMD.TONIC` for any consumable. After the belt shrinks to 4, nothing is deleted: the 5th item stays in the satchel and the stash. The player drinks it from the pack.
- [ ] Should the kit bar show the innate passive (GDD §3.2) as a small seventh chip? The prototype shows it as a buff by the HP bar instead. **Hiran decides.**
  - Default taken: the innate passive is not a 7th chip. It stays a buff by the HP bar.
- Heavy-attack charge gauge (asked in SPEC-0017 §8): default taken, a small fill on the Heavy plate. The text "CHARGING HEAVY" is removed from the screen centre.
- HP ghost segment and regen tag: owned by SPEC-0002. World-space revive ring: SPEC-0001 (`web/src/feedback/reviveRing.ts`). Action bar, reason table and toast: SPEC-0017.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
- 2026-12-11: Aligned with the decided Riftcut design 2. The kit and belt no longer hide while downed: they stay, dimmed to .35, under the downed bar in the action bar. Drink progress also shows in the action bar (the tile fill stays). Refusal look and reasons move to SPEC-0017 (pinned toast that lifts above the action bar). Raid density sizes added (58/70 abilities, 48 belt at 1920). The refusal events are named correctly (`EV_COMMAND_DROPPED` with `DROP_FULL_HEALTH`, not a separate event). References to the non-existent SPEC-0003 and SPEC-0004 are removed.
- 2026-12-11: Phase 4 implementation. Open questions answered with defaults, for Pablo to check: (1) key `5` is unbound in raid; nothing is deleted; (2) the innate passive is not a 7th chip; (3) the heavy charge is a small fill on the Heavy plate (also recorded in SPEC-0017 §8). Two differences from the text above, both follow the real input code and the prototype: in MOBA the Mobility keycap reads `Space`, because `UnifiedInput` dodges on Space there (Shift is the attack-move modifier); on touch the belt sits at the bottom centre, not above the arc. The Mobility plate has no cooldown sweep, because the bridge sends no dodge cooldown.
- 2026-12-11: Review fixes on Phase 4. (1) The belt is 1:1 with the sim's worn `utility_1..4` (`buildConsumableBelt` reads `wornItems`, no grouping, no reordering); key `1–4` and a click share one path, `useBeltSlot` (`sim/consumables.ts`), which sends `USE_UTILITY` on `WORN_SLOT.UTILITY_1 + i` and records `lastBeltUseIndex()` so a refusal can be pinned to that tile; `H` stays the quick tonic. (2) The starter potion is in `utility_1` (it was in the bag), so a new player has a filled belt. (3) Per-frame writes: `--cd` on the `.rc-ability__cd` element; no `filter` on plates, the touch Light plate or the left stick (the ink shadow and ready glow sit on the static `.hud-cell`); the regen ghost pulses `opacity`; the drink fill writes only on the drinking cell and only on change. (4) Raid density: `.rc-ability` plates at alpha .58, .94 on hover or focus. (5) The `.hud-br` hint is sized to clear the belt at 1280×720. (6) Gate 6 checks overlap, §4 sizes and 44 px touch targets at 1920, 1280 and touch; Gate 6b checks the downed dim (AC-4).
- 2026-12-11: Frame follows design 2: weapon pill, tonic count and stamina/mana numbers removed; Pablo to check.
