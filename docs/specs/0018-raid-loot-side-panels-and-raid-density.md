# SPEC-0018: Raid loot side panels and raid density

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Hiran (HUD owner) |
| Created | 2026-12-11 |
| GDD sections | §4.1 Loadout / Tactical Belt / Safe Pocket, §5.1 Death floor, §9 Visual direction |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phases 4 (density) and 6 (loot) · prototype [`riftcut-d2/inventory/`](../ui-open-design/prototype/riftcut-d2/inventory/index.html) and [`riftcut-d2/hud/`](../ui-open-design/prototype/riftcut-d2/hud/index.html) ("Raid density" in both DESIGN_NOTES) · kit `.rc-raid` in [KIT_NOTES](../ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md) · depends on [SPEC-0012](0012-item-slot-component.md), [SPEC-0017](0017-action-bar-and-pinned-refusals.md) |

## 1. Problem

- **Loot covers the play space.** The raid pack and loot UI is one drawer ([lootDrawer.ts](../../web/src/ui/lootDrawer.ts), 741 lines, over the 600-line cap) laid out side by side over the world ([06-raid-loot-chest](../ui-open-design/current/06-raid-loot-chest-1920.jpg)). While you loot, you can't see who walks up to you.
- **Search progress is inside the drawer** (`.scan-progress-fill`) and inside each unrevealed tile.
- **Take all has no key.** It is a button only (`#loot-take-all-btn`).
- **The Safe Pocket rule is decided by the client.** `checkSafePocketItem()` in `lootDrawer.ts` blocks the move and shows `#safe-pocket-reject-banner` ("SAFE POCKET REJECTED: … Weapons & Armor cannot be pocketed"), so the sim's own `REFUSE_SAFE_SLOT` never fires. Gameplay rules belong to `combat_core` (AGENTS.md rule 1).
- **Raid chrome is solid and large.** Panels, plates and the minimap are near-opaque, so a squad passing behind them, or a monster, is hidden.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Escape from Tarkov** | Container and stash grids open side by side; the world is hidden. | What to avoid: we keep the world visible. |
| **Dark and Darker** | Loot window at one side, your inventory at the other, the character visible between them. | Two edges, centre clear. |
| **Riftcut design 2** (decided) | Coffer column on the left (rows with tiles, Take all on `F`), satchel on the right (worn, belt, Safe Pocket, pack, carry meter), the middle clear. The ledger floats beside the hovered item, on the far side from its panel. Search progress in the action bar. Raid chrome is see-through (`.rc-raid`) and solid while pointed at. Screens: [inv-chest-1920](../ui-open-design/proposed/riftcut-d2-inv-chest-1920.jpg), [inv-chest-searching-1920](../ui-open-design/proposed/riftcut-d2-inv-chest-searching-1920.jpg), [inv-chest-1280](../ui-open-design/proposed/riftcut-d2-inv-chest-1280.jpg), [inv-chest-touch](../ui-open-design/proposed/riftcut-d2-inv-chest-touch.jpg), [inv-pack-1920](../ui-open-design/proposed/riftcut-d2-inv-pack-1920.jpg), [inv-pack-refusal-1280](../ui-open-design/proposed/riftcut-d2-inv-pack-refusal-1280.jpg), [inv-pack-touch](../ui-open-design/proposed/riftcut-d2-inv-pack-touch.jpg), [hud-play-1920](../ui-open-design/proposed/riftcut-d2-hud-play-1920.jpg). | All of it. |

## 3. Player-facing behaviour

### 3.1 Loot side panels

- **Open:** F at a chest or body starts the search (sim `RAID_OPEN`). The panels open at once; the action bar shows "Searching · {place} · n/N" (SPEC-0017). `I` / `Tab` opens the satchel alone.
- **Coffer column (left edge):** a `.rc-banner--sm` with the place name, then one `.rc-row` per slot. Unrevealed slots show a skeleton row with a dim `?` (SPEC-0012) until the sim reveals them. A T4/T5 reveal shows a short "Rare find · {name}" sting at the top of the column. At the bottom: **Take all** (amber, `F` keycap, sub-line "kg · gold").
- **Satchel (right edge):** worn loadout (Weapon · Helmet · Chest-piece · Gloves · Boots), Tactical Belt 1–4, Safe Pocket, pack grid, and the carry meter (`.rc-bar--carry` with the over-limit zone). In pack-only view (`I` / `Tab`) the satchel is wider and the coffer column is absent.
- **Centre clear:** at 1920×1080 and 1280×720 nothing persistent sits in the middle 40 % × 40 % of the viewport (AC-1). The world stays visible between the panels. At 1280×720 that needs the satchel at ≤ 368 px (16 px gutter + 368 = the 70 % line); the prototype's 386 / 400 px cross it by 18 / 32 px (§8).
- **Ledger:** hovering or focusing a tile shows the `.rc-ledger` (300 px) beside the item, on the side away from its panel (a coffer item's ledger to the right of the coffer column, a satchel item's to the left of the satchel), with compare against the worn piece. Click pins it. On touch it is a bottom-right sheet.
- **Moving items:** click / drag between coffer, satchel slots, belt and pocket; Shift-click equips; double-click quick-moves. Every move is a raid action; the sim accepts or refuses it.
- **Take all on `F`** (not `E`: E is an ability). It sends a take for every revealed slot that fits, in slot order. While searching it is disabled and reads "Searching…". If taking everything would cross the carry limit (`carriedGrams` + the items' mass > `weightLimitGrams`, from the inventory snapshot), a coral guard asks first: **Take what fits** · Take all anyway · Cancel. Over the limit the sim slows the hero; it does not refuse.
- **Refusals (via SPEC-0017):** the sim's reason, as a toast pinned beside the slot or button that was used, with an arrow at it.
  - Weapon or armour into the Safe Pocket → `REFUSE_SAFE_SLOT` → "Weapons and armour can't go in the Safe Pocket".
  - Non-consumable onto the belt → `REFUSE_WRONG_SLOT` → "Only consumables go on the belt".
  - Satchel full → `REFUSE_FULL` → "Satchel full". Take all that only partly fits → "Satchel full · N left in the coffer" on Take all.
  - The client no longer blocks the move itself. During a drag it may outline an illegal target in coral, using the shared contract (`isSafePocketAllowedKind`), as a preview only.
- **Close:** `Esc`, `I` / `Tab`, moving out of `loot_reach_m`, or a hit (sim `SEARCH_*` ends). What was revealed stays revealed for that player.
- **Touch (844×390):** the coffer and satchel split the whole width (1 : 1.1, pack view .8 : 1.2), as in the prototype, so the loot screen is the one raid screen that covers the centre on touch; the HUD still follows the centre rule. Rows 50 px, tiles 48 / 46 px; no kit bar; the search bar sits in the footer gap.
- **Others see:** the searcher's search animation and the small "Searching" world tag over the chest (SPEC-0001/feel backlog), never the panels.

### 3.2 Raid density

Raid chrome is smaller and see-through so the world shows through it. Hub screens are unchanged.

- **Scope:** `.rc-raid` on the raid HUD root and the loot panels. The deploy veil, Extracted card and Fallen recap are full-screen moments and keep solid fills.
- **Translucency:** fills only; outlines stay solid and text gets an ink halo. Anything pointed at or focused goes to the hot alpha.
- **`prefers-contrast: more`:** `.rc-raid` turns off; every fill goes back to ≥ .94.
- **Floors:** no text under 12 px at any viewport; every touch target ≥ 44 px. World-space plates (the "F Search" plate over a chest) are not tap targets on touch; the 46 px Search button is.

| Alpha knob | Key | Value |
|---|---|---|
| Chrome (plates, rows, toasts, dark tiles, kill feed) | `--rc-raid-a` | .58 |
| Satchel window | `--inv-sat-a` | .64 |
| Reading panes (ledger, brief paper) | `--rc-raid-a-read` | .86 |
| Action bar | `.rc-raid .rc-action` | .78 (.8 downed) |
| Pale item tiles / empty slots | `.rc-raid .rc-tile` | .84–.9 / .5 |
| Minimap panel / backdrop / rooms | `.hud-map` | .45 / .4 / .8 |
| Hover / focus | `--rc-raid-a-hot` | .94 |

| Size | 1920×1080 | 1280×720 | 844×390 touch |
|---|---|---|---|
| Gutters x / y | 24 / 22 | 16 / 16 | 10 / 9 |
| Abilities / ult | 58 / 70 | 48 / 58 | 48 / 48 |
| Belt tile | 48 | 42 | 46 |
| Player portrait / frame width | 80 / 350 | 60 / 240 | 42 / 226 |
| Squad + brief width | 240 | 212 | 186 |
| Minimap | 184 | 142 | 80 |
| Action bar width (HUD / loot open) | 390 / 360 | 360 / 290 | 296 / 226 |
| Coffer column | clamp(320, 21vw, 410) | 336 | split |
| Satchel (with coffer / pack view) | clamp(380, 25vw, 490) / clamp(400, 28vw, 540) | **368** / **368** (prototype 386 / 400) | split |
| Coffer row / tile | 60 / 48 | 54 / 42 | 50 / 42 |
| Worn / belt+pocket / pack tiles | 58 / 56 / 41 | 54 / 50 / 42 | 48 / 48 / 46 |
| Take all height (label) | 52 (23) | 46 (20) | 44 |
| Ledger | 300 | 300 | sheet |
| Bottom band for the kit bar | – | 54 | – |

## 4. Rules & tunables (sim)

No new sim rules. Take, split, merge, equip and the safe slot are `combat_core`'s (`items.cpp`, `stacks.cpp`, `search.cpp`). The reveal time is `poses/raid.json` `search.item_frames` (36 = 0.6 s) × `kind_permille`. Carry limit and slowdown are `weight.h`'s; the client reads `carriedGrams` / `weightLimitGrams`. The refusal codes are listed in SPEC-0017 §4.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Alpha knobs | `riftcut/hud.css` · table §3.2 | as listed | hot ≥ .9 | |
| Sizes | `riftcut/hud.css`, `ui/loot/*.css` · table §3.2 | as listed | text ≥ 12 px, touch ≥ 44 px | |
| Centre-clear box | `web/tests/visual.spec.ts` · `CENTRE_BOX` | middle 40 % × 40 % | | AC-1 |
| Frame-time budget | §7 perf check | p95 +≤ 1.0 ms at 1280×720 | | AC-6 |

**Code changes.** `lootDrawer.ts` splits into `web/src/ui/loot/` (`cofferPanel.ts`, `satchelPanel.ts`, `lootLedger.ts`, `takeAll.ts`), each under 600 lines; `inventoryGrid.ts` keeps the grid builders on `createItemSlot()` (SPEC-0012). `checkSafePocketItem()` stops blocking moves; `#safe-pocket-reject-banner` and `.scan-progress-*` are removed. Selectors the gates use stay: `#loot-drawer` (the panels' root), `#loot-take-all-btn`, `#consumable-belt`, `[data-loc=…]`; Gate 11's `side-by-side` class and Gate 12's Safe Pocket banner assertion change in the same PR.

**Performance.** No `backdrop-filter` (blur over WebGL costs a full-screen read each frame). Translucency is plain `rgba` fills. Per-frame updates touch only `transform`, `width` and `textContent`; the ink `filter: drop-shadow` sits on static wrappers, never on the per-frame fill.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Open | Panels slide in from their edges, 160 ms / searcher anim | Lid / satchel open (existing UI sound) | World "Searching" tag | Action bar "Searching" (SPEC-0017) | None |
| Reveal | Row fills in; T4/T5 sting / not needed | `ui_click` per reveal; tier sting later | Tier pulse (SPEC-0012) | `n/N` advances | Touch: haptic on T4+ |
| Take / Take all | Tile flies to its satchel slot / not needed | Pick-up sound | None | Carry meter updates; guard if over the limit | None |
| Refused move | Slot shake / not needed | "Nope", self | Coral outline | Reason toast beside the slot (SPEC-0017) | Touch: error haptic |
| Hover chrome | Fill to .94 over 120 ms / not needed | Not needed: silent by design | None | Panel solid while pointed at | None |
| Close | Panels slide out, 120 ms / searcher stands | Lid close | Tag clears | Action bar clears | None |

## 6. Acceptance criteria

1. **AC-1:** Given normal play at 1920×1080, 1280×720 and 844×390 `?touch=1`, and the loot panels (mid-search and pack view) at 1920×1080 and 1280×720, when the screen renders, then no HUD or loot panel rect (excluding the transient ledger and toasts) intersects the middle 40 % × 40 % of the viewport. → `web/tests/visual.spec.ts` (Gate 6, Gate 11)
2. **AC-2:** Given a chest mid-search at 1920×1080 and 1280×720, when the panels render, then the coffer column's right edge is left of the viewport's 30 % line, the satchel's left edge is right of the 70 % line, and no `.scan-progress-*` element exists. → `web/tests/visual.spec.ts` (Gate 11)
3. **AC-3:** Given the coffer open with revealed items and focus not in a text field, when `F` is pressed, then a take is sent for each revealed slot in order; when `E` is pressed, then no take is sent. → `web/tests/lootPanels.spec.ts` (new, Vitest)
4. **AC-4:** Given a sword dragged to the Safe Pocket in a live raid, when it is dropped, then the client sends the raid action, the sim emits `EV_ITEM_REFUSED` `REFUSE_SAFE_SLOT`, and the toast "Weapons and armour can't go in the Safe Pocket" is pinned beside the pocket slot. → `web/tests/visual.spec.ts` (Gate 12, updated) + `web/tests/refusalReasons.spec.ts`
5. **AC-5:** Given `.rc-raid` with and without `prefers-contrast: more` emulated, when a raid plate's computed fill alpha is read, then it is .58 and ≥ .94 respectively, and a hovered plate is ≥ .9. No raid element uses `backdrop-filter`. → `web/tests/visual.spec.ts` (Gate 6)
6. **AC-6:** Given the 1280×720 raid with both loot panels open and an action bar running, when 600 frames are sampled before and after this change on the same machine, then p95 frame time grows by ≤ 1.0 ms. → `web/tests/raidDensity.visual.ts` (new, run by hand; numbers in the PR)
7. **AC-7:** Given the three viewports, when every raid text node and touch control is measured, then none is under 12 px and no touch control is under 44 px. → `web/tests/visual.spec.ts` (Gate 6, Gate 10)
8. **AC-8:** Given the split, when line counts are checked, then every file under `web/src/ui/loot/` and `inventoryGrid.ts` is under 600 lines. → manual check in review (`wc -l`); no existing test enforces the cap

## 7. Test plan

- Impact areas: UI/HUD/CSS (Vitest + 3-viewport Playwright). No `combat_core` change beyond SPEC-0017's.
- New: `web/tests/lootPanels.spec.ts`, `web/tests/raidDensity.visual.ts`. Gates 6, 10, 11 and 12 change in the same PR (centre box, panel edges, alpha, Safe Pocket toast).
- Perf check: run `raidDensity.visual.ts` on `main` and on the branch at 1280×720 (headed, same GPU), record p50 / p95 frame time in the PR.
- Manual:
  1. Open a chest with an ally walking behind the satchel: you can see them through it.
  2. Press F after the search: everything that fits goes to the satchel; E casts.
  3. Drag a sword to the Safe Pocket: the toast names the rule beside the pocket.
  4. Hover the coffer: it turns solid. Turn on high contrast in the OS: everything is solid.

## 8. Out of scope / open questions

- [ ] At 1280×720 the prototype's satchel (386 px, 400 px in pack view) crosses the 70 % line by 18 / 32 px. This spec narrows it to 368 px. Accept the narrower satchel, or relax the centre box at 1280? **Pablo decides.**
  - *Default taken: the satchel is 368 px at 1280×720 (with the coffer and in pack view). Its left edge sits on the 70 % line (896 px), so the gate reads "at or right of the line".*
- [ ] On touch the loot screen covers the centre (full-width split). Accept as the one exception, or keep a centre gap at 844 px? **Pablo decides.**
  - *Default taken: accepted. The touch loot screen is the one raid screen that covers the centre. The HUD behind it is hidden while it is open, except the search action bar in the footer gap.*
- [ ] The ledger floats toward the centre and, at 1280×720, reaches into the middle 40 % (coffer 336 + 16 + 300 px ≈ 668 px). It is exempt as a transient pane. Should it also avoid the hero (middle 20 %), for example by docking above the column instead? **Pablo decides.**
  - *Default taken: the ledger is exempt as a transient pane and floats beside the hovered item, away from its panel. No docking above the column.*
- [ ] Should there be an in-game "Solid HUD" setting for players who don't set `prefers-contrast` in their OS? **Pablo decides.**
  - *Default taken: no setting now. `prefers-contrast: more` is the only switch.*
- [ ] The sim has one safe slot (bag 0); GDD §4.1 says 1 → 3. The locked pocket slots in the prototype are display only until the sim has them. **Pablo decides when.**
  - *Default taken: pocket slots 2 and 3 are drawn locked and display only, with the caption "Locked". Only bag slot 0 (`safeSlot`) takes items.*
- [ ] The prototype's "Take what fits" picks items in slot order. Should it prefer value per kilogram instead? **Pablo decides.**
  - *Default taken: slot order. A slot too heavy for the room left is skipped and a lighter later slot may still fit.*
- Hub Vault & Kit (non-raid) is SPEC-0012 / port plan phase 2, not this spec.

## 9. Changelog

- 2026-12-11: Draft, from the decided Riftcut design 2 and port plan phases 4 and 6.
- 2026-12-11: Phase 6 build (loot panels). `lootDrawer.ts` / `lootDrawerParts.ts` are replaced by `web/src/ui/loot/` (`lootPanels.ts` facade, `cofferPanel.ts`, `satchelPanel.ts`, `lootLedger.ts`, `takeAll.ts`, `lootTiles.ts`, CSS split in `loot.css`, `lootCoffer.css`, `lootSatchel.css`, `lootTouch.css`). Legacy `.loot-*`, `.scan-progress-*`, `.weight-*` and `#safe-pocket-reject-banner` rules are removed from `style.css`, `meta/meta.css` and `meta/themeRevamp.css`. Open questions 1–6 in §8 took their defaults. Kit change: `.rc-raid` under `prefers-contrast: more` is now .94 (was .9) to meet §3.2. Known gaps: the extraction compass and the first-raid onboarding strip still draw text at 9–10 px (AC-7); the gates skip them (`LEGACY_SMALL_TEXT` in `web/tests/lootGates.ts`).
- 2026-12-11: Phase 6 review fixes. Finding 1 took option (a), a sim change with no protocol change: `RAID_UNEQUIP` now reads `RaidAction.slot` as the target bag slot. Bag 0 for a weapon or armour is `ITEM_REFUSED · REFUSE_SAFE_SLOT` (the item stays worn); a free bag slot takes the item; `-1` or a full slot keeps the old rule (the first free slot past the Safe Pocket). Old replays send `-1`, so their checksums do not change. Test: `Refusal.AWornWeaponAimedAtTheSafePocketIsRefusedSafeSlot`. The `.wasm` is rebuilt; the online server needs a rebuild to get the same rule. The client sends the target slot for worn → bag and bag → worn drops (`REFUSE_WRONG_SLOT` on a belt slot reads "Only consumables go on the belt"). Take all is one batch: chunks of 16 takes 400 ms apart (the online queue holds 32), and its `REFUSE_FULL` answers inside the 2 s SPEC-0017 op memo window become one "Satchel full · N left in the coffer" (N = the batch's slots still in the coffer). Take all follows `settings.keybinds.interact`.
- 2026-12-11: Phase 8 closes the AC-7 known gap: the extraction compass text is now ≥ 12 px, the onboarding strip is gone (SPEC-0014), and `LEGACY_SMALL_TEXT` is removed from `web/tests/lootGates.ts`.
