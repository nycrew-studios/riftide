# Riftide in-raid HUD, Riftcut Ledger (round 3): design notes

Entry: `riftcut/hud/index.html`, with `hud.css` (styles), `hud.data.js` (sample data) and `hud.js` (behaviour). Vanilla, no build. Loads `../shared/riftcut.css` and the kit fonts. Page-only rules use `.hud-*` / `--hud-*`. Nothing outside `riftcut/hud/` was edited.

## What changed vs painted (round 2)

**UX is unchanged.** It keeps:

- the same nine steps and the same URL params (`?step=…`, `?vp=small|touch`, `?map=citadel`);
- the presenter rail, Prev / Replay / Next, and keys 1–9 and ← →;
- the same game controls and world-marker anchors on the real `raid-clean-*` frames;
- the same stage scaling;
- the same refusal copy rules and the same cross-links. The satchel links now add `&view=pack`.

**The visual language is new:**

| Part | Round 2 (painted) | Round 3 (Riftcut) |
|---|---|---|
| Kit bar | Bronze painted plates, ember burst | `.rc-ability` cut octagons with the round-2 skill art, facet keycaps (LMB/RMB use `--mouse`), conic `--cd` and big seconds. A brass rim (`.is-ready`) appears when ready, plus `.is-burst` when a cooldown ends. Refusal uses `.is-refused` (coral line and shake). |
| Belt | `.pk-slot` | Exactly 4 `.rc-tile--dark` tiles, keys 1–4 hanging below, tier pip, stack count, and a radial amber drinking fill. |
| Self | Painted medallion, emerald HP | `.rc-medallion--self`, a `.rc-bar--hp.rc-bar--seg.rc-bar--lg` (10 segments of 100 HP, a tick at 35 %, emerald striped heal ghost, pale damage trail) and an amber stamina bar. `.is-low` and the coral vignette heartbeat start under 35 %. |
| Squad / enemies | Painted frames | `.rc-medallion--ally` and `.rc-bar--ally`. Status uses `.rc-tag--emerald`. Nameplates are a hex (ally) or diamond (enemy) glyph, a name in display caps, and `.rc-bar--ally` / `--enemy`. |
| Timer, haul | Quiet panel | `.rc-plate`, with brass haul numerals and the drawn `.rc-coin`. |
| Minimap | Quiet panel | Obsidian `.rc-panel--solid`, ink-outlined rooms, dashed unexplored rooms, emerald hex squad, amber player arrow, diamond pings. **Extraction is never drawn.** |
| First-raid brief | Slate card | A small folded **paper** `.rc-ledger` ("Field orders") with keycaps. It folds to a paper corner tab, and the deploy veil's ledger "folds" into it (`hud-fold`). |
| Deploy veil | Brush title | The one saturated plane: `.rc-banner--teal` with the map name over a scrim of 0.92 to 0.97, a 12-facet countdown ring, and the brief as one five-column ledger sheet. Primary `.rc-btn` "Drop now" (Space). |
| Extraction | Painted ring | Rift-teal strip (`.rc-panel--rift` + `.rc-bar--teal`): "Loud: heard up to 180 m away". The 3 m group circle and beacon are faceted 12-gons. The channel is `.rc-ring--extract`. |
| Rings | `.pk-ring` variants | `.rc-ring`: `--extract` teal, `--revive` emerald, `--danger` coral (bleed-out), drink = amber (page modifier). Interrupt = coral and shake. |
| Moments | Raised panels | **Extracted**: teal banner on an obsidian card over the `settle_extracted` painting, with plate stats and `.rc-row--ok` item rows (paper tiles and Extracted seals). **Fallen**: coral banner, `.rc-panel--danger` killer card, `.rc-bar--enemy` damage sources, lost rows (`--short`), and a kept row (`--maxed`) with a struck-through Extracted tag. **Downed**: coral `.rc-panel--danger` (no banner, so the moments keep the only saturated plane). |
| Refusals | Compact painted toast | `.rc-toast--refusal`, pinned above the control (to the left on the touch arc). |
| Hints | Secondary buttons | `.rc-prompts` / `.rc-prompt` + `.rc-key`: **G Ping**, **Tab Satchel**. The world F prompt is an `.rc-plate` with a teal verb. |
| Ping wheel | Painted octagon | Faceted ink-outlined octagon (eight shaded facets) with `.rc-btn--sm` choices. Glyph colour = kind; the highlighted choice gets a brass line. |
| Presenter | Monospace chrome | Plain, in Barlow Semi Condensed. |

## Layout bugs found in screenshots and fixed

1. **1280×720:** the open brief ran into the player frame. At 1280 the keycaps and title now share a line and the kicker is hidden.
2. **Unsized SVG icons:** icons outside `.hud` (veil Listen tag, refusal toast, downed buttons) had no size and rendered hundreds of px wide. Fixed with a zero-specificity default (`:where(.stage svg)` = 18 px).
3. **Deploy veil kit keycaps:** they wrapped onto a second line. The first column is now 1.35fr.
4. **Cooling ability plates:** they lost their silhouette on the dark frame (the ink line is invisible on near-black). While cooling, plates now get a steel line `#3a4460`.
5. **Touch Fallen card:** it overflowed and hid Continue. It is compacted, and Continue is pinned top-right of the card.
6. **Touch deploy brief:** it showed titles only. It now shows the 12 px text; keycaps stay hidden on touch.
7. **Touch enemy nameplate:** the Drowned Thrall plate sat under the player frame and read as HUD. It is skipped on touch.
8. **Touch Extracted rows:** the seal covered the 36 px tile art. Seals and lives are hidden on touch rows.

## Kit gaps (for riftcut.css v2)

1. **`.rc-ring` clips its own children** (`clip-path` on the root). A label can't hang outside the ring, and a drop shadow on the ring itself is clipped. The page wraps it in `.hud-ringpin` (shadow, and a tag above). Suggest moving the clip to `::before`/`::after`.
2. **No drink/amber ring variant.** The page adds `.hud-ring--drink`. No interrupted state either: the page uses `.is-interrupted`.
3. **`.rc-bar` has no damage trail.** The page adds `.hud-bar__trail` (`--t`). The kit ghost is white stripes; the page recolours the HP heal ghost emerald, as the art direction asks.
4. **No progress fill for a tile.** The page adds `.hud-slot-fill` (conic `--fill`, clipped to `--rc-poly-in`).
5. **No enemy medallion.** The page adds `.hud-medallion--enemy` (coral ring).
6. **Compact single-line toast.** The page shrinks `.rc-toast` inside `.hud-refusal`. Suggest `.rc-toast--compact`.
7. **Cooling ability line.** An ink line disappears on a dark world frame. Suggest `.rc-ability.is-cooling` with a steel line.
8. **Kit SVG sizing.** Kit components with icon slots (`.rc-btn`, `.rc-tag`) don't size child SVGs. Suggest a default `svg { width: 1.1em; height: 1.1em }` inside them.
9. KIT_NOTES lists `riftcut/shared/kit.html`, but the file does not exist.

## Deviations and notes

- **`?bare=1`** hides the presenter bar, so screenshots show the stage at native size. `?touch` is accepted as an alias for `?vp=touch`.
- **Space** on the deploy veil triggers Drop now (the keycap is shown on the button).
- **`hud.data.js`:** the brief asked for three files. A fourth (`hud.data.js`, 64 lines) holds the sample data so `hud.js` stays near the 600-line rule (610). `hud.css` is 512 lines; `index.html` is about 290.
- **Ready plates are brass-rimmed all the time** (not only during the burst), so ready vs cooling reads at a glance. LMB is always ready.
- **Known overlap:** on Citadel Grounds at 1280, the chest's F prompt sits partly under the open brief until the brief folds (9 s). This is the same as round 2.
- **Screenshot set** (`docs/ui-open-design/proposed/riftcut-d1-hud-*`): play 1920/1280/touch, deploy 1920/touch, refusal 1280, downed 1920/touch, extract 1920 (group channel), extracted 1920 (success card), fallen 1920/touch, ping, drink and attack 1920.
