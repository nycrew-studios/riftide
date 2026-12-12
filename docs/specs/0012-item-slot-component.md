# SPEC-0012: ItemSlot, one item tile for every surface

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §4.1 Loadout, §4.2 Rarity, §4.3 Durability Lives, §5.2 `Extracted` tag |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 2 · prototype [`riftcut-d2/inventory/`](../ui-open-design/prototype/riftcut-d2/inventory/index.html) ([DESIGN_NOTES](../ui-open-design/prototype/riftcut-d2/inventory/DESIGN_NOTES.md)), kit `.rc-tile` in [KIT_NOTES](../ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md) · refusals via [SPEC-0017](0017-action-bar-and-pinned-refusals.md) · loot layout in [SPEC-0018](0018-raid-loot-side-panels-and-raid-density.md) |

## 1. Problem

The item tile is the most-seen UI element in an extraction game, and today it is the most broken one:

- **Text drawn over the art.** `createItemTile` in [inventoryGrid.ts](../../web/src/ui/inventoryGrid.ts) prints a text glyph from `itemGlyph()` ([itemTooltip.ts](../../web/src/ui/itemTooltip.ts): "WPN", "HEAD", "BODY", "LOOT", "×RNG", "×MGE") *and* the item image in the same box, so the two overlap ([02-hub-inventory](../ui-open-design/current/02-hub-inventory-1920.jpg), [06-raid-loot-chest](../ui-open-design/current/06-raid-loot-chest-1920.jpg)).
- **Truncated names** in place ("Healing po…", "Scale hau…", "SWORDMAST…").
- **Rarity** is only a "T1" corner tag (see SPEC-0011).
- **Durability lives** render as tiny pips plus a "3/3" fraction squeezed under the name.
- **Mislabelled slots.** Armour slots read `HANDS` / `FEET`. The GDD calls them **Gloves** and **Boots**.
- **Search progress inside the tile.** An unrevealed tile that is being scanned draws its own progress bar (`tile-scan-bar` in `createItemTile`). Design 2 moves all progress to the action bar.
- **Three diverging implementations.** The pack drawer, the hub vault and the HUD belt each build their own tile markup.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Escape from Tarkov** | Icon-only cells. Name and stats live in the hover tooltip. Small corner badges for the FIR tick and the count. | Icon-only cell, corner badges, full name only in the tooltip. |
| **Dark and Darker** | Rarity frame colour on every cell, with the name coloured by rarity in the tooltip. | Rarity band. |
| **Diablo IV** | Compare tooltip against the equipped item with green/red deltas. | Compare ledger (§3). |
| **Riftcut design 2** (decided) | Kit `.rc-tile`: a pale paper plate with the art, a tier band along the bottom and a shape pip (●▲◆⬢★), Extracted seal, `.rc-lives` diamonds, `×N` count, `new`/`up`/`lock` badges. `.rc-tile--dark` in the HUD belt. One tile used by the coffer rows, satchel, belt, Safe Pocket, loadout, vault and settlement lists. Screens: [inv-chest-1920](../ui-open-design/proposed/riftcut-d2-inv-chest-1920.jpg), [inv-chest-searching-1920](../ui-open-design/proposed/riftcut-d2-inv-chest-searching-1920.jpg), [inv-pack-1920](../ui-open-design/proposed/riftcut-d2-inv-pack-1920.jpg), [inv-vault-1920](../ui-open-design/proposed/riftcut-d2-inv-vault-1920.jpg), [inv-chest-touch](../ui-open-design/proposed/riftcut-d2-inv-chest-touch.jpg). | All of it. The compare pane is the docked `.rc-ledger`, not a floating tooltip. |

## 3. Player-facing behaviour

- **Anatomy of a filled slot (`.rc-tile`, `data-tier` 1–5):**
  - The art fills the paper plate. There is no text over the art.
  - **Bottom band** in the tier colour, plus the **shape pip** (SPEC-0011), so tier never depends on colour alone.
  - **Extracted seal** (teal) when the item is `Extracted`; in the hub a struck seal means "not extracted, can't be listed".
  - **Lives** as N diamonds, spent ones hollow; the row turns `--last` (coral) at 1 life. Weapons and armour only.
  - **Count** `×N` only when N > 1.
  - **Badges** (hub and loot only): `✦` new since the last dive, `▲` better than worn.
  - HUD belt tiles use `.rc-tile--dark` (obsidian plate, same parts).
- **Empty slot:** a faint glyph of what fits (helm, chest, glove, boot, weapon, potion, pocket), plus the slot name in the accessible label. No text placeholder in the cell.
  - Loadout slots are named **Weapon · Helmet · Chest-piece · Gloves · Boots**.
  - Belt slots are named **Belt 1–4**.
  - Safe Pocket slots carry a pocket glyph; slots not yet unlocked at the Ward Shrine show a lock and `aria-disabled`.
- **Name and details:** the full name, tier name, stats, perks, lives, `Extracted` state, weight and gold value appear in the **ledger pane** (`.rc-ledger`) on hover/focus (desktop) or long-press (≥ 350 ms, touch). Names never truncate in place.
- **Compare:** when the item fits an equipped slot, the ledger shows the worn piece beside it with green/red deltas per stat. In the raid the ledger sits beside the hovered item (placement in SPEC-0018); on touch it is a bottom sheet.
- **Unrevealed (during a search):** a dim `?` on an empty plate. The slot shows **no progress** of its own: search progress is the action bar's (SPEC-0017). When the sim reveals the item, the slot plays a reveal pulse in the tier colour (stronger for T4/T5).
- **Row variant:** in the coffer column and on touch, the same tile sits at the left of an `.rc-row` with the full (wrapping) name, "tier · kind", weight and value. The row title colour is the state: `--ok` fits / better, `--short` over the carry limit, `--maxed` nothing to gain.
- **Same component everywhere:** coffer, satchel, Safe Pocket, belt (satchel view and HUD), loadout, hub vault, settlement haul.

## 4. Rules & tunables (sim)

No sim rules. Slot legality (for example, no weapons or armour in the Safe Pocket) stays in `combat_core`. The tile only presents `EV_ITEM_REFUSED`; the reason text and the toast are SPEC-0017's.

Sizes follow design 2. Hub sizes are the kit's; raid sizes are the "Raid density" table in the [inventory DESIGN_NOTES](../ui-open-design/prototype/riftcut-d2/inventory/DESIGN_NOTES.md#raid-density-decided).

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Long-press to open the ledger | `web/src/ui/itemSlot.ts` · `LONG_PRESS_MS` | 350 ms | 250–600 ms | Touch only |
| Tile size, hub | `riftcut/surfaces.css` · `--rc-size` | 72 px (`--sm` 52, `--lg` 104) | ≥ 44 px on touch | Kit sizes |
| Tile size, raid satchel (worn / belt+pocket / pack) | `riftcut/hud.css` · raid vars | 58 / 56 / 41 px @1920 · 54 / 50 / 42 @1280 · 48 / 48 / 46 touch | ≥ 44 px on touch | SPEC-0018 owns the layout |
| Tile in a coffer row | same | 48 @1920 · 42 @1280 · 42 touch | ≥ 42 px (row is the tap target, ≥ 50 px) | |
| Tile fill alpha, raid | `--rc-raid-*` (SPEC-0018) | pale .84–.9, empty .5, hover .94 | | Outlines stay solid |
| Reveal pulse | `itemSlot.ts` · `REVEAL_MS` | 620 ms | 240–800 ms | Prototype `REVEAL_MS` |
| Low-life threshold | `itemSlot.ts` · `LOW_LIVES` | 1 | 1–2 | |

Events: none new.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Unrevealed | Dim `?`, no motion / not needed | None | None | Progress in the action bar only (SPEC-0017) | None |
| Reveal | Pulse in the tier colour, `REVEAL_MS`; burst for T4/T5 | Existing `ui_click` on `EV_SEARCH_REVEAL`; per-tier sting later (feel backlog #8) | Tier band flash | Band, pip and art appear | Touch: light haptic on T4+ |
| Hover / long-press | Plate lifts, outline brightens, 120 ms | Not needed: silent by design | None | Ledger (+ compare) | Touch: haptic on long-press |
| Drag / quick-move | Ghost tile follows the pointer; legal target gets `.is-drop` | Existing pick-up / drop sounds | None | Illegal target shows a coral outline before the drop | None |
| Refused move | `.is-refused`: shake 2 × 4 px, 160 ms | "Nope" (SPEC-0017) | Coral flash | Reason toast pinned beside the slot (SPEC-0017) | Touch: error haptic |

## 6. Acceptance criteria

1. **AC-1:** Given any filled tile, when it renders, then it contains no text node over the art other than the count (`itemGlyph` text is not emitted). → `web/tests/itemSlot.spec.ts` (new, Vitest + happy-dom)
2. **AC-2:** Given an `Extracted` T4 item with `dur = [2, 3]` and count 1, when it renders, then it has `data-tier="4"`, one `.rc-pip`, one `.rc-tile__seal`, a `.rc-lives` with 3 diamonds (1 `.is-spent`) and no `.rc-tile__count`. → `web/tests/itemSlot.spec.ts`
3. **AC-3:** Given the loadout, when it renders, then its slot labels are exactly `Weapon, Helmet, Chest-piece, Gloves, Boots`. → `web/tests/itemSlot.spec.ts`
4. **AC-4:** Given an item with `dur = [1, 4]`, when it renders, then it shows 4 diamonds with 1 alive and `.rc-lives--last`. → `web/tests/itemSlot.spec.ts`
5. **AC-5:** Given an unrevealed slot that the sim is scanning (`scanning: true`, `scanProgress: 0.5`), when it renders, then it shows the `?` and no progress element or percentage. → `web/tests/itemSlot.spec.ts`
6. **AC-6:** Given the loot panels, the satchel, the HUD belt, the hub vault and the settlement haul, when each renders an item, then each uses `createItemSlot()` and `createItemTile` is gone. → `web/tests/itemSlot.spec.ts` (module import check)
7. **AC-7:** Given 844×390 `?touch=1` with the loot panels open, when a tile is long-pressed for 350 ms, then the ledger sheet opens and no tile tap target is smaller than 44 px. → `web/tests/visual.spec.ts` (Gate 10)

## 7. Test plan

- Impact areas: UI/HUD/CSS, so Vitest plus the 3-viewport Playwright gate.
- New: `web/tests/itemSlot.spec.ts`. Update Gate 10/11 screenshots; selectors `#loot-drawer` and `[data-loc=…]` keep resolving (Gate 12 clicks `#loot-drawer [data-loc="worn:weapon"]`).
- Manual:
  1. Loot a chest: the slots show `?` while the action bar counts, then pulse in on reveal. No name is cut off; the ledger shows the full name.
  2. Hover the vault's T2 cuirass and check the compare against the worn chest.
  3. On touch, long-press a potion.
  4. Die with a 1-life item and check the coral lives before death.

## 8. Out of scope / open questions

- [ ] Do the item art keys need dedicated icons for Gloves/Boots variants and the flare/smoke/stim belt items? Today there is only `potion.webp`, and the prototype reuses crate art for the Vision Flare. **Art pipeline, Pablo decides.**
  - Default taken: no new icons. Reuse the art in `web/public/ui`. The Vision Flare uses the crate art, as in the prototype.
- [ ] The sim has one safe slot (`kSafeBagSlot`, bag 0); GDD §4.1 says 1 → 3 via the Ward Shrine. The locked pocket slots are display only until the sim has them. **Pablo decides when the extra slots ship.**
  - Default taken: the Safe Pocket has 1 usable slot (the sim's bag 0). Further slots show as locked, display only, with `aria-disabled`.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
- 2026-12-11: Aligned with the decided Riftcut design 2. The tile is the kit's `.rc-tile` (paper plate, tier band + pip, seal, lives, count, badges); details and compare move to the docked `.rc-ledger`; unrevealed slots show a dim `?` and a reveal pulse only, with search progress in the action bar (SPEC-0017) instead of the old "channel-ring sweep"; raid tile sizes and alpha come from the design 2 raid density table; the per-tile scan bar in `createItemTile` is removed. References now point at the riftcut-d2 prototype and screenshots.
- 2026-12-12: The Vault & Kit page shows the whole loadout on one screen (Pablo). Desktop has two columns: the Vault and the docked ledger on the left, and the kit on the right, with worn gear, belt and Safe Pocket beside the pack. The kit tabs stay only at 844×390 touch, where each tab shows whole and the pack scrolls. The Vault fill plate sits next to Sort Vault. Code: `web/src/ui/meta/vaultKit.css`, `inventoryTab.ts`.
- 2026-12-11: Phase 2 implementation. Open questions answered with defaults, for Pablo to check: (1) no new icons, reuse `web/public/ui` and the crate art for the flare; (2) the Safe Pocket has 1 usable slot (bag 0), and further slots are locked and display only.
- 2026-12-11: review fixes; the coffer `.rc-row` wiring lands with SPEC-0018 (phase 6).
