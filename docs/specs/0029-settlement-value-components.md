# SPEC-0029 — Settlement value components (follow-up to #76)

| Field | Value |
|---|---|
| Status | Draft (local only, not pushed) |
| Owner | Unassigned |
| Reviewers | Pablo Prieto Posada |
| Created | 2026-12-12 |
| GDD sections | §5.2 (Found-in-Raid tag), §4 (Safe Pocket), §5.1 (death rules) |
| Tracking | Issue #76 (patch on branch `fix/76-settlement-labels`, commit `815a3f0`) |

## 1. Problem

The raid HUD shows `Haul` as one number. On an empty-bag exit, the HUD showed 500 g during play. The settlement showed 0 g. The HUD figure includes worn gear. The dungeon kill reward does not apply to the 8 raid maps. The settlement plate counts bag loot only. The two numbers use different meanings under one word.

The #76 patch fixes the labels only. It names the settlement plate `Bag value`. It does not show the components. Pablo chose to keep the raid HUD unchanged. This spec defines the components and the total for the report. It does not change any rule.

## 2. References

- **Current code, not another game.** The sources below are the code paths this spec relies on. No external reference is used.
- We skip a new economy model. This spec only names values. It does not add a payout.

## 3. Player-facing behaviour

- **Who and when:** every player at the settlement screen, after an extraction or a death.
- **What the player sees:** each kept or lost item shows its own value. The settlement shows one total per component. Each total has its own label. No label uses the word `Haul` for a mixed figure.
- **Display, not reward:** a displayed value is the catalog value of items. It is not gold paid to the player. A reward is a gold change, such as shatter scrap (`shatterGold`) or a sale. The screen must not show a displayed value with a reward word, such as `paid` or `earned`.
- **What ends it:** the settlement screen closes. No value is changed by closing it.
- **Other players:** no change. Other players do not see this screen.

## 4. Rules & tunables (sim)

No new sim tunable. No change to combat or to the economy.

### 4.1 Authoritative sources

| Component | Authoritative source | Where it is read | Counted once? |
|---|---|---|---|
| Bag items | `save.bag` at settlement, passed as `bagAfter` (`web/src/main.ts` ~L876) | `applyLocalSettlement`, `bagItems` in `web/src/meta/localSettlement.ts` | Yes. Every bag slot, including Safe Pocket slots. |
| Worn equipment | `wornAfter` (`web/src/main.ts` ~L853), fallback `save.worn` | `WORN_SLOT_ORDER` loop in `localSettlement.ts` | Yes. Worn items are never in the bag. |
| Protected items (Safe Pocket) | Bag slots `0 .. safePocketSlots-1` where `isAllowedInSafePocket` is true (`web/src/meta/rules.ts`) | `safePocketItems` in `localSettlement.ts` (fall only) | Only as a subset of the bag. Never added to the bag total again. |
| Unbanked kill value | Sim actor field `haul` (`combat_core/src/haul.cpp`, `award_haul`; `combat_core/include/combat/state.h` L185) | Read in `wasm/combat_wasm.cpp` (~L1262) for the HUD only | No. It is not passed to settlement today. See §4.2. |

### 4.2 Gaps found in the code

1. **Kill value is not settled.** `RaidSettlementInput.haulValue` (`web/src/meta/types.ts` L437) is sent by `web/src/main.ts` (~L914). `applyLocalSettlement` never reads it. No server code under `net/`, `supabase/` or `deploy/` reads `haul` or `haulValue`.
2. **The 8 raid maps award no dungeon haul.** Only a root `exit` sets `arena.has_exit` in `combat_core/src/data.cpp`. All 8 raid files in `web/public/maps/*.arena.json` omit that key. In `combat_core/src/haul.cpp`, `award_haul` returns before allocation when that flag is false.
3. **Total HUD figure.** The HUD total is `actor.haul + worn + bag` (`wasm/combat_wasm.cpp` L1262–1320). It is not the settlement total.

### 4.3 Formulas (proposed, display only)

Let `value(item) = catalog.value × count`.

- `bagValue = Σ value(bag items)`. On extraction, this is kept. On a fall, only the protected subset is kept.
- `wornValue = Σ value(worn items)`. On extraction, this is kept. On a fall, it is lost.
- `protectedValue = Σ value(bag items in Safe Pocket slots that pass isAllowedInSafePocket)`. Fall only. Included in `bagValue` on a fall. Shown once.
- Omit the kill value from raid reports. Kills can still give XP.
- `displayTotal = wornValue + bagValue` on extraction. This is an item valuation. It gives no additional gold.

Rules for no double count:

- Safe Pocket items are a subset of the bag. The total uses the bag once.
- Worn items are not in the bag. The total uses worn once.
- The kill value is not an item. It is never added to the bag or worn lists.
- Shatter scrap is a reward. It is never added to a displayed total.

### 4.4 Events

No new events. The settlement receives the report built from the existing inputs.

## 5. Feel matrix

No animation, sound or effect changes. The screen only changes text.

| Phase | Animation | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start | No change | No change | No change | Plates show components (§3) | No change |
| Loop / channel | Not applicable | Not applicable | Not applicable | Not applicable | Not applicable |
| Success | No change | No change | No change | Extracted total shows Bag and Worn | No change |
| Interrupted | No change | No change | No change | Fallen total shows Kept (Safe Pocket) and Lost | No change |

## 6. Acceptance criteria

1. **AC-1** — Given an empty-bag extraction with one worn sword, when the settlement opens, then the bag plate reads `0 g` and the worn item reads `Returned · not Market-listable` → `web/tests/deployVeil.spec.ts` (added in #76).
2. **AC-2** — Given an extraction with fresh bag loot, when the settlement opens, then the loot caption reads `Extracted · Market-listable` → `web/tests/deployVeil.spec.ts` (added in #76).
3. **AC-3** — Given a fall with a Safe Pocket item, when the settlement opens, then the plate reads `Kept value` and the item caption reads `not extracted` → `web/tests/deployVeil.spec.ts` (added in #76).
4. **AC-4** — Given a settlement report with worn and bag items, when the total is built, then each item is counted once → proposed `web/tests/epic5_meta.spec.ts` (new case).
5. **AC-5** — Given a settlement report with a known worn value, when the screen opens, then the screen shows no kill line and the total equals `wornValue + bagValue` → proposed `web/tests/deployVeil.spec.ts`.
6. **AC-6** — Given a fall with shatter scrap, when the screen opens, then the scrap text uses a reward word and is not added to any displayed total → proposed `web/tests/deployVeil.spec.ts`.
7. **AC-7** — Given the raid HUD, when a raid runs, then the HUD `Haul` figure is unchanged → proposed `web/tests/hud.spec.ts` (snapshot of the existing formula; no change expected).

## 7. Test plan

- Impact areas from `make test-plan`: `web-visual-ui` (settlement screen). Combined pass is deferred to the lead thread.
- New tests: AC-4 to AC-7 (proposed, not written).
- Manual playtest, for the next session:
  1. Extract with an empty bag and one worn weapon. Check the bag plate and the item caption.
  2. Extract with fresh loot. Check the loot caption.
  3. Die with one Safe Pocket item. Check the plate and the caption.
  4. Die with shatter scrap. Check that the scrap line uses a reward word.

## 8. Out of scope / open questions

- [x] The 8 current raid maps do not use the dungeon kill reward. See §4.2.
- [x] Coordinator decision on 2026-12-12. Keep the HUD unchanged. Omit the kill value from the report.
- [ ] Protocol: adding an optional report field (`wornValueKept`) is a protocol change for the online path. Compatibility plan:
  1. Make the field optional. Hide the equipment total if the field is absent.
  2. Keep `goldValueKept` and its meaning unchanged.
  3. The online server does not need a change until it supplies the field.
  4. Check `web/src/meta/onlineBackend.ts` before implementation. Not checked in this draft.
- [x] Raid HUD label: unchanged in this spec, per Pablo.

## 9. Changelog

- 2026-12-12 — Draft. Local only. Components and sources listed from the code. No rule change.
