# Riftide art direction for the UI: "painted rift-ink"

Pablo's feedback on v1 (`hud/`, `lobby/`, `inventory/`): the layouts and the interaction ideas are good. The look is too
much "clean dark web app" with hairline borders and flat panels. The UI should belong to **our** game: a
**low-poly, 2.5D top-down world with a hand-painted, illustrated finish**, in the spirit of Supergiant-style
painted action-RPG UIs (bold painted frames, inked outlines, illustrated portraits and icons, saturated accent
colour against deep shadow). Keep it **original to Riftide**:
- No Greek keys, laurels or meander borders.
- No borrowed ornaments, logos or layouts from any specific game.

## What the game actually looks like (`context/style/`)

- `raid-clean-*.jpg` are real in-engine frames with the HUD hidden:
  - chunky low-poly geometry
  - matte, painted-looking surfaces
  - a dusty rose/slate checker floor
  - tarnished-bronze trims on the walls
  - warm amber torches
  - coral/orange enemy silhouettes
  - teal and gold ability circles on the floor
  - lots of near-black negative space around the lit room
- **Use these frames as the actual backdrop of the HUD and in-raid inventory**, not a drawn slate grid.
- `guildhall-live-1920.jpg` is the current lobby with its painted guildhall backdrop.
- `moodboard-*.jpg` is the asset mood board: low-poly heroes and Rupture Revenant foes (Hades / chiaroscuro direction).
- `assets/heroes/*`, `assets/items/*` and `assets/skills/*` are already painted illustrations: thick shapes, strong rim light, fiery and glowing accents. The UI chrome must look like it was painted by the same hand.

## Palette (from the mood board, on top of `shared/tokens.css`)

| Role | Name | Hex |
|---|---|---|
| Deep ground | Obsidian Slate | `#0b0d14` bg, `#131724` card, `#4b5875` slate |
| Frames, trim, numerals | Tarnished Bronze | `#c99844` / gold `#d4a656` |
| Danger, enemies, Rupture | Rupture Coral | `#ff745c` |
| Ally, safe, heal | Huntress Emerald | `#4ec28c` (Rift teal `#41d4d1` stays for Rift tears and channels) |
| Arcane, magic, T3 | Arcane Indigo | `#7d8eff` |
| Warm light, self | Amber torch | `#f3af65` |

## Visual rules for "painted rift-ink"

1. **Painted frames, not hairlines.**
   - Panels get thick, slightly irregular bronze or ink borders.
   - Corners are chamfered or notched, not rounded pills.
   - Inner edges are bevelled like the low-poly wall trims.
   - Build them with CSS/SVG (`border-image` with an inline SVG, `clip-path` polygons, layered gradients). No raster frame images: we have none, and we don't invent any.
2. **Brush texture.**
   - Surfaces carry subtle painted texture: SVG `feTurbulence` noise, soft gradients that look brushed, uneven vignettes.
   - Never a flat `#111` fill.
   - Keep the texture low-frequency (style bible: "large, low-frequency tonal patches").
3. **Ink outlines and rim light.**
   - Key shapes (portrait medallions, ability slots, item slots, buttons) get a dark ink outline plus a warm or cool rim highlight on one side, like the hero art.
4. **Faceted geometry echoes the low-poly world.**
   - Hex, diamond and chamfered-rectangle silhouettes for slots and badges.
   - Bars with angled ends.
   - A faceted bronze ring for the ChannelRing.
5. **Big, confident type.**
   - A carved display serif for names, titles and moments, set large with a painted underline or a brush-stroke behind it.
   - A sturdy humanist sans for labels.
   - Numbers in a bold tabular face.
   - No tiny 9–11 px labels.
6. **Saturated accents on deep shadow (chiaroscuro).**
   - Most of the UI is dark and quiet.
   - Colour bursts only where something happens: cooldown ready, a hit, loot rarity, a refusal.
   - Accents may glow, as in the skill art.
7. **Illustrated portraits.**
   - Hero and squad portraits sit in painted medallions or shield shapes, not square thumbnails.
8. **Motion feels physical.**
   - Panels slam or slide in with a slight overshoot.
   - Ink-splash or ember accents on reveal, damage and level-up moments.
   - Respect `prefers-reduced-motion`.
9. **Keep v1's UX wins.** Keep these, and only restyle them:
   - edges-only HUD
   - deploy veil
   - one DIVE
   - ItemSlot anatomy (pip, rosette, lives, count; no text over the art)
   - specific refusals
   - the ChannelRing
   - the touch layouts
   - the GDD-correct labels

## Must stay true

- Rarity: one language everywhere. The tier pip in the top-left uses ● T1 · ▲ T2 · ◆ T3 · ⬢ T4 · ★ T5, with colours `--rt-t1..t5`. Durability lives are small diamonds along the bottom edge.
- GDD facts (do NOT invent rules):
  - Tactical Belt has 4 slots.
  - Safe Pocket has 1→3 slots and holds keys, valuables, consumables and quest items, but no weapons or armour.
  - Sanctuary:
    - Vault: 60→100→150→220 slots
    - Ward Shrine: Safe Pocket 1→3 slots
    - Armory Bench: better gold scrap return
    - Trade Post: listing slots and lower tax
    - Apothecary: consumable discounts
    - Scout Roost: passive scavengers
  - The extraction charge is heard up to 180 m.
  - Extraction portals are never on the map.
- Text contrast is at least 4.5:1. Labels are at least 12 px at 1280×720. Touch targets are at least 44 px.
- Vanilla HTML/CSS/JS, no build step. Fonts may come from Google Fonts in the prototype.
