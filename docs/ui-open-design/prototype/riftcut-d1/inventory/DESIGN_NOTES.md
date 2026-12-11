# Inventory / Loot: Riftcut Ledger (round 3)

`riftcut/inventory/` is round 2's `painted/inventory` rebuilt in the Riftcut Ledger kit (`../shared/riftcut.css`). The journeys, URL params, rules model and keyboard handling are the same. The visual language and a few layout decisions changed; both are listed below.

Files:
- `index.html` (shell)
- `inventory.css` (`.inv-*` page styles)
- `inventory.data.js` (sample data + rules)
- `inventory.view.js` (HTML templates)
- `inventory.js` (render, search, feedback, input, boot)

Every file is under 600 lines.

## Entry points

| URL | Journey |
|---|---|
| `?from=hud` | A · Loot the Warden's coffer: search reveal, compare, quick-move, Take all |
| `?from=hud&view=pack` | B · Satchel: belt swap, Safe Pocket, drop |
| `?from=lobby` | C · Vault & Kit: filter, compare vs worn, equip, gold at risk |
| `&device=touch` | 844×390 touch preview (raid frame swaps to the `-844` render) |

**State params for screenshots and review:**
- `&revealed=N` freezes the coffer search at N finds. A T4/T5 last find shows its sting.
- `&inspect=<loc>` pins the ledger on an item, for example `chest:2`, `pack:3` or `vault:3`. On hub desktop it fills the docked ledger; on touch it opens the sheet.
- `&refuse=safe` tries the worn weapon into the Safe Pocket and pins the refusal. `&refuse=belt` does the same with a valuable onto the belt.
- `&guard=1` opens the over-30 kg Take-all guard.
- `&filter=all|weapons|armour|supplies|valuables` and `&tab=gear|belt|pack` preselect the filter and satchel tab.
- `&proto=1` opens the presenter rail. The rail can also be opened with the `proto` chip or the `` ` `` key.

**Cross-links:**
- Close / Esc → `../hud/index.html?step=play`
- Guildhall / Esc in the hub → `../lobby/index.html`
- Launcher (rail) → `../index.html`

These are constants at the top of `inventory.data.js`. The riftcut `hud/` and `lobby/` screens don't exist yet, so those links 404 until they land.

## What changed vs painted

- **One saturated plane per screen.**
  - A uses a teal shard banner "Warden's coffer"; B uses a teal "Satchel" banner.
  - C uses a cobalt "Vault & Kit" banner.
  - The banner is always top-left. B moved its banner there from above the panel.
- **Browse on obsidian, read on paper.**
  - Coffer contents are `.rc-row`s laid straight onto the veiled scene, as on the keystone screen. The row title colour carries the state, backed by a corner badge:
    - teal ▲ = better than worn, or fills an empty slot
    - coral ✕ = over 30 kg if taken, or a class lock
  - Detail and compare are a paper `.rc-ledger` with:
    - a brass stamp holding the item art
    - the tier name on a tier-coloured chip
    - ▲▼ deltas vs worn (paper-teal / paper-coral)
    - the exact rule line
    - weight → carry-after
    - an original flavour line
- **Ledger placement.**
  - Raid: the ledger floats *outside* the panel the item lives in, so the satchel and the coffer ring stay readable. It sits right of the coffer column, or left of the satchel.
  - Hub desktop: the ledger is docked at bottom-right, keystone-style, and follows hover, focus and selection. The Guildhall stays visible above it.
  - Touch: long-press (350 ms) opens the ledger as a sheet, with the actions at the top.
- **Items are paper `.rc-tile`s with the real art.** Each tile shows:
  - tier band + pip
  - lives
  - count
  - Extracted seal, or the dashed `--none` seal in the hub
  - ✦ new and ▲ upgrade badges
  - Empty slots show a faint faceted role glyph. Locked pocket slots read "Ward Shrine II / III" ("Shrine II / III" on touch).
- **Search.** `.rc-ring--search` over the coffer in the world frame, plus a mini ring in the status line on touch. Each find pops in.
  - T4/T5 finds get a tier-coloured shard burst, a ring pulse and a pinned "Rare / Mythic find" strip.
- **Refusals.** The slot gets `.is-refused` (coral line + shake). A `.rc-toast--refusal` is pinned beside it with an arrow, giving the exact rule ("Weapons and armour can't go in the Safe Pocket.").
- **Carry.** `.rc-bar--carry` with band classes:
  - ticks at 15 / 24 / 30 kg via `.rc-bar__tick`
  - a hatched over-30 zone
  - a ghost preview on hover or inspect, plus "→ 30.5" in coral when it would put you over
- **Gold at risk.** An obsidian `.rc-panel` with a big brass `.rc-num`, a ▲/▼ delta after each change, a worn / belt / pack / pocket split, and last-life warnings.
- **Prompts footer.** Specific verbs per journey:
  - A: Quick move, Compare, Take all (`E`), Drop (`X`), Close (`Esc`)
  - C: Equip / store, Compare, Guildhall
  - Prompts are buttons. On touch the keys are hidden and the targets are 44 px.
- **Take all** is the one `.rc-btn--primary`.
- **Backdrops.**
  - Raid: the real chest frame, veiled only under the side columns; the centre is clear.
  - Hub: the Guildhall, un-blurred, with a left and bottom veil only.
- **Compact desktop (1280×720).** The satchel gets two tabs, "Gear & belt" and "Pack". The hub kit keeps three tabs because the gold-at-risk panel sits above it. Touch always has three tabs.
- **Copy and rules fixes.**
  - Vault shows `n/100` (tier II). Round 2 showed `n/60`.
  - The Drowned Vault Key is a *quest item*.
  - The touch sheet no longer offers "Safe Pocket" for weapons or armour. Round 2 offered it, then refused.

## Deviations from the brief

- **Added an `E` key for Take all.** Round 2 had no key for it.
- **Kept a small obsidian "Footsteps" threat plate in the raid.** It isn't a second banner. On touch it moves into the footer gap.
- **Sample data.** Some values were raised so the coral "can't carry" state shows on load: the cuirass weighs 11.4 kg, and the pack starts at 19.1 kg with a spare glaive and two chalices.
- **Shared item art.** The three swords share `sword.webp`, and the Vision Flare uses `crate.webp`, as in rounds 1 and 2.

## Kit gaps (page CSS, `.inv-` prefix)

1. **The tile badge collides with the Extracted seal.** Both sit top-right. The page moves badges onto the top edge (`.inv-badges`); the kit should give the badge its own anchor.
2. **No pinned or anchored toast.** The refusal arrow and its positioning are page code (`.inv-pin`, `.inv-pin__arrow`).
3. **No carry over-zone part, and no tick labels** on `.rc-bar` (`.inv-overzone`, `.inv-ticklabels`).
4. **No tile reveal or rare-sting motion,** and no tier-coloured find strip (`.inv-reveal`, `.inv-burst`, `.inv-sting`).
5. **No drag states.**
   - `.is-drop` exists, but there is no "hovering a valid target now" or "invalid target" state (`.is-hot`, `.inv-drop-no`).
   - No drop zone (`.inv-dropzone`).
   - No inspected state, distinct from selected, for the docked ledger (`.rc-tile.is-inspected`).
6. **`.rc-tile__seal` only works inside a tile.** The legend needs a standalone seal (`.inv-seal`).
7. **No sheet variant of `.rc-ledger` for touch** (`.inv-detail--sheet`).
8. **Corner parts don't shrink with `--rc-size`.** Pip, seal and lives keep their sizes, so at 42–48 px they crowd. The page shrinks them in the touch query.
9. **The wrapping `.rc-banner__sub` collides with the bottom seam.** The kit banner is a single flex row, so a sub-line wraps to one word per line in narrow columns. The page stacks title and sub (`.inv-banner`) and raises the bottom padding at 1280.

## Verified

- Headless screenshots, all with no page errors and no scroll overflow: `../../../proposed/riftcut-d1-inv-*.jpg`.
  - chest at 1920, 1280 and touch, plus the guard at 1280
  - pack at 1920, refusal at 1280, and touch
  - vault at 1920, 1280 and touch, plus the touch sheet
- A scripted interaction pass with no console errors covered:
  - search completes
  - hover compare
  - shift-click quick-move
  - `E` opens the guard, then Take what fits
  - weapon → pocket refused
  - valuable → pocket
  - belt swap
  - `X` drop, then Undo
  - locked pocket slot refused
  - vault filter
  - docked compare
  - shift-click equip, with the gold-at-risk delta
- Not checked: real touch drag on a device.
