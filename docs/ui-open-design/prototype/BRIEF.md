# Riftide — UI design brief (shared by every run in this project)

Riftide is a **top-down (~46° camera) PvEvP extraction raid game**, browser-first (Three.js + WASM), also Steam. Think
Dark and Darker / Tarkov extraction stakes, played with MOBA controls (League-style RMB move, LMB attack, Q/E/R
abilities) and an Arc Raiders-shaped downed/revive/extract loop. 12–15 raiders per 12–15 min raid; Solos (12) and
Trios (4–5 squads of 3).

The UI overlays a live 3D scene. It must stay legible over dark dungeon floors and never hide combat.

## Mood & palette (from the art style bible)

Painterly dark fantasy, "torch-ink": quiet matte surfaces, warm amber light pools against cool slate/indigo depth,
luminous teal Rift accents. Death's Door primary, Hades II colour contrast secondary.

| Role | Hex |
|---|---|
| Obsidian base | `#0a090e`, panels `rgba(16,15,22,.94)` |
| Brass (frame/rim) | `#d9ae5f`, bright `#f2cf83` |
| Parchment (text) | `#f4ead6`, dim `#b4a995` |
| Amber light | `#F3AF65` |
| Rift teal (Rift tears, safe/ally) | `#41D4D1` (UI uses `#3ce6b8`) |
| Enemy telegraph / danger | `#EA665D` |
| Cave mist | `#252D3B` |

Fonts today: display serif (Palatino/Book Antiqua), UI sans (Inter), mono for numbers. You may propose better
pairings (e.g. a carved display serif + a compact humanist sans + tabular numerals), but keep them web-safe or
Google Fonts.

Rarity tiers (GDD §4.2): **T1 Common (grey) · T2 Uncommon (green) · T3 Magic (blue) · T4 Rare (purple) ·
T5 Mythic (gold/crimson)**. Rarity must be readable from colour *and* shape/pip (colour-blind safe).

## What the screens must support (GDD)

- **Loadout:** 1 class-unique Primary Weapon; **4 universal armour slots: Helmet, Chest-piece, Gloves, Boots**;
  **Tactical Belt = 4 quick-use slots** (Healing Potions, Stims, Vision Flares, Smoke Vials); Backpack grid;
  **Safe Pocket 1→3 slots** (no weapons/armour; items saved there on death lose the `Extracted` tag).
- **Durability Lives:** weapons/armour show `3/3` or `4/4` lives; lose 1 only on death; shatter to gold at 0.
- **`Extracted` tag:** only extracted items can go on the Player Market.
- **Kit per class:** Innate passive, LMB light chain, RMB heavy, Shift mobility, Q & E (6–14 s CD), R ultimate (35–60 s CD).
- **Classes:** Swordmaster (2H greatsword), Ranger (bow), Mage (staff). 1 class = 1 hero, shared vault.
- **Sanctuary hideout:** 6 stations (Vault, Ward Shrine, Armory Bench, Trade Post, Apothecary, Scout Roost).
- **Raid HUD needs:** HP + stamina, belt, ability bar with cooldowns, minimap (layout + squad + squad pings only;
  extraction portals are NOT on the map — found by beacon and sound), raid timer, haul value, squad frames,
  kill feed, extraction state (portal trigger → 60 s loud charge → 5 s group channel in a 3 m circle).

## New HUD needs from the gameplay-feel review (design these in)

1. **World-space progress rings** for every channel (revive, extract, loot search, drinking) — one shared look,
   visible to everyone in view, with an interrupt reason.
2. **Heal-over-time ghost HP segment:** drinking shows a radial fill on the belt slot; on commit the HP bar shows a
   ghost segment for the incoming heal and fills toward it over ~5 s; small regen icon + countdown.
3. **Refusal feedback:** every refused input (full HP, cooldown, no mana, dodge failed, item refused) flashes the
   slot red and shows a short specific reason near the slot — not a generic banner.
4. **Ping markers:** contextual pings (enemy, loot, go here, danger) as world markers + edge-of-screen arrows; a
   downed player can "call for help".
5. **Low-HP / damage direction:** screen-edge arrows toward off-screen attackers; heartbeat state under 35 % HP.
6. **Death recap card:** killer, damage taken by source, what was lost vs kept in the Safe Pocket.
7. **First Raid Brief:** today it covers the top-centre HUD for ~60 s. Move it to the deploy/loading moment or a
   collapsible corner card — it must not sit over the play space.
8. **Downed state:** bleed-out ring, give-up and call-for-help prompts; allies see the downed icon through walls.

## Problems with the current UI (see `context/current/*.png`)

- Placeholder text ("WPN", "HEAD", "BODY", "LOOT", "×RNG") renders *over* item icons; names truncate
  ("SWORDMAST…", "Healing po…").
- Type scale is inconsistent: big unstyled sans "CARRY 13.1kg / 30.0kg" next to tiny 9 px labels.
- HUD belt shows **5** slots but the GDD and the drawer say **4**; ability bar shows Q W E R but the kit is
  LMB/RMB/Shift/Q/E/R; armour slots are labelled HANDS/FEET instead of Gloves/Boots.
- Loot drawer is a wide modal with lots of dead space; container, gear and pack compete at the same weight.
- Guildhall lobby: strong background art, but the top nav is a row of identical small pills, info is scattered
  across five floating cards, and two primary CTAs compete ("Dive · Sunken Vault" and "Quick Dive").
- First Raid Brief + mode banner stack in the top-centre over the play space.
- Rarity is only a tiny "T1" tag; no colour frame, no durability lives shown in the grid.
- Mobile landscape (844×390) loot modal shows two giant icons and nothing else.

## Viewports that must work

`1920×1080`, `1280×720`, and `844×390` mobile landscape (touch). Show at least 1920×1080 and 844×390.

## Assets you can use

`assets/` holds the real game art: `bg/guildhall.webp` (lobby backdrop), `heroes/*`, `items/*` (item icons),
`skills/*` (ability icons), `maps/*` (map thumbnails), `emblem.webp`. For the raid HUD, mock the 3D scene with a
dark slate floor gradient + a few placeholder actors; the UI is the subject.

## Deliverable shape

A self-contained HTML prototype (vanilla HTML/CSS/JS, no build step) so components can be ported into the game's
plain-TypeScript DOM UI. Use CSS custom properties for every token. Name components clearly in comments.
