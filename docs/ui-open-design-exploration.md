# UI exploration with Open Design (2026-12-11)

**Goal:** see what Open Design (OD), driven through its MCP tools, produces for Riftide's weakest screens, compare it with today's UI, and pick what to port first. No production UI code changed in this exploration. Combat (Haran) and gameplay feel ([PR #39](https://github.com/nycrew-studios/riftide/pull/39)) are separate, but the HUD work here is shaped by that review's backlog items #4, #6, #7, #10, #13 and #14.

**Result in one line:** OD produced three linked, clickable prototypes in about 15 minutes each. They are clearly better than today's screens on hierarchy, item tiles and in-raid feedback. They also drifted from the GDD in places and didn't agree on a rarity language. The parts worth porting first are the foundations (tokens and rarity, the item tile, the kit bar and belt, the deploy veil), written up as SPEC-0011 to SPEC-0014.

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
