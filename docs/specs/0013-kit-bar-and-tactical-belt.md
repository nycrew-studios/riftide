# SPEC-0013: Kit bar and 4-slot Tactical Belt

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran (combat kit owner) |
| Created | 2026-12-11 |
| GDD sections | §3.2 Fixed MOBA kits, §4.1 Tactical Belt |
| Tracking | [UI exploration](../ui-open-design-exploration.md) · Open Design `hud/` (KitBar, BeltSlot) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md), [SPEC-0012](0012-item-slot-component.md) · presents [SPEC-0002](0002-heal-over-time-consumables.md) (drink) and SPEC-0004 (refusals, to write) |

## 1. Problem

The bottom bar of the raid HUD ([03-raid-hud-early](../ui-open-design/current/03-raid-hud-early-1920.jpg)) disagrees with both the GDD and the sim:

- **5 belt slots vs 4.** `CONSUMABLE_BELT_SIZE = 5` in [consumables.ts](../../web/src/sim/consumables.ts), but `combat_core` has `kBeltSlots = 4` ([defs.h](../../combat_core/include/combat/defs.h)), GDD §4.1 says 4, and the pack drawer shows "Belt 1–4". Slot 5 is a client-only shortcut with no sim slot behind it.
- **The kit reads as Q W E R.** GDD §3.2 defines the kit by role: Light (LMB), Heavy (RMB), Mobility (Shift), Q, E and the R ultimate. In MOBA mode, RMB moves and Heavy sits on `W`. The bar shows neither the roles nor the dodge, and doesn't change with the control scheme.
- **Refusals are generic or silent.** `EV.ITEM_REFUSED` shows one banner, "CANNOT EQUIP OR STORE · CHECK CLASS, SLOT, OR SAFE POCKET RULES" ([main.ts](../../web/src/main.ts)). Pressing `1` at full HP shows nothing (feel review, playtest note).
- **Nowhere to show a drink.** SPEC-0002's feel matrix asks for a radial fill on the belt slot, but the slot has no fill layer.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **League of Legends** | Ability bar with a conic cooldown sweep and seconds, plus keycaps that follow the player's bindings. | Conic sweep plus mono seconds, and keycaps read from the bindings. |
| **Arc Raiders** | Quick-use slots show a fill while the item is applied, and a small reason line when the item can't be used. | Slot fill during use, and a reason anchored to the slot. |
| **Diablo IV** | Error barks ("Not enough Fury") shown near the bar, not centre screen. | The reason appears near the slot, never as a centre banner. |
| **Open Design `hud/`** | `KitBar`: LMB (with 3-hit chain pips) · RMB · Shift · Q · E · R, keycap under each icon, name only in a tooltip, cooldown sweep with big mono seconds. A separate 4-slot `TacticalBelt` with stack counts and a radial fill while drinking. `RefusalFeedback`: the slot flashes red and shakes, with a reason pinned above it ("Whirling Blade ready in 9.0 s", "Already at full health", "Empty slot — fill it from your Pack (Tab)"). | All of it. OD's keycaps are fixed WASD labels; we make them follow the active control scheme. |

## 3. Player-facing behaviour

- **Who / when:** always visible in raid. Hidden while downed (replaced by the downed prompts from SPEC-0001) and during the deploy veil (SPEC-0014).
- **Kit bar:** six slots in role order: **Light · Heavy · Mobility · Q · E · R**.
  - Each keycap shows the *current* binding for the active control scheme (WASD: `LMB · RMB · Shift · Q · E · R`; MOBA: `A/LMB · W · Shift · Q · E · R`).
  - R is about 1.3× wider.
  - Each slot has a conic cooldown sweep with mono seconds while it is on cooldown, and a short brighten when it comes back.
  - Out of stamina greys out Mobility, with the reason "No stamina".
- **Tactical Belt:** exactly **4** slots mapped 1:1 to sim `belt[0..3]`, hotkeys `1–4`. Each slot is an `ItemSlot` (SPEC-0012) in compact form: art, count, keycap.
  - Key `5` is unbound in raid.
- **Drink (SPEC-0002):** on `drink_start`, the slot shows a radial fill over the drink time. A cancel drains it, and the slot flashes amber with "Interrupted (potion kept)".
- **Refusal:** any refused input (full HP, cooldown, no stamina, dodge failed, empty slot, item refused) does three things:
  1. The slot shakes and flashes red.
  2. The "nope" sound plays.
  3. A one-line reason appears above that slot for 1.2 s, for example "Already at full health", "On cooldown · 3.2 s", "Weapons and armour can't go in the Safe Pocket".
  - Repeated presses refresh the reason; they don't stack it. No centre-screen banner.
- **Touch (844×390):** the kit becomes a thumb arc on the right, with Light as the large primary and Q/E/R around it. The belt becomes 4 chips above the arc. Every target is ≥ 44 px.
- **Others see:** nothing. This is local HUD. Others see the drink animation (SPEC-0002).

## 4. Rules & tunables (sim)

No new sim rules. The belt size is already `kBeltSlots = 4`. The client is brought into line with it.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Belt size (client) | `web/src/sim/consumables.ts` · `CONSUMABLE_BELT_SIZE` | **4** (was 5) | must equal `kBeltSlots` | AC-1 asserts equality |
| Refusal reason display | `web/src/ui/hud/kitBar.ts` · `REFUSAL_MS` | 1200 ms (72 ticks) | 800–2000 ms | |
| Cooldown readback precision | `kitBar.ts` · `CD_DECIMALS_UNDER` | 1 decimal under 5 s | 0–10 s | |

Events consumed:

- `EV_ITEM_REFUSED` and `EV_DROP_FULL_HEALTH`, whose detail is mapped to reason text by a table in `web/src/ui/hud/refusalReasons.ts`, shared with SPEC-0004.
- `drink_start` / `drink_heal`, the move markers forwarded per the feel review #5.
- Skill cooldown state from existing telemetry.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Ability ready | Slot brighten 160 ms / not needed | Soft "ready" tick for R only, self | None | Sweep ends, keycap lights | None |
| Ability on cooldown press | Slot shake / not needed | "Nope", self | Red flash | "On cooldown · N s" above the slot | Touch: error haptic |
| Drink start | Radial fill / drink anim (SPEC-0002) | Cork pop (SPEC-0002) | None | Fill over drink time | None |
| Drink interrupted | Fill drains / not needed | Short glass clink, self | Amber flash | "Interrupted (potion kept)" | None |
| Belt refusal (full HP etc.) | Slot shake / not needed | "Nope", self | Red flash | Specific reason above the slot | Touch: error haptic |

## 6. Acceptance criteria

1. **AC-1:** Given the client build, when `CONSUMABLE_BELT_SIZE` is compared with `kBeltSlots` from the WASM bridge, then they are equal (4). → `web/tests/kitBar.spec.ts` (new)
2. **AC-2:** Given the MOBA scheme, when the kit bar renders, then its keycaps read `A/LMB, W, Shift, Q, E, R`. Given the WASD scheme, they read `LMB, RMB, Shift, Q, E, R`. → `web/tests/kitBar.spec.ts`
3. **AC-3:** Given full HP, when belt key `1` (healing potion) is pressed, then slot 0 gets the `refused` class and the reason "Already at full health" within 1 frame, and no centre banner is shown. → `web/tests/kitBar.spec.ts` + `web/tests/playtest_fixes.spec.ts`
4. **AC-4:** Given `EV_ITEM_REFUSED` for a weapon moved to the Safe Pocket, when it is handled, then the reason "Weapons and armour can't go in the Safe Pocket" is shown next to the source slot. → `web/tests/kitBar.spec.ts`
5. **AC-5:** Given 1920×1080, 1280×720 and 844×390 `?touch=1`, when the raid HUD renders, then the kit bar, belt, minimap and player frame do not overlap, and touch targets are ≥ 44 px. → `web/tests/visual.spec.ts` (Gate 6)

## 7. Test plan

- Impact areas: UI/HUD/CSS and `web/src/sim/consumables.ts` (client), so Vitest plus the 3-viewport Playwright gate. No `combat_core` change.
- New: `web/tests/kitBar.spec.ts`. Extend Gate 6 overlap rects to include `.belt`.
- Manual:
  1. Dive at full HP and press `1`: you should see the reason above slot 1 and hear the "nope".
  2. Use Q and watch the sweep and seconds.
  3. Switch the control scheme in Settings and check that the keycaps change.
  4. On touch, check the thumb arc reach.

## 8. Out of scope / open questions

- [ ] What was key `5` used for? If players rely on it, which item moves where when the belt shrinks to 4? **Pablo decides.**
- [ ] Should the kit bar show the innate passive (GDD §3.2) as a small seventh chip? OD showed it as a buff icon by the HP bar instead. **Haran decides.**
- HP ghost segment and regen icon: owned by SPEC-0002. World-space channel ring: SPEC-0003. Reason text table: shared with SPEC-0004.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
