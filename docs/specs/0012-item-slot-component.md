# SPEC-0012: ItemSlot, one item tile for every surface

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §4.1 Loadout, §4.2 Rarity, §4.3 Durability Lives, §5.2 `Extracted` tag |
| Tracking | [UI exploration](../ui-open-design-exploration.md) · Open Design `inventory/` (ItemSlot component) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md) |

## 1. Problem

The item tile is the most-seen UI element in an extraction game, and today it is the most broken one:

- **Text drawn over the art.** `renderTile` in [inventoryGrid.ts](../../web/src/ui/inventoryGrid.ts) prints a text glyph from `itemGlyph()` ("WPN", "HEAD", "BODY", "LOOT", "×RNG", "×MGE") *and* the item image in the same box, so the two overlap ([02-hub-inventory](../ui-open-design/current/02-hub-inventory-1920.jpg), [06-raid-loot-chest](../ui-open-design/current/06-raid-loot-chest-1920.jpg)).
- **Truncated names** in place ("Healing po…", "Scale hau…", "SWORDMAST…").
- **Rarity** is only a "T1" corner tag (see SPEC-0011).
- **Durability lives** render as tiny pips plus a "3/3" fraction squeezed under the name.
- **Mislabelled slots.** Armour slots read `HANDS` / `FEET`. The GDD calls them **Gloves** and **Boots**.
- **Three diverging implementations.** The pack drawer, the hub vault and the HUD belt each build their own tile markup.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Escape from Tarkov** | Icon-only cells. Name and stats live in the hover tooltip. Small corner badges for the FIR tick and the count. | Icon-only cell, corner badges, full name only in the tooltip. |
| **Dark and Darker** | Rarity frame colour on every cell, with the name coloured by rarity in the tooltip. | Rarity frame. |
| **Diablo IV** | Compare tooltip against the equipped item with green/red deltas. | Compare tooltip (§3). |
| **Open Design `inventory/`** | One `ItemSlot` used by the coffer rows, pack, belt, Safe Pocket, loadout and vault. Corner layout: tier pip at top-left, Extracted rosette at top-right, lives diamonds at bottom-left, count at bottom-right, and an amber notch for "new since the last dive". A `slot--row` variant adds the name, tier · kind, weight and value for lists. Long-press opens a compare sheet on touch. | The corner layout, the row variant and the single-component rule. We skip the placeholder icon reuse (crate art for Vision Flares). |

## 3. Player-facing behaviour

- **Anatomy of a filled slot:**
  - The art fills the cell. There is no text over the art.
  - **Top-left:** tier pip, colour plus shape (SPEC-0011).
  - **Top-right:** Extracted rosette (teal) when the item is `Extracted`; in the hub a dashed rosette means "not extracted, can't be listed".
  - **Bottom-left:** durability lives as N diamonds, lost lives hollow. They turn red when only 1 life is left. Weapons and armour only.
  - **Bottom-right:** stack count `×N` (only when N > 1).
  - **Top edge:** an amber notch for items new since the last dive (hub only).
  - The frame colour is the tier colour.
- **Empty slot:** a faint silhouette of what fits (helm, chest, glove, boot, weapon, potion), plus the slot name in the tooltip. There is no text placeholder in the cell.
  - Loadout slots are named **Weapon · Helmet · Chest-piece · Gloves · Boots**.
  - Belt slots are named **Belt 1–4**.
  - Safe Pocket slots carry a lock glyph.
- **Name and details:** the full name, tier name, stats, perks, lives, `Extracted` state, weight and gold value appear in the tooltip on hover/focus (desktop) or long-press (≥ 350 ms, touch). Names never truncate in place.
- **Compare:** when the item fits an equipped slot, the tooltip shows the equipped piece beside it, with green/red deltas per stat.
- **Unrevealed (during a search):** a dim "?" with the shared channel-ring sweep (owned by SPEC-0003), then a reveal pulse in the tier colour.
- **Row variant:** in the loot container and on touch, the same component renders as a row with the full (wrapping) name, "tier · kind", weight and value in mono.
- **Same component everywhere:** loot container, pack, Safe Pocket, belt (drawer view), loadout, hub vault, settlement haul.

## 4. Rules & tunables (sim)

No sim rules. Slot legality (for example, no weapons/armour in the Safe Pocket) stays in `combat_core`. The tile only presents `ITEM_REFUSED` (see SPEC-0013 for the refusal look).

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Long-press to open tooltip | `web/src/ui/itemSlot.ts` · `LONG_PRESS_MS` | 350 ms | 250–600 ms | Touch only |
| Cell size | `tokens.css` · `--rt-slot` | 64 px @1080p, 52 px @720p, 44 px @390h | ≥ 44 px on touch | Touch hit-target minimum |
| Low-life pulse threshold | `itemSlot.ts` · `LOW_LIVES` | 1 | 1–2 | |

Events: none new. The tile reacts to `ITEM_REFUSED` via SPEC-0013.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Reveal | Pulse in the tier colour, 240 ms | Reveal sting per tier (owned by backlog #8; uses today's sound until then) | Tier rim flash | Pip + frame appear | Touch: light haptic tick on T4+ |
| Hover / long-press | Rim brighten, 120 ms | Not needed | None | Tooltip (+ compare) | Touch: haptic on long-press |
| Drag / quick-move | Ghost tile follows the pointer; target slot highlights when legal | Existing pick-up/drop sounds | None | Illegal target shows a red outline before the drop | None |
| Refused move | Shake 2 × 4 px, 160 ms | "Nope" sound (SPEC-0013) | Red flash | Specific reason next to the slot (SPEC-0013) | Touch: error haptic |

## 6. Acceptance criteria

1. **AC-1:** Given any filled tile, when it renders, then it contains no text node over the art other than the count, the pip and the `EXT` seal (`itemGlyph` text is not emitted). → `web/tests/itemSlot.spec.ts` (new, Vitest + happy-dom)
2. **AC-2a:** Given an `Extracted` T4 item with `dur = [2, 3]` and count 1, when it renders, then the pip is top-left, the rosette top-right, the lives bottom-left and there is no count. → `web/tests/itemSlot.spec.ts`
3. **AC-2:** Given the loadout, when it renders, then its slot labels are exactly `Weapon, Helmet, Chest-piece, Gloves, Boots`. → `web/tests/itemSlot.spec.ts`
4. **AC-3:** Given an item with `dur = [1, 4]`, when it renders, then it shows 4 pips with 1 alive and has the `low` class. → `web/tests/itemSlot.spec.ts`
5. **AC-4:** Given the loot drawer, the hub vault and the settlement haul, when each renders an item, then each uses `createItemSlot()` (one implementation). → `web/tests/itemSlot.spec.ts` (module import check)
6. **AC-5:** Given 844×390 `?touch=1` with the loot drawer open, when a tile is long-pressed for 350 ms, then the tooltip opens and no tile is smaller than 44 px. → `web/tests/visual.spec.ts` (Gate 10 extension)

## 7. Test plan

- Impact areas: UI/HUD/CSS, so Vitest plus the 3-viewport Playwright gate.
- New: `web/tests/itemSlot.spec.ts`. Extend Gate 10/11 screenshots.
- Manual:
  1. Loot a chest and check that no name is cut off and the tooltip shows the full name.
  2. Hover the vault's T2 cuirass and check the compare against the equipped chest.
  3. On touch, long-press a potion.
  4. Die with a 1-life item and check the red pulse before death.

## 8. Out of scope / open questions

- [ ] Do the item art keys need dedicated icons for Gloves/Boots variants and the flare/smoke/stim belt items? (Today there is only `potion.webp`. OD used drawn glyphs as placeholders.) **Art pipeline, Pablo decides.**
- [ ] Grid vs list on 844×390: OD's inventory proposal uses the row variant for the container and tabs (Gear / Belt & pocket / Pack) for the satchel. The row variant is in this spec; the two-edge panel layout is a follow-up loot-drawer spec.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
