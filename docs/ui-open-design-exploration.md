# UI exploration with Open Design (2026-12-11)

**Goal:** see what Open Design (OD), driven through its MCP tools, produces for Riftide's weakest screens, compare it with today's UI, and pick what to port first. No production UI code changed in this exploration. Combat (Haran) and gameplay feel ([PR #39](https://github.com/nycrew-studios/riftide/pull/39)) are separate, but the HUD work here is shaped by that review's backlog items #4, #6, #7, #10, #13 and #14.

**Result in one line:** OD produced three linked, clickable prototypes in about 15 minutes each. They are clearly better than today's screens on hierarchy, item tiles and in-raid feedback. They also drifted from the GDD in places and didn't agree on a rarity language. The parts worth porting first are the foundations (tokens and rarity, the item tile, the kit bar and belt, the deploy veil), written up as SPEC-0011 to SPEC-0014.

**Round 2 (painted rift-ink).** Pablo asked for the UI to match the game's low-poly, painted 2.5D look. OD built a shared painted kit first, then repainted all three flows on top of it, keeping the v1 layouts and UX. That painted look is now the recommended direction; see [§6](#6-round-2-painted-rift-ink).

## 1. How it was run

| Step | What happened |
|---|---|
| Brief | `collect_brief` (product prototype). Pablo picked **cross-platform · connected flows · exploratory concept**. The first runs started on "one core flow". Pablo switched to connected flows mid-run, so those runs were cancelled and restarted. |
| Agents and skills | 14 local agent CLIs were available. OpenDesign Cloud was not (`amr-runtime-unavailable`). All runs used **Claude Code (Opus)** with the `frontend-design` + `redesign-existing-projects` skills. 169 skills and 478 plugins are installed. The closest game-specific one, `design-system-fantasy`, was not used, so the output would follow Riftide's own style bible. |
| Project | `riftide-ui-exploration`, on disk at `~/.local/share/open-design/projects/riftide-ui-exploration`. Seeded with: the real game art (`web/public/ui`); 8 screenshots of today's UI; a shared brief built from the GDD, the style bible and the feel review ([BRIEF.md](ui-open-design/prototype/BRIEF.md)); and a seed `shared/tokens.css` so the three parallel runs would share a palette. |
| Runs | Three parallel runs, one per surface, each told to write only to its own folder and to link to the other two: **Lobby → Deploy → Raid HUD → Loot/Pack → Extract or Death → Settlement → Lobby**. Each run took 14–16 min and wrote one self-contained HTML file (100–113 KB) plus `DESIGN_NOTES.md`. |

**Preview links.** These only work while OD runs locally (`open-design --port 7456 --no-open`):

- Flow launcher: <http://127.0.0.1:7456/api/projects/riftide-ui-exploration/raw/index.html>
- Lobby: `…/raw/lobby/index.html` (`?step=hero|loadout|map|dive|settlement|contracts|sanctuary|market`, `&result=extracted|fallen`)
- Raid HUD: `…/raw/hud/index.html?step=deploy` (`deploy|play|refusal|attack|drink|ping|downed|extract|fallen`, `&vp=small|touch`)
- Inventory: `…/raw/inventory/index.html?from=hud` (`&view=pack`, `?from=lobby` for Vault & Kit, `&device=touch`)

**Repo snapshot.** A copy is checked in at [docs/ui-open-design/prototype/](ui-open-design/prototype/index.html), so reviewers don't need OD. Open `index.html` in a browser; `assets/` is a symlink to `web/public/ui`. Each flow's design notes sit next to it: [hud](ui-open-design/prototype/hud/DESIGN_NOTES.md), [lobby](ui-open-design/prototype/lobby/DESIGN_NOTES.md), [inventory](ui-open-design/prototype/inventory/DESIGN_NOTES.md).

Screenshots: today's UI in [ui-open-design/current/](ui-open-design/current/) (headless Chromium against `npm run dev`); OD's in [ui-open-design/proposed/](ui-open-design/proposed/).

## 2. Comparison by surface

### 2.1 In-raid HUD

| Today | Open Design |
|---|---|
| ![](ui-open-design/current/03-raid-hud-early-1920.jpg) | ![](ui-open-design/proposed/hud-play-1920.jpg) |
| ![](ui-open-design/current/04-raid-hud-after-brief-1920.jpg) | ![](ui-open-design/proposed/hud-deploy-1920.jpg) |

| Topic | Today | OD proposal | Verdict |
|---|---|---|---|
| Play space | First Raid Brief + mode banner stacked top-centre for 60 s; "Rift N · 35m · SEALED" labels float over the world | Edges only. The brief lives on a deploy veil, then folds into a collapsible top-left card. The Rift labels are gone (GDD §7.2 says no markers). | **Port** (SPEC-0014) |
| Kit bar | Q W E R + 5 consumables; ability names under the icons | LMB (chain pips) · RMB · Shift · Q · E · R, keycaps, cooldown seconds; **4** belt slots | **Port** (SPEC-0013). The client's `CONSUMABLE_BELT_SIZE = 5` disagrees with `kBeltSlots = 4`. |
| Refusals | Silent, or one generic banner | Slot flashes and shakes, with a specific reason above it ([refusal](ui-open-design/proposed/hud-refusal-1920.jpg)) | **Port** (SPEC-0013, shares its reason table with SPEC-0004) |
| Heal over time | HP jumps | Belt radial fill → teal ghost segment on the HP bar → "+350 · 2.3 s" regen chip ([drink](ui-open-design/proposed/hud-drink-1920.jpg)) | Matches SPEC-0002's feel matrix. Port with SPEC-0002. |
| Damage direction / low HP | Vignette only | Edge arrow with attacker name and distance; red heartbeat border plus a "Critical" tag under 35 % ([attack](ui-open-design/proposed/hud-attack-1920.jpg)) | Good reference for SPEC-0006 |
| Downed / revive | Text percentage | One shared **ChannelRing** (the reviver's name, seconds left, interrupt reason), plus a Downed panel with Call for help (C) and hold-to-give-up (X) ([downed](ui-open-design/proposed/hud-downed-1920.jpg)) | Good reference for SPEC-0001 / 0003 |
| Death recap | None | Killer card, damage by source, lost vs kept in the Safe Pocket ([fallen](ui-open-design/proposed/hud-fallen-1920.jpg)) | Strong. Good reference for SPEC-0009 |
| Top-right chips | SLAIN/RIVALS/HAUL/TIME plus MOBA/FOW/CAM/GEAR/MENU buttons at equal weight | Only time left and haul; the dev toggles are removed | Agree, but the dev toggles need a new home (pause menu or F3) |
| Touch 844×390 | Desktop bar shrunk and clipped ([today](ui-open-design/current/07-raid-844x390.jpg)) | Stick, thumb-arc abilities, 44 px belt, Pack/Ping buttons ([touch](ui-open-design/proposed/hud-play-touch.jpg)) | Direction is right. The arc buttons lost their keycap/role labels. |

### 2.2 Guildhall lobby and settlement

| Today | Open Design |
|---|---|
| ![](ui-open-design/current/01-guildhall-dive-1920.jpg) | ![](ui-open-design/proposed/lobby-loadout-1920.jpg) |

| Topic | Today | OD proposal | Verdict |
|---|---|---|---|
| Navigation | 7 identical small pills | Named left rail (Dive, Vault & Kit, Contracts, Sanctuary, Market, Merchants) with badges | Port later (lobby layout spec) |
| Layout | Five floating cards around the hero | One "war table": hero → loadout readiness → expedition → DIVE | Port later |
| Primary action | "Dive · Sunken Vault" **and** "Quick Dive" | One **DIVE**, with map, queue and fill as its sub-label | Port with SPEC-0014 or the lobby spec |
| Readiness | Gear score / gold at risk in a side card; lives hidden | Readiness checklist ("Boots: 1 life left — shatters to gold if you fall"), lives on every slot, gold at risk | Strong idea, cheap to port |
| Settlement | None in the hub | Extracted / Fallen screens: kept vs lost, lives lost per gear piece, partial XP, contract ticks ([fallen](ui-open-design/proposed/lobby-settle-fall-1920.jpg)) | Port after the HUD recap |
| Sanctuary | Tab | Six station cards with tier pips and Upgrade costs ([sanctuary](ui-open-design/proposed/lobby-sanctuary-1920.jpg)) | Layout good, **content wrong** (see §3) |

### 2.3 Inventory and loot

| Today | Open Design |
|---|---|
| ![](ui-open-design/current/06-raid-loot-chest-1920.jpg) | ![](ui-open-design/proposed/inv-chest-1920.jpg) |
| ![](ui-open-design/current/02-hub-inventory-1920.jpg) | ![](ui-open-design/proposed/inv-vault-1920.jpg) |
| ![](ui-open-design/current/07-raid-844x390.jpg) | ![](ui-open-design/proposed/inv-chest-touch.jpg) |

| Topic | Today | OD proposal | Verdict |
|---|---|---|---|
| Item tile | Glyph text ("WPN", "LOOT", "×RNG") drawn over the art; names truncated; "T1" tag | One **ItemSlot**: no text on the art, tier pip ●▲◆⬢★, Extracted rosette, lives diamonds, count; the full name in a compare card or a row variant | **Port first** (SPEC-0012) |
| Layout mid-raid | Wide centre modal with dead space; container, gear and pack all at equal weight | Two edge panels (coffer list on the left, satchel on the right); about 45 % of the centre stays the live world, plus a "Footsteps · north-east, close" threat chip | Port next (loot-drawer layout spec) |
| Loadout labels | WEAPON/HEAD/BODY/HANDS/FEET | Class weapon (large) + Helmet, Chest-piece, Gloves, Boots | **Port** (SPEC-0012) |
| Safe Pocket | A "SAFE 0" cell mixed into the pack grid | Its own block: 1 open slot + 2 locked behind Ward Shrine II/III, with an explanation | Port with the layout spec |
| Weight | Big unstyled "CARRY 13.1kg / 30.0kg" | Mono readout plus Light/Medium/Heavy/Over band bar; Take All warns inline with "Take what fits" | Port with the layout spec |
| Touch | Two giant icons | Coffer as rows; satchel tabs (Gear / Belt & pocket / Pack); long-press compare sheet | Port with the layout spec |

## 3. Where Open Design got it wrong

These need fixing before anything is ported. Each spec already accounts for them.

1. **GDD drift. OD invented rules that read as plausible.**
   - **Sanctuary:** Armory Bench "restore 1 life on T1–T2 gear" (GDD §6.2: better scrap return); Vault "240 → 300 slots" (GDD: 60 → 100 → 150 → 220); Apothecary "sells Stims and Smoke" (GDD: discounts, and everything is unlocked at Level 1); Scout Roost "see the Rift Storm path early" (GDD: passive scavengers).
   - **Safe Pocket:** "Keys and valuables only" (GDD §4.1: also quest items and consumables).
   - **Extraction charge:** "rivals within 40 m can hear it" (GDD §7.2: falls off to silence at 180 m).
   - Each design-notes file lists its sample data, but none of them flagged these rule changes.
2. **Three rarity languages.** Despite the shared token file: the HUD uses a dot count, the lobby uses diamond pips plus frame silhouettes, and the inventory uses ●▲◆⬢★. The lobby's diamond tier pips also collide with the diamond durability-lives pips. → SPEC-0011 picks the inventory's set.
3. **Layout bugs nobody checked** (the inventory run said outright it never opened a browser):
   - The lobby at 1280×720 overlaps the selected hero card with the "Choose your delver" heading ([1280](ui-open-design/proposed/lobby-hero-1280.jpg)) and still truncates gear names ("Charter gr…").
   - The HUD's 1920 stage is clipped at the bottom by the presenter bar.
   - The deploy veil is translucent, so room outlines run through the brief text.
4. **Art gaps it papered over.** There are no icons for Vision Flare, Smoke Vial, Stim or the LMB light chain. The inventory reused `crate.webp` for flares; the HUD left belt slots 2–4 empty. These need asset-pipeline entries before the belt can look finished.
5. **Fonts from a CDN.** Every flow loads Cormorant SC, Alegreya Sans and JetBrains Mono from Google Fonts. The game must self-host them (SPEC-0011).

## 4. Proposal: what to port first

Port the shared foundations first, then the screens built on them. Each row is one spec, per the spec-first rule. The numbers start at 0011 because PR #39 reserves 0003–0010 for its feel backlog.

| Order | Spec | Why now | Size |
|---|---|---|---|
| 1 | [SPEC-0011 — UI tokens, type scale & rarity language](specs/0011-ui-tokens-and-rarity-language.md) | Everything else depends on it. It also fixes the "three rarity languages" problem before it reaches the code. | S |
| 2 | [SPEC-0012 — ItemSlot, one item tile everywhere](specs/0012-item-slot-component.md) | Fixes the most visible bug (text over art, truncation, HANDS/FEET) on every screen at once. | M |
| 3 | [SPEC-0013 — Kit bar & 4-slot Tactical Belt](specs/0013-kit-bar-and-tactical-belt.md) | Brings the client belt to `kBeltSlots = 4`, shows the GDD kit, and gives SPEC-0002 (drink) and SPEC-0004 (refusals) a place to render. | M |
| 4 | [SPEC-0014 — Deploy veil & First Raid Brief](specs/0014-deploy-veil-and-raid-brief.md) | Feel-review backlog #13. Clears the top centre and teaches revive and extraction-by-sound. | S–M |

**Next, once those land.** These have no specs yet; each needs its own:

- **Loot drawer layout:** the two edge panels, the separate Safe Pocket block, the Take All guard, and the touch tabs.
- **Lobby war table:** the left rail, one DIVE, the readiness checklist.
- **Settlement screens.**

The HUD's ChannelRing, ping wheel, edge arrows and death recap are the presentation halves of SPEC-0003, 0005, 0006 and 0009 from the feel review. Use OD's HUD prototype as the visual reference when those specs are written, rather than writing parallel UI specs.

## 5. Is Open Design worth using again?

**Worth it for:**
- Exploring several surfaces in parallel.
- Getting a linked, clickable flow quickly that Pablo and Haran can react to.
- Producing component lists and token tables that map well onto the plain-TypeScript DOM UI.

The output is better than a moodboard because it is interactive and covers touch.

**Watch out for:**
1. **It invents rules.** Give it the GDD numbers and check its output against them.
2. **Parallel runs drift.** Seed shared tokens *and* shared component rules (rarity shape, lives pips).
3. **It doesn't render its own work.** Screenshot every viewport before trusting it.
4. **Runs can stop early.** The first attempt ended after writing a plan instead of files, and OD's strategy layer resumed it automatically.

Next time, ask for one shared `components.css` run first, then the surfaces.

## 6. Round 2: painted rift-ink

**Ask (Pablo):** "focus on our low-poly 2.5D style … reflect more of our current art style … think of painted Hades style". Follow-up: "remove that weird midnight painted colour from the background of things … make it just be something more solid".

### How it was run

1. **Art reference.**
   - Clean in-engine frames with the HUD hidden: Sunken Vault, Citadel Grounds and the chest room, at 1920 and 844. These are now in [prototype/context/style/](ui-open-design/prototype/context/style/).
   - The live Guildhall and the asset mood board.
   - A written direction, [ART_STYLE.md](ui-open-design/prototype/painted/ART_STYLE.md), covering:
     - **Palette:** the mood board's Obsidian Slate, Tarnished Bronze, Rupture Coral, Huntress Emerald and Arcane Indigo.
     - **Frames:** chamfered and drawn only in CSS/SVG, with an ink outline plus rim light.
     - **Shapes:** faceted, echoing the low-poly world (hex medallions, angled bars, a 12-sided bronze ring).
     - **Type:** carved display type, with colour used only where something happens.
     - **Must-stay-true GDD facts.**
     - **Originality:** nothing borrowed from a specific game, so no Greek keys or laurels.
2. **One kit run first** (the lesson from round 1), producing [`painted/shared/paint.css`](ui-open-design/prototype/painted/shared/paint.css), the living style sheet [`kit.html`](ui-open-design/prototype/painted/shared/kit.html) and [`KIT_NOTES.md`](ui-open-design/prototype/painted/shared/KIT_NOTES.md), which is a stable class API.
   - **Components:** `.pk-panel`, `.pk-btn`, `.pk-frame--medallion`, `.pk-slot` (the SPEC-0012 anatomy), `.pk-ability`, `.pk-bar`, `.pk-ring`, `.pk-tag`/`.pk-pip`, `.pk-toast`, `.pk-tabs` and `.pk-rail-item`.
   - **How a frame is built:** each painted surface is one "facet". `::before` draws the ink outline and bronze frame clipped to a chamfered polygon, and `::after` draws the fill.
   - **Timing:** about 12 min.
3. **Three parallel restyles** into `painted/hud/`, `painted/lobby/` (plus the [painted launcher](ui-open-design/prototype/painted/index.html)) and `painted/inventory/`. Each one:
   - was built only from kit classes;
   - used the real in-engine frames as the backdrop for the HUD and the in-raid satchel;
   - was told to fix the round-1 bugs and GDD drift.

   Each took about 10 min.
4. **Pablo's "more solid" pass.** I made this one directly in `paint.css`, not through an OD run. The kit's fills had two feTurbulence layers on every panel, a warm noise "wash" and dark dry-brush streaks, which read as a cloudy midnight blotch. Both were removed from the facet fill. The radial-gradient fills became near-flat slate, coral and teal. The bronze frame, ink outline and bevel are kept.

### Before and after

| v1 (round 1) | Painted (round 2) |
|---|---|
| ![](ui-open-design/proposed/hud-play-1920.jpg) | ![](ui-open-design/proposed/painted-hud-play-1920.jpg) |
| ![](ui-open-design/proposed/lobby-loadout-1920.jpg) | ![](ui-open-design/proposed/painted-lobby-hero-1920.jpg) |
| ![](ui-open-design/proposed/inv-chest-1920.jpg) | ![](ui-open-design/proposed/painted-inv-hud-1920.jpg) |
| ![](ui-open-design/proposed/inv-vault-1920.jpg) | ![](ui-open-design/proposed/painted-inv-lobby-1920.jpg) |

More views:
- **Kit:** [kit sheet](ui-open-design/proposed/painted-kit.jpg).
- **HUD:** [deploy veil](ui-open-design/proposed/painted-hud-deploy-1920.jpg), [refusal at 1280](ui-open-design/proposed/painted-hud-refusal-1280.jpg), [downed](ui-open-design/proposed/painted-hud-downed-1920.jpg), [extract](ui-open-design/proposed/painted-hud-extract-1920.jpg), [HUD touch](ui-open-design/proposed/painted-hud-touch.jpg).
- **Lobby:** [loadout at 1280](ui-open-design/proposed/painted-lobby-loadout-1280.jpg), [Sanctuary](ui-open-design/proposed/painted-lobby-sanctuary-1920.jpg), [settlement](ui-open-design/proposed/painted-lobby-settlement-1920.jpg), [lobby touch](ui-open-design/proposed/painted-lobby-touch.jpg).
- **Inventory:** [satchel touch](ui-open-design/proposed/painted-inv-touch.jpg).
- **Launcher:** [launcher](ui-open-design/proposed/painted-launcher.jpg).

**Preview links (OD running locally):**
- Painted launcher: <http://127.0.0.1:7456/api/projects/riftide-ui-exploration/raw/painted/index.html>
- Kit: `…/raw/painted/shared/kit.html`
- The flows: `…/raw/painted/{hud,lobby,inventory}/index.html`, which take the same query params as v1. The lobby also accepts `?vp=1920|1280|touch`.

The repo snapshot is [prototype/painted/](ui-open-design/prototype/painted/index.html) and opens offline from `file://`.

### What round 2 fixed from §3

- **One rarity language.** All three flows use the kit's ●▲◆⬢★ pips and the same ItemSlot anatomy. The lives diamonds sit bottom-left, away from the tier pip.
- **GDD facts.**
  - Belt: exactly 4 slots everywhere.
  - Safe Pocket: 1 → 3 slots, holding keys, valuables, consumables and quest items, with no weapons or armour.
  - Vault: 60 → 100 → 150 → 220. Both the lobby and Vault & Kit now show Vault II, `/100`. The inventory run had used `/60`; I aligned it.
  - Extraction: heard up to 180 m.
  - Sanctuary: effects are written in GDD words, and any number the GDD lacks is tagged **Placeholder values** instead of being made up.
  - Minimap: no Rift markers on it.
- **Layout.**
  - The deploy veil scrim is ≥ 90 % opaque.
  - The HUD stage scales to the real viewport, so nothing is clipped.
  - Lobby gear rows wrap instead of truncating, and the hero art can no longer ride over its heading.
  - The lobby shell grid overflowed by 100 px at 1280×720 because the presenter bar set the column's min-content width. I fixed it with `grid-template-columns: minmax(0, 1fr)`.

### Still open

- **Fonts** still load from Google Fonts in the prototype (SPEC-0011 self-hosts them).
- **Art gaps** are unchanged: there's no art for Vision Flare, Smoke Vial or Stim, and no LMB chain icon. The lobby shows a line glyph for them, and the inventory reuses `crate.webp`.
- **Kit gaps** the inventory run found are listed in [inventory/DESIGN_NOTES.md](ui-open-design/prototype/painted/inventory/DESIGN_NOTES.md#kit-gaps-found). The ones that matter for porting:
  - `--pk-fill-extra` states collide; for example, a *new* item that is also *selected* loses its notch.
  - Chamfers don't scale with slot size.
  - There are no drag-over states.
  - There is no pinned-toast variant for "reason next to the slot".

  These go into SPEC-0012 and SPEC-0013 when they are picked up.
- **Touch lobby.** At 844×390 the three columns become a horizontal swipe deck, which is intentional. It still needs a real-device check that the swipe is discoverable.

### Effect on the port plan

The order in §4 stays the same. SPEC-0011 now also takes on the painted frame layer, with the `--pk-*` tokens, the facet recipe and solid fills, so that every later port gets the painted look for free.


## 7. Round 3: "Riftcut Ledger" (design 1)

Pablo on round 2: *"closer but not quite there… I want it to be more unique. Similar to the UI elements of Hades."* He attached a Hades II menu (a ritual list, a parchment description pane, ingredient cost cards, a controller-prompt footer).

Round 2's problem was timidity, not palette: every surface was the same dark slate card with a bronze hairline, so nothing led the eye. Round 3 takes the **principles** behind that reference and rebuilds the UI on Riftide's own motifs. The full write-up, including what we deliberately did *not* take, is [riftcut-d1/ART_DIRECTION.md](ui-open-design/prototype/riftcut-d1/ART_DIRECTION.md).

### Principles taken, made ours

| Principle (reference) | Riftide's version |
|---|---|
| One saturated header ribbon per screen, torn ends | **Shard banner**: Guild Cobalt plane (hub), Rift Teal (raid), Rupture Coral (Fallen). The right end **fractures like crystal** with trailing shards; a teal **rift crack** glows along its edge. |
| Thick ink outlines everywhere | 3 px ink on big shapes, 2 px on small, plus a hard offset ink shadow. Cut (faceted) corners with low-poly facet shading, never rounded. |
| Light parchment pane for reading vs dark list rows | **Guild ledger paper** with a faint survey grid, a folded dog-ear and a brass hex stamp. Rules in dark ink, lore in italic Spectral. |
| Illustrated icons on pale cards | **Plate tiles**: paper octagons; the real item art pops on them. Rarity = bottom facet band + SPEC-0011 shape pip. |
| Row title colour = state | Teal = you can, coral = you can't (with ✕ badge), brass = complete. |
| Ingredient cost cards | **Cost chits**: name, art, big number needed, "have N · short N". Shake + pinned refusal when short. |
| Scene visible around the menu | Guildhall painting **un-blurred**; veils only behind the UI. List + pane screens leave ~45 % of the hall showing. |
| Controller-prompt footer | **Prompt footer** with faceted keycaps and specific verbs (Upgrade, Accept contract, Take all, Dive). |

Type: **Big Shoulders Display** (condensed, chiselled caps) + **Barlow** + **Spectral italic** for flavour. The carved serif from round 2 was a large part of the "generic dark fantasy" feel.

### How it was run

Built directly, not through Open Design runs: round 2 showed OD needs a tight brief and screenshot review anyway.

1. Art direction, then the kit [`riftcut-d1/shared/riftcut.css`](ui-open-design/prototype/riftcut-d1/shared/riftcut.css) ([KIT_NOTES](ui-open-design/prototype/riftcut-d1/shared/KIT_NOTES.md), [kit sheet](ui-open-design/prototype/riftcut-d1/shared/kit.html)).
2. A **keystone** screen modelled on the reference's structure: [Sanctuary stations](ui-open-design/prototype/riftcut-d1/shared/keystone.html) (list + ledger + cost chits + prompt footer, interactive: Q/E, Enter; Ward Shrine refuses because it is short a Rift Shard).
3. Three parallel restyles (HUD, lobby, inventory) briefed with the kit, the keystone and the round-2 flow as the behaviour spec. Same steps, URL params and UX as round 2. Files are split into HTML/CSS/JS under ~600 lines each.
4. Every flow screenshotted at 1920×1080, 1280×720 and 844×390 touch, reviewed, and fixed (≈ 30 layout bugs fixed in total; see each flow's DESIGN_NOTES).

### Screens

| | |
|---|---|
| ![](ui-open-design/proposed/riftcut-d1-keystone-1920.jpg) | ![](ui-open-design/proposed/riftcut-d1-lobby-contracts-1920.jpg) |
| ![](ui-open-design/proposed/riftcut-d1-hud-play-1920.jpg) | ![](ui-open-design/proposed/riftcut-d1-inv-chest-1920.jpg) |
| ![](ui-open-design/proposed/riftcut-d1-lobby-hero-1920.jpg) | ![](ui-open-design/proposed/riftcut-d1-inv-vault-1920.jpg) |
| ![](ui-open-design/proposed/riftcut-d1-hud-deploy-1920.jpg) | ![](ui-open-design/proposed/riftcut-d1-lobby-settlement-fallen-1920.jpg) |

All screenshots: `ui-open-design/proposed/riftcut-d1-*.jpg` (keystone, kit, launcher, 15 HUD, 13 lobby, 11 inventory).

**Previews:** the repo snapshot opens offline from [prototype/riftcut-d1/index.html](ui-open-design/prototype/riftcut-d1/index.html). With the OD daemon running: <http://127.0.0.1:7456/api/projects/riftide-ui-exploration/raw/riftcut-d1/index.html>.

### GDD facts checked

Belt 4. Safe Pocket 1 → 3 (keys, valuables, consumables, quest items; never weapons or armour; saved items lose Extracted). Vault 60 → 100 → 150 → 220, shown at tier II (/100). Extraction heard up to 180 m and never on the minimap. Sanctuary per GDD §6.2, including numbers round 2 had marked TBD: Ward Shrine kept XP 40 → 48 → 55 %, Trade Post listings 2 → 5 → 10 and tax 15 → 10 → 6 %. Contracts use the four GDD faction contacts. Costs, rewards and prices are labelled sample.

### Still open

- **Kit gaps** found by the flows (all worked around with page CSS, listed in each DESIGN_NOTES): ring children are clipped; no damage trail on bars; tile badge and Extracted seal share a corner; tile corner parts don't scale at small sizes; no pinned-arrow toast; no switch, group header or card-button; `.rc-label`/`.rc-num` need paper variants inside a ledger.
- **Art gaps:** no station art (item art stands in for the six stations); no art for Stim, Vision Flare, Smoke Vial; no LMB chain icon.
- **Fonts** still load from Google Fonts (SPEC-0011 self-hosts).
- **Originality check** before any port: the structure is a common list + detail pattern, but the screen-level resemblance to the reference should be reviewed by someone outside the project.

## 8. Round 3, design 2: same look, the game's flow

Design 1 is frozen in [riftcut-d1/](ui-open-design/prototype/riftcut-d1/index.html). Pablo liked it a lot ("exactly what I was looking for") and asked for three changes. Everything else (components, colours, type, motion, steps) is kept.

1. **Copy the game's flow, not its placement.** The Sanctuary hub keeps the game's top tab bar: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Settings. The Dive tab walks through **1 Party → 2 Map → 3 Dive** as numbered steps. Where things sit stays design 1's; Pablo said the current game is not well laid out. In a raid the **middle of the screen stays clear**, with the coffer on the left and the satchel on the right.
2. **Actions above the skills, never centre screen.** A new kit component, the **action bar** (`.rc-action`), sits directly above the kit bar for drinking, searching, reviving, being revived (stacked on the downed bar, bleed-out paused), downed with Call for help / give up, extraction charge ("heard up to 180 m") and the 5 s group channel. The centre rings and the deploy countdown ring are gone. Small world tags on actors stay.
3. **No guild.** The fiction is the end of the world: ruptures spew monsters, raiders go in to clear them, close or stabilise the ruptures, take what they can and get out. "Guildhall" is now the **Sanctuary** everywhere; Guild Cobalt and Guild Brass are now Ward Cobalt and Relic Brass.

Other changes: a **Class** tab (Mastery 1 → 20 and the GDD §6.1 unlock track; the §3.4 passive tree shown as planned, with no numbers) replaces Locker. **Take all** on a coffer moved from `E` to `F`, because `E` is an ability.

| | |
|---|---|
| ![](ui-open-design/proposed/riftcut-d2-lobby-hero-1920.jpg) | ![](ui-open-design/proposed/riftcut-d2-hud-downed-1920.jpg) |
| ![](ui-open-design/proposed/riftcut-d2-inv-chest-searching-1920.jpg) | ![](ui-open-design/proposed/riftcut-d2-lobby-class-1920.jpg) |

Snapshot: [prototype/riftcut-d2/](ui-open-design/prototype/riftcut-d2/index.html) (opens offline). Notes and kit gaps are in each flow's `DESIGN_NOTES.md`. Screenshots: `proposed/riftcut-d2-*.jpg`.

**Still open:** the `.rc-topnav` needs a compact mode for 1280 and touch, which the pages currently handle themselves. The kit bar is copied into the inventory page, so it can drift from the HUD's. The ping wheel still opens around the player while G is held; it's a menu, not a progress circle, but it is centre screen.

## 9. Decision: design 2, with lighter raid chrome

Pablo, 2026-12-11: design 2 is "exactly what we needed" and is the **decided design**. One last change, for raids only: the chrome should take up less of the screen, and what's shown should be see-through, so you can tell when something moves or a team comes by behind it. The hub, menus and moments stay as they are ("everything looks perfect").

What changed, in raid screens only (HUD and the in-raid coffer and satchel):

- **Smaller.** Raid chrome is about 20 % smaller at 1920 and about 15 % at 1280, through size variables rather than a blanket scale. Text stays at 12 px or more and touch targets at 44 px or more.
- **See-through.** A new kit scope, `.rc-raid`, lowers the fill alpha of panels, plates, rows, toasts and rails (≈ .58; the minimap ≈ .45). Text keeps a hard ink outline so it still reads over bright scenes. Reading surfaces (ledger, action bar, downed) stay more opaque (≈ .78–.9).
- **Solid when you need it.** A panel turns near-solid while you point at it or it has focus. `prefers-contrast: more` makes all raid chrome near-opaque.

Snapshot: [prototype/riftcut-d2/](ui-open-design/prototype/riftcut-d2/index.html). The raid screenshots `proposed/riftcut-d2-hud-*` and `riftcut-d2-inv-chest*` / `pack*` show the lighter version.

**Plan to build it in the game:** [ui-riftcut-port-plan.md](ui-riftcut-port-plan.md) (foundations → hub shell and Dive flow → ItemSlot → list and ledger screens; raid HUD → action bar → loot side panels → moments; then cleanup).

**Follow-up decisions (Pablo, 2026-12-11):**
- **Skins:** equipped in the **Class** tab and bought in a new **Store** tab. The tabs are now Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings.
- **Passive tree:** taken off the Class tab. It stays "planned" in the GDD and is not shown anywhere in the UI.
- **Lore:** "the world is ending; close or stabilise the ruptures; no guild" is now in GDD §6.3.
- **Specs:** the HUD prototype follows the newly merged SPEC-0001/0002: a 0.75 s drink, then 300 HP over 5 s; Hold G to call for help and Hold F to give up when downed.
