# Riftide UI art direction, round 3: "Riftcut Ledger", design 2

Pablo on round 2 (painted rift-ink): *"closer but not quite there… I want it to be more unique. Similar to the UI elements of Hades."* The reference he sent is a Hades II menu (a list of rituals with a parchment description pane, ingredient cost cards and a controller-prompt footer).

Round 2's problem was not the palette, it was the **timidity**: every surface was the same dark slate card with a thin bronze hairline, so nothing led the eye and it read as generic dark fantasy. This round takes the *principles* that make Supergiant's menus work and rebuilds Riftide's UI on its own motifs.

> **Design 2 (this folder)** keeps every component, colour, type and motion choice of design 1 (`../riftcut-d1/`) and changes three things, on Pablo's direction:
> 1. **The flow follows the current game; the placement does not.** The hub keeps the game's top tab bar (Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings) and the Dive sequence *party up → select the map → dive*. Where things sit on screen stays design 1's (Pablo: the current game is not well laid out). In a raid the middle of the screen stays clear; the inventory sits on the left and right.
> 2. **No centre-screen action circles.** Downed, being revived, reviving, drinking, searching and extracting all show in the **action bar** just above the kit bar (`.rc-action`), so the player's view stays clear.
> 3. **No guild.** The fiction is the end of the world: ruptures spew monsters, raiders go in, clear them, close or stabilise the ruptures, and get out. The hub is the **Sanctuary**.
>
> **Status: decided (Pablo, 2026-12-11).** One last change, for raids only: raid chrome is smaller and see-through (`.rc-raid`), and turns solid while you point at it. Hub screens are unchanged. Build plan: [`docs/ui-riftcut-port-plan.md`](../../../ui-riftcut-port-plan.md).

## 1. Why the reference works (transferable principles)

| # | Principle | What it does in the reference | Why it works |
|---|---|---|---|
| P1 | **One saturated colour plane anchors each screen** | A big mint header ribbon at top-left, with the screen title in small caps on it, and a second ribbon streak flying off its end. | The eye lands there first, so you always know *where you are*. Saturation is spent in one place, so the dark body stays calm. |
| P2 | **Thick, confident ink outlines** | Every panel, row, tile and card has a near-black 2–4 px outline, like the character art. | UI and illustration share one line weight, so the menu looks drawn by the same hand as the world. Outlines also separate shapes without needing borders in colour. |
| P3 | **Value contrast does the hierarchy** | Dark translucent list rows on the left; a **light parchment pane** for the description. | Reading text lives on the lightest surface (dark-on-light, very legible); browsing lives on dark. You never wonder where to read. |
| P4 | **Icons sit on light tiles** | Each row starts with a pale card holding an illustrated icon. Ingredient costs are pale cards too. | Painted icons are full-colour illustrations; a pale mat makes them pop like book illustrations instead of sinking into a dark slot. |
| P5 | **State is a title colour, not a label** | Row titles are teal when affordable, red when not. Small badges (+ / arrow) sit on the icon corner. | One glance at the list tells you what you can do. No "LOCKED" text clutter. |
| P6 | **Chunky, slightly irregular shapes** | Rows have a cut end, the pane has a curled edge, ribbons have torn ends. Nothing is a perfect rounded rectangle. | Reads as hand-made craft, not a web app. Each irregularity is *one* gesture per shape, not noise. |
| P7 | **Costs are concrete objects** | A strip of cost cards: name, picture, big number needed, small "have ×N" under it. | Resource cost is tangible and scannable; the shortfall is obvious. |
| P8 | **The scene stays visible** | The menu takes ~45 % of the screen; the lush illustrated scene (the cauldron and its room) fills the rest, with props framing the edges. | You never leave the world. The menu is a thing *in* the place, not a page over it. |
| P9 | **Controller-prompt footer** | Bottom row: glyph + verb in coloured small caps, paging on the left, actions on the right. | Every action is discoverable without a tooltip; verbs are specific ("Incant", not "OK"). |
| P10 | **Two typefaces, both with character** | Wide small-caps display for titles; a plain humanist sans for body; italic for flavour text in a muted hue. | Character in headings, legibility in body, flavour clearly separated from rules. |

### What *not* to take

- No torn-paper ribbon ends, scroll curls, mint/green header ribbon, purple-and-green underworld palette.
- No Greek keys, laurels, meanders, columns as ornaments, witchcraft/cauldron iconography.
- Not its fonts, its button glyphs, its names ("Incantations", "Forget-Me-Not" etc.), its exact layout proportions, or its specific colours.
- Not its density of hand-painted props around the frame: we don't have that art, and we don't fake it. Our scenery is the real Sanctuary and raid art.

## 2. Riftide's own flavour: "Riftcut Ledger"

Riftide's world is **ending**. **Ruptures** have torn reality open and keep spitting out monsters (the Rupture Revenants). Raiders dive in from the **Sanctuary** on the fracture's rim to clear the monsters, close or stabilise the ruptures, take out what they can carry, and get out through an Extraction Rift before it collapses. Rift light is teal and leaks through faceted cracks; Rupture is coral. The world is **low-poly**: everything is cut from flat facets. Raiders keep **field ledgers**: survey sheets of each rupture, what it cost and what came back out.

So the UI is **"cut from the rift, written up in the field ledger"**:

- **Chrome is faceted**, as if cut from the same low-poly stone as the world. Where the reference tears paper, Riftide *fractures crystal*.
- **Reading surfaces are field-ledger paper** with a faint survey grid: the raider's own notes on a rupture.
- **Energy is a crack, not a glow.** Teal light shows through a jagged seam; danger is a coral seam.

### Signature motifs (ours)

| Motif | Replaces (reference) | Description |
|---|---|---|
| **Shard banner** `.rc-banner` | Torn mint ribbon | A saturated **Ward Cobalt** plane with a 3 px ink outline and a hard offset ink shadow. The left end has a notch; the **right end fractures** into a faceted zig-zag break, with two or three **detached shards** trailing off it. A teal **rift seam** glows along its lower edge. Title in condensed caps. In the raid, banners are **Rift Teal**; for danger, **Rupture Coral**. |
| **Rift seam** `.rc-seam` | Ribbon streak / divider | A jagged, glowing crack line (teal; coral for danger). Used under banners, as the selection marker on rows, and as dividers. One per surface at most. |
| **Ledger pane** `.rc-ledger` | Parchment scroll | Warm field-ledger paper with a faint survey grid (map squares), a **faceted dog-ear** cut on one corner and a brass **survey stamp** (hex) for the item/station glyph. Rules text is dark ink; flavour text is an italic serif in slate-indigo. |
| **Plate tile** `.rc-tile` | Pale icon card | A pale ledger-paper plate with **cut (octagonal) corners** and low-poly facet shading on the corners, ink outline, and the illustrated icon on top. Rarity: a coloured facet band along the bottom edge plus the SPEC-0011 shape pip (● ▲ ◆ ⬢ ★). |
| **Ledger row** `.rc-row` | Dark list row | Translucent obsidian, ink outline, its right end cut on a slant. Title in condensed caps, **coloured by state**. Selected: lifts, gains a cobalt-hi rim and a teal seam on its left edge, and its tile pops. |
| **Cost chit** `.rc-cost` | Ingredient card | A small ledger-paper chit: resource name, icon, big required number, "have N" underneath. Short → number turns coral and the chit gets a coral corner cut. |
| **Facet keycap** `.rc-key` | Controller glyph | A dark faceted hexagonal keycap with a brass rim and an ink outline. Shows keyboard keys (`Esc`, `E`, `Tab`) or pad buttons; on touch the prompt is a 44 px button. |
| **Prompt footer** `.rc-prompts` | Prompt footer | Paging on the left, verbs on the right, condensed caps in state colours. Verbs are specific: *Build*, *Upgrade*, *Accept contract*, *Dive*, *Take all*. |

### Palette usage

Values come from the mood board, pushed for saturation where they are a *plane* (banners) and kept as-is for accents.

| Role | Token | Hex | Where |
|---|---|---|---|
| Ink (outlines, hard shadows) | `--rc-ink` | `#0c0a12` | Every outline, 3 px on big shapes, 2 px on small |
| Obsidian rows | `--rc-row` | `#141824` @ 90 % | Lists, HUD plates, dark cards |
| Obsidian raised | `--rc-row-hi` | `#1f2638` | Hover / selected rows |
| **Ward Cobalt** (hub banner, primary chrome) | `--rc-cobalt` | `#3350d8`, hi `#6d86ff`, deep `#1b2a86` | Banners, current tab, selected rim. Derived from Arcane Indigo `#7d8eff`, saturated. Chosen because it is the complement of the warm Sanctuary art and of the in-world crimson banners, so the UI reads *on* the scene, not *in* it. |
| **Rift Teal** (raid banner, available, extract) | `--rc-teal` | `#2ad1c6`, hi `#8ff4ea`, deep `#0d6f6b` | Seams, "you can do this" titles, Extracted, raid banners |
| **Rupture Coral** (danger, short, enemy, refusal) | `--rc-coral` | `#ff745c`, deep `#b8372a` | "Can't afford", refusals, enemies, Fallen |
| **Relic Brass** (hardware, numbers on dark) | `--rc-brass` | `#e6b45a`, deep `#8a6223` | Keycap rims, gold numbers, maxed titles, stamps |
| **Ledger paper** (reading + tiles) | `--rc-paper` | `#efe2c4`, shade `#dccaa0`, edge `#b6965c` | Ledger panes, plate tiles, cost chits |
| Ink on paper | `--rc-on-paper` | `#231b2a` | Body text on paper (13.0:1) |
| Flavour on paper | `--rc-flavour` | `#4e4a78` | Italic flavour text on paper (6.3:1) |
| Emerald (ally, heal) | `--rc-emerald` | `#4ec28c` | Allies, heal ghosts, squad |
| Amber torch (self, the one primary action) | `--rc-amber` | `#f3af65` | Dive, Take all, your marker |

Rules:
1. **One saturated plane per screen** (the banner). Everything else is obsidian or paper.
2. **Reading = paper, browsing = obsidian.** Long text never sits on obsidian.
3. **State = colour of the title**, backed by a glyph for colour-blind players (✦ new, ▲ upgrade, lock, ✕ short).
4. **Coral means danger or "you can't"**, nothing else. Cobalt is never used for danger.

### Type

| Role | Face | Why |
|---|---|---|
| Display (banners, titles, row titles, verbs, big numbers) | **Big Shoulders Display** 700–900, caps, tracked +0.04em | Condensed and chiselled, its flat terminals look cut from the same facets as the world. Not a fantasy serif, which was the "generic" in round 2. |
| UI / body | **Barlow** 400–700 (Barlow Semi Condensed for dense labels) | Sturdy, slightly technical, very legible at 13–16 px; pairs with the condensed display. |
| Flavour | **Spectral** italic 400 | A ledger hand; only on paper, only for lore lines. |
| Numbers | Big Shoulders Display for big values, Barlow `tnum` for small ones | Chunky numerals for costs and timers. |

Floor: 12 px, nothing smaller. Display caps never below 14 px.

### Shape language

- **Cut corners, not rounded ones.** Panels are octagons with one bigger cut (the "dog-ear") on the top-right; rows have a slanted right end; tiles cut all four corners.
- **Facet shading**: each cut corner has a lighter or darker triangle, as if lit from top-left. This is the low-poly bevel, drawn with gradients, no textures.
- **Hard ink drop shadow** (`4px 5px 0 ink`) under banners, panes and tiles; nothing floats on blurry glows except rift light.
- **Fractures only at ends**: banners and the HUD objective plate break on one end; the body stays clean. One gesture per shape.

### Scenery

- **Hub**: the real Sanctuary painting, **un-blurred and vivid**, with a vignette only behind the UI side. The UI takes ≤ 55 % width on list+pane screens so the hall shows (P8).
- **Settlement**: the Extracted / Fallen paintings, full bleed.
- **Raid**: the real in-engine frames, HUD at the edges only. Raid chrome uses the teal banner colour and obsidian plates; paper appears only in the satchel/loot detail pane and tooltips.

### Motion

- Banner **slams in** from the left (220 ms, overshoot), shards settle 60 ms later.
- Selection: row slides 6 px right, seam draws down (150 ms).
- Ledger pane text **cross-fades** on selection change (120 ms).
- Cost chit shakes once (coral) on a refused purchase.
- Respect `prefers-reduced-motion`: no slides, just fades.

## 3. Flow and placement (design 2)

| Surface | Flow (kept from the current game) | Placement |
|---|---|---|
| Hub shell | A top tab bar you move through: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings. | `.rc-topnav` with `.rc-tab--nav` (current = paper). One shard banner per tab as the page title. Content placement is design 1's. |
| Dive tab | Party up → select the map → dive. One amber Dive at the end. | Design 1's list + ledger strengths, the Sanctuary scene visible. |
| Class tab | Hero roster, Class Mastery 1 → 20 with the GDD §6.1 unlock track, and the hero's skins: equip an owned one; locked ones say how to get them (Store, Class Lv 20 mastery, season prestige). | Design 1's list + ledger; the skins sit under the list as portrait tiles washed in each skin's palette. No passive tree on screen. |
| Store tab | GDD §8.2 Cosmetic Shop: hero skins, weapon skins, VFX packs. Cosmetic only; mastery and prestige skins are never sold. | The Merchants/Market pattern: list + paper ledger with a hero preview + price chit + prompt footer. The price is a placeholder (the GDD sets none), never gold. |
| Vault & Kit tab | A hub tab, reached from the bar. | Design 1's vault grid + kit column + docked ledger, under the nav. |
| Raid HUD | Unchanged flow. | Design 1's edges-only layout. **Every in-progress action** (drinking, searching, reviving, being revived, downed, extraction charge and channel) is in `.rc-action` directly above the kit bar. No centre-screen rings. |
| Loot / satchel | Unchanged flow. | Side panels as in design 1 (coffer left, satchel right); the middle stays clear; search progress in the action bar. |
