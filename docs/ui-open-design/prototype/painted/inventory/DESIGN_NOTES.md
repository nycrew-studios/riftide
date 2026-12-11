# Inventory / Loot — painted restyle

`painted/inventory/index.html` is the v1 inventory (`inventory/index.html`) restyled in the painted rift-ink kit. The interactions, the model and the URL params are unchanged. Only the visual language changed, plus the fixes listed below.

## Entry points (same as v1)

| URL | Journey |
|---|---|
| `?from=hud` | A · Loot the Warden's coffer (search reveal, compare, quick-move, Take all) |
| `?from=hud&view=pack` | B · Satchel only (belt swap, Safe Pocket, drop) |
| `?from=lobby` | C · Vault & kit in the Sanctuary (filter, compare against worn gear, equip, gold at risk) |
| `&device=touch` | 844×390 touch preview. Also swaps the backdrop to the 844 frame. |

Cross-links:
- Close / Esc → `../../hud/index.html?step=play`
- Guildhall back button → `../../lobby/index.html`

These point at the **v1** screens because `painted/hud` and `painted/lobby` don't exist yet. Once they do, swap to `../hud/` and `../lobby/`; it's two constants (`CLOSE_HREF`, `BACK_HREF`) at the top of the script.

## What changed vs v1

**Backdrop**
- In raid (A and B), the backdrop is the real in-engine frame `context/style/raid-clean-chest-1920.jpg`, or the `-844` frame in touch preview.
  - It's dimmed with a centre-clear vignette, darker at the edges, so the side panels read and the coffer stays visible in the middle.
- In the hub (C), the backdrop is `assets/bg/guildhall.webp`, blurred, with an amber top-light and a bronze floor glow: a "Guildhall-warm" vault, not the cold raid treatment.

**Search ring.** The world-space search ring is now the kit's faceted `.pk-ring`, the same ring the HUD uses, driven by `--p`. It sits roughly over the coffer (see assumptions). A small copy of the ring sits in the coffer panel header.

**Item slots and rarity**
- Every item cell is the kit `.pk-slot`:
  - rarity pip top-left
  - Extracted rosette top-right; dashed `__seal--none` in the hub for items that weren't extracted
  - lives bottom-left
  - count bottom-right
  - amber `is-new` notch on the top edge
- Coffer rows use `.pk-slot--row` with gold value and kg on the right.
- **One rarity language.** Tier shows only through the kit pips (● ▲ ◆ ⬢ ★) and the slot silhouette and ring. v1's extra coloured bars and borders are gone.
  - No text or glyphs sit on item art: slot names, belt keys 1–4 and pocket captions all go *under* the slot (`.pk-slotcell__cap` / `.pk-key`).
- Empty slots show a faint line glyph for their role (weapon, helmet, chest, gloves, boots, vial, pocket).
- Locked pocket slots use the kit hatch and lock.

**Search reveal.** The slot reveals with an ink splash (T1–T3) or embers (T4/T5) via `.pk-anim-reveal`. A tier tag carries the rare-find sting.

**Refusals.** The refused slot turns coral and shakes, and a `.pk-toast--refusal` is pinned next to it with the exact rule, for example "Weapons and armour can't go in the Safe Pocket".

**Panels and controls**
- Panels: `.pk-panel` for the coffer, satchel, kit and vault; `--raised` for the compare card; `--danger` for the Take-all guard and the threat cue; `--quiet` for Gold at risk.
- Buttons: Take all is `.pk-btn--primary` with a kg · gold sub-line. Close carries an `Esc` keycap.
- Touch satchel tabs and vault filters are `.pk-tabs` with counts.
- The carry meter is a `.pk-bar`:
  - fill colour per band (emerald, parchment, amber, coral-critical)
  - band ticks at 15, 24 and 30 kg
  - hatched overweight zone
  - hover and inspect preview through the kit's `--ghost` layer

**Gameplay and copy fixes (GDD)**
- The Safe Pocket copy now matches the GDD: keys, valuables, consumables and quest items; never weapons or armour; saved items lose the Extracted tag. v1 said "keys and valuables only".
  - The rule check already allowed consumables. Only the copy and the refusal wording changed.
- The belt refusal names all the belt supplies.
- Vault capacity is shown as `n/60` (Vault level I).
- Equipment labels are Weapon, Helmet, Chest-piece, Gloves and Boots.
- The belt has exactly 4 slots and the Safe Pocket has 3 (1 open).

**Touch**
- Long-press opens the details sheet after **350 ms** (v1 used 450 ms).
- In compact mode, slots are 48 px (44 px minimum target) and the T2–T5 chamfers and corner parts shrink, so the pip, rosette and lives don't collide.

**Reduced motion.** Kit animations are already gated. Page motion (skeleton shimmer, threat nudge, tooltip and sheet entry, ring sweep) is gated too.

## Kit pieces used

`.pk-panel` (`--raised`, `--quiet`, `--danger`), `.pk-title--sm`, `.pk-eyebrow`, `.pk-num`, `.pk-divider`, `.pk-slot` (`--lg`, `--row`, every part and state), `.pk-slotcell`, `.pk-pip` (`--lg`), `.pk-lives` (`--lg`, `--last`), `.pk-ring` (`--extract`), `.pk-bar` (with `--ghost`, `.is-critical`), `.pk-btn` (`--primary`, `--secondary`, `--danger`, `--sm`, `--block`, `--icon`, `__row`, `__sub`), `.pk-key`, `.pk-tabs`, `.pk-tab` (`__count`), `.pk-tag` (`--extracted`, `--muted`, `--new`, `--tier`), `.pk-toast` (`--refusal`, `--info`, `--success`), `.pk-frame--medallion` (`--sm`, `--self`), `.pk-fx-splash`, `.pk-fx-embers`, `.pk-anim-reveal`, `.pk-anim-shake`, `.pk-anim-slide`.

Page-local styles use the `--inv-*` / `.inv-*` prefix and never touch the kit's `::before` / `::after`.

## Kit gaps found

1. **No ghost or tertiary button.** Cancel in the Take-all guard uses `--secondary`, so it carries the same weight as "Take what fits".
2. **No empty-slot glyph part.** The page adds `.inv-ghost`. A `.pk-slot__ghost` would keep empty slots consistent across screens.
3. **No drop-zone primitive.** The dashed drop target is page CSS.
4. **No meter tick or zone parts on `.pk-bar`.** Band ticks and the overweight hatch are extra `<i>` children overriding the kit's `inset: 0`.
5. **The `--pk-fill-extra` states collide.** `.is-new`, `.is-selected`, `.is-target` and `.is-refused` all write the same variable, so a new item that is selected loses its notch.
6. **Chamfers and corner parts don't scale with `--pk-slot`.** At 48 px the 14–16 px cuts eat the corners. The page overrides the cuts, pip, seal and lives sizes in compact mode. The kit should derive them from slot size.
7. **No slot drag-over states.** The page adds `.inv-drop-ok` / `.inv-drop-no`. The kit has `is-target` (eligible) but nothing for "hovering a valid or invalid target right now".
8. **No positioned-toast variant.** The refusal toast is positioned by page JS. A `.pk-toast--pinned` with an arrow would make "reason next to the slot" a kit pattern.

## Assumptions and known limits

- **World ring position.** The ring sits at 50% / 46% of the stage, assuming the camera centres the player at the coffer as in the reference frame. The engine should anchor it to the coffer's screen position.
- **Placeholder data.** Item names, stats and values are sample data. The three swords share `sword.webp`, and the Vision Flare uses `crate.webp`, as in v1.
- **The game doesn't take over the Tab key.** Tab still moves focus.
- **Not render-checked.** Checks I ran: the script parses (`node --check`), and every linked stylesheet, backdrop frame, portrait, item icon and cross-link target exists. I didn't screenshot the page at 1920×1080, 1280×720 or 844×390.
