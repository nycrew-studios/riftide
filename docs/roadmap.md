# Riftide Roadmap — Canonical MOBA-Extraction Build Ladder

> **Canonical Specification:** This roadmap aligns 100% with the **Canonical Game Design Document** ([docs/gdd.md](./gdd.md) · [docs/gdd.html](./gdd.html)) and its change ledger ([docs/gdd-changes.md](./gdd-changes.md)), following the four-phase build ladder in `docs/gdd.md` §10.1.
>
> **Visual 1-Page Roadmap:** Open [roadmap.html](./roadmap.html) in any browser for the interactive single-page diagram.

---

## Locked Gameplay & Architecture Decisions (`docs/gdd.md`)

1. **`1 Class = 1 Hero` Roster (`account_classes`):** One account Callsign with **1-click Sanctuary hero switching** across `Swordmaster` (**2H Greatsword**), `Ranger` (**Bow**), and `Mage` (**Staff**) (plus future classes). **100% Shared Vault, Gold, Hideout, Market, Quests, Friends, and Cosmetic Skins**; per-class persistent worn mannequin, backpack, `skinId`, and **Class Mastery Level (`1 → 20`)** with zero PvP stat inflation.
2. **100% Fixed MOBA Ability Kits (No Skill Trees, No Blocking):** Skill trees, shields, and `GUARD` blocking are retired. Every class has its complete kit unlocked at **Level 1** (`Innate Passive`, `LMB` Light Chain, `RMB` Heavy Attack, `Shift` Mobility, `Q & E` `6–14s` CD, `R` Ultimate `35–60s` CD). Combat enforces the **MOBA "Face-Check" Rule** (`~5–7s` 1v1 duels vs. `~2–3s` 3v1 focus-fire collapse) and **Physical Squad Gear Recovery** in Trios (Downed/revive state; no magic soul shards).
3. **Streamlined Loadout, Compressed Curve & Durability Economy:** Body appearance stays locked to class silhouette + zero-stat `skinId` with **weapon-only 3D swaps**. Loadout is `1 Class-Unique 3D Weapon + 4 Unified Universal Armor (Helmet, Chest-piece, Gloves, Boots) + 4 Tactical Belt + Backpack + Safe Pocket (1 → 3, no weapons/armor)`. Five Rarity Tiers (`Common..Mythic`, compressed `~25–30%` base-stat curve) differentiate via deterministic perks & Mythic signature passives, paired with **Tarkov-style Max-Durability Repair Decay**, **Pure Unextracted-Only Insurance**, infinite free `0g` **Charter Starter Kits**, a crafting-free **6-Station Sanctuary Hideout**, an authoritative **Player-to-Player Market**, and **Voluntary Prestige Expeditions** (no mandatory wipes).
4. **Macro PvEvP Raid Scale & Deterministic Sim Law:** **`15–20 minute` raids** with **`21–30 players`** (`kMaxPlayers = 32`) split into fair **`Solos`** (`18–24`) and **`Trios`** (`7–10` squads of 3) queues with **Open Gear Entry** across `~220m × 220m+` Map Studio macro maps. All combat, perk, gadget, bot AI, extraction, and LOS (`World::line_clear()`) rules live exclusively in `combat_core/` (compiled identically to native `combat_server` and browser WASM).

---

## Phase 0 — Foundation Complete (Shipped & Friends-Tested on `main`)

| Epic | GitHub Issue | Status | Summary |
|---|---|---|---|
| **Epic 1** | [#1](https://github.com/nycrew-studios/riftide/issues/1) | Closed | Arc Raiders appearance, 2H Swordmaster, weapon-only 3D swaps & RMB Heavy Attack |
| **Epic 2** | [#2](https://github.com/nycrew-studios/riftide/issues/2) | Closed | Bot Raiders, Bot Squadmates & PvP Practice Loop |
| **Epic 3** | [#3](https://github.com/nycrew-studios/riftide/issues/3) | Closed | Core In-Raid Extraction, Safe Pocket, Downed/Revive & Tactical Minimap |
| **Epic 4** | [#4](https://github.com/nycrew-studios/riftide/issues/4) ([#8](https://github.com/nycrew-studios/riftide/issues/8)–[#11](https://github.com/nycrew-studios/riftide/issues/11)) | Closed | Authoritative Multiplayer (`netcode`), Hardened WS Transport, WASM `ClientSession` & Bot-Fill Hosting |
| **Epic 5** | [#5](https://github.com/nycrew-studios/riftide/issues/5) ([#12](https://github.com/nycrew-studios/riftide/issues/12)–[#17](https://github.com/nycrew-studios/riftide/issues/17)) | Closed | Meta-Game Hub (`Class Picker`, merged `Dive`, Zero-Scroll Grid Inventory & 3-Col Loot Drawer, Merchants/Contracts, Market, Settlement, Settings) |
| **Epic 6** | [#6](https://github.com/nycrew-studios/riftide/issues/6) | Closed | Authored Multi-Squad Spawns, Tiered Loot POIs, Quadrant Seams & Pacing Gates |
| **Epic 7** | [#7](https://github.com/nycrew-studios/riftide/issues/7) | Closed | Painted Obsidian-Brass UI Revamp, Bespoke SVG Icons & Zero-Stat Cosmetic Skins Locker |
| **Epic 8** | [#19](https://github.com/nycrew-studios/riftide/issues/19) | Closed | Supabase Auth (Guest + Discord/Google), Edge JWT Gateway & Postgres ACID Economy Persistence |

---

## Active Epic Index (Phases 1–4 · Aligned to `docs/gdd.md` §10)

| Phase | Epic | GitHub Issue | Label | Focus |
|---|---|---|---|---|
| **Phase 1: Core Loop Foundation** | **Epic 9** | [#23](https://github.com/nycrew-studios/riftide/issues/23) | `phase:1-core-loop` | Unified Auth, `1 Class = 1 Hero` Roster (`account_classes`), Streamlined Gear/Durability/Insurance/Market & Live Supabase Cutover |
| **Phase 1: Core Loop Foundation** | **Epic 10** | [#24](https://github.com/nycrew-studios/riftide/issues/24) | `phase:1-core-loop` | Production HTTPS/WSS Hosting, CI/CD Deploy Pipeline, GDD Telemetry & 30-Player Macro-Raid Load Soak |
| **Phase 1: Core Loop Foundation** | **Epic 11** | [#25](https://github.com/nycrew-studios/riftide/issues/25) | `phase:1-core-loop` | Macro Open-Entry Raid Maps (`~220m+`), `Solos`/`Trios` Queues (`15–20m`, `21–30p`), Extraction Readability & Onboarding |
| **Phase 1: Core Loop Foundation** | **Epic 12** | [#26](https://github.com/nycrew-studios/riftide/issues/26) | `phase:1-core-loop` | Fixed MOBA Champion Kits (Retire Skill Trees), Deterministic Gear Perks & Mythic Passives, Physical Squad Recovery & Combat Balance |
| **Phase 2: Sanctuary & Tactical Depth** | **Epic 15** | [#32](https://github.com/nycrew-studios/riftide/issues/32) | `phase:2-sanctuary` | 6-Station Crafting-Free Sanctuary Hideout, Vision Flares & Smoke Vials, 4 Faction Contacts/Quests & Class Mastery (`Lv 1 → 20`) |
| **Phase 3: Macro Endgame & Polish** | **Epic 13** | [#27](https://github.com/nycrew-studios/riftide/issues/27) | `phase:3-endgame-polish` | Spatial Audio Landscape, Wall-Occluded Footsteps, Walkable 3D Sanctuary Courtyard + Live DPS Dummy & Skins Presentation |
| **Phase 3: Macro Endgame & Polish** | **Epic 16** | [#33](https://github.com/nycrew-studios/riftide/issues/33) | `phase:3-endgame-polish` | Keyed Pinnacle Boss Sanctums, Expanded Named Mythic Passives & Rotating 45-Min Rift Storm Modifiers |
| **Phase 4: Prestige & Live-Ops Scale** | **Epic 14** | [#28](https://github.com/nycrew-studios/riftide/issues/28) | `phase:4-prestige-liveops` | Cross-Platform Mobile/Touch Ergonomics (`844×390`), Rendering Optimization (`<= 50` Draw Calls) & Transport Scaling |
| **Phase 4: Prestige & Live-Ops Scale** | **Epic 17** | [#34](https://github.com/nycrew-studios/riftide/issues/34) | `phase:4-prestige-liveops` | Voluntary Prestige Expeditions (No Mandatory Wipes), Plug-and-Play New Hero Class Pipeline & High-Stakes Ranked Trials |

---

## Four-Phase Execution Plan

### Phase 1 — Core Loop Foundation *(Playable Online MOBA-Extraction Beta)*
- **Epic 9 ([#23](https://github.com/nycrew-studios/riftide/issues/23)):** **Unified Auth, `1 Class = 1 Hero` Roster, Streamlined Gear/Durability Economy & Live Supabase Cutover**
  - Implement canonical `docs/gdd.md` §10.2 schema (`accounts`, `account_classes` keyed by `(account_id, class_id)`, and `inventory_items` with `rarity 1..5`, `durability`, `max_durability`, `perks`, `mythic_passive_id`, `insured`), retiring legacy multi-character alt slots and skill trees.
  - Ship 1-click Sanctuary Hero Switching (`Swordmaster`, `Ranger`, `Mage`), 100% Shared Vault/Gold/Hideout, per-class worn mannequin + Class Mastery Lv `1..20`, streamlined `1 Weapon + 4 Unified Universal Armor + 4 Belt + Safe Pocket (no gear)`, Tarkov-style Max-Durability Repair Decay + crafting-free Gold scrap, Pure Unextracted-Only Insurance, Player-to-Player Market, free Charter Starter Kit, live Supabase RLS cutover, and 2-account online parity.
- **Epic 10 ([#24](https://github.com/nycrew-studios/riftide/issues/24)):** **Production Hosting, CI/CD Deploy Pipeline, Telemetry & 30-Player Macro-Raid Load Soak**
  - Public HTTPS/WSS + Caddy Auto-TLS, CI-matched WASM + `combat_server` deploys, graceful `15–20m` raid-draining restarts, automated Postgres backups, `/healthz` alerting, GDD-aligned `raid_runs` telemetry + Bug Report modal, and concurrent `21–30 player` (`kMaxPlayers = 32`) macro-raid load soak.
- **Epic 11 ([#25](https://github.com/nycrew-studios/riftide/issues/25)):** **Macro Open-Entry Raid Maps (`220m+`), `Solos`/`Trios` Queues, Extraction Readability & Onboarding**
  - Dedicated `Solos` (`18–24`) and `Trios` (`7–10` squads of 3, squad-fill + bot-squad fill) queues with Open Gear Entry, 2 launch `~220m × 220m+` Map Studio maps (6–8 named POIs: Frontier *Sunken Ruins / Rupture Valley* + High-Risk *Obsidian Citadel*), `15–20 min` timers with staggered/contested Extraction Tears, off-screen Rift edge-compass, Kill Feed, <2s body-loot readability, and dismissible 60s first-raid onboarding.
- **Epic 12 ([#26](https://github.com/nycrew-studios/riftide/issues/26)):** **Fixed MOBA Champion Kits, Deterministic Gear Perks, Physical Squad Recovery & Combat Balance**
  - Retire skill trees and blocking completely; wire 100% fixed MOBA kits (`Innate Passive`, `LMB`, `RMB`, `Shift`, `Q/E`, `R` from Level 1), compressed `~25–30%` tier base-stat curve, ~10–12 deterministic core perks + launch Mythic signature passives (*Spellblade*, *Phantom Step*, *Rift Executioner*), Trios Downed/revive + physical squad gear recovery (no soul shards), MOBA "Face-Check" TTK (`~5–7s` 1v1 vs. `~2–3s` 3v1 collapse), and bot-squad calibration.

### Phase 2 — Sanctuary & Tactical Depth *(Mid-Term Retention & MOBA Vision Play)*
- **Epic 15 ([#32](https://github.com/nycrew-studios/riftide/issues/32)):** **6-Station Sanctuary Hideout, MOBA Vision/Smoke Gadgets, Faction Quests & Class Mastery (`Lv 1 → 20`)**
  - Permanent crafting-free **6-Station Hideout** upgraded with Gold + Found-in-Raid Valuables/Boss Trophies: **The Vault** (`1→4`, `60→220` stash slots), **Ward Shrine** (`1→3`, `1→3` Safe Pocket & insurance discount), **Armory Bench** (`1→3`, lower Max-Durability repair loss & higher scrap Gold), **Trade Post** (`1→3`, `2→10` Market slots & `15%→6%` tax), **Apothecary** (`1→3`, potions, stims, **Vision Flares**, **Smoke Vials**), and **Scout Roost** (`1→3`, `2h/8h` passive scavenger dispatches).
  - Deterministic `combat_core` **Vision Flares** (reveal Fog of War) & **Smoke Vials** (break LOS for revives/extracts).
  - **4 Faction Contacts** (*Charter Warden*, *Foundry Smith*, *Rift Scholar*, *Black-Market Broker*) with *Hades*-style concise dialogue beats & interactive in-raid Story Quests (e.g., *Sunken Bell Altar*).
  - **Class Mastery (`Lv 1 → 20`)** with zero PvP stat inflation: Lv `5/10/15/20` Armory Merchant weapon requisitions (Uncommon/Magic/Rare/Base-Mythic), even-level Gold/consumable caches, Lv 20 Mastery Skin & Weapon Skin, and overflow Champion Mastery Ranks.

### Phase 3 — Macro Endgame, World Events & Presentation Polish *(Hour-100+ PvEvP Replayability)*
- **Epic 13 ([#27](https://github.com/nycrew-studios/riftide/issues/27)):** **Spatial Audio Landscape, Wall-Occluded Footsteps, Walkable 3D Sanctuary Courtyard & Skins Polish**
  - Per-map ambient soundscapes, spatial impact/telegraph foley, **wall-occluded footstep audio**, Extraction Tear pulses, **Walkable 3D Sanctuary Courtyard with live DPS Target Dummy**, live 3D Hero Previews (Hero Switcher / Dive / Paper-Doll / Skins Locker), and expanded zero-stat Cosmetic & Class Mastery Skins within `<= 50` draw calls.
- **Epic 16 ([#33](https://github.com/nycrew-studios/riftide/issues/33)):** **Keyed Pinnacle Boss Sanctums, Expanded Mythic Passives & Rotating Rift Storm Modifiers**
  - Lootable/tradable Boss Sigils unlocking multi-phase PvEvP Pinnacle Boss Sanctums (T3 Hideout trophies + Rare/Mythic loot), expanded `combat_core` Named Mythic Passives + Market perk/passive filtering, and 45-minute rotating **Rift Storm** map modifiers (*Eclipse Fog*, *Citadel Boss Awakening*, *Relic Surge*).

### Phase 4 — Prestige, Cross-Platform Polish & Live-Ops Scale *(Infinite Non-Wipe Longevity)*
- **Epic 14 ([#28](https://github.com/nycrew-studios/riftide/issues/28)):** **Cross-Platform Mobile/Touch Ergonomics, Rendering Optimization & Transport Scaling**
  - Physical-phone `844×390` (`?touch=1`) touch ergonomics (twin-sticks, heavy charge, MOBA skills, Tactical Belt flares/smoke, 1-tap loot, 30–60 FPS thermal perf), Meshopt/KTX2 compression, shader/palette profile hot-swap validation, and 30-player WAN WebRTC/WebTransport evaluation.
- **Epic 17 ([#34](https://github.com/nycrew-studios/riftide/issues/34)):** **Voluntary Prestige Expeditions, New Hero Class Pipeline & Live-Ops Ranked Trials**
  - **Voluntary Prestige ("Rift Expeditions")** with zero mandatory wipes (donate endgame stockpile after maxing core Hideout + Lv 20 class for permanent Prestige Hero Skins, Nameplate Frames, Titles, and `+1` Bonus Stash Tab), validated plug-and-play **New Hero Class** (1 rig + 5 weapon GLBs + 1 fixed kit, zero armor re-modeling) & Macro Biome pipeline, and High-Stakes Ranked Trials.

---

## Phase Flow Diagram

```mermaid
flowchart TD
    P0["Phase 0: Foundation Shipped (#1–#8, #19)<br/>Deterministic Sim · Online WS · Meta Hub · Maps · Skins · Supabase Backend"]
    P1["Phase 1: Core Loop Foundation (#23, #24, #25, #26)<br/>1-Class=1-Hero · Fixed MOBA Kits · 4-Slot Universal Armor & Perks · Durability & Pure Insurance · Market · 21–30p 15–20m Solos/Trios · Prod Ops"]
    P2["Phase 2: Sanctuary & Tactical Depth (#32)<br/>6-Station Crafting-Free Hideout · Safe Pocket 1→3 · Vision Flares & Smoke Vials · 4 Faction Contacts & Quests · Class Mastery Lv 1→20"]
    P3["Phase 3: Macro Endgame & Presentation (#27, #33)<br/>Keyed Pinnacle Bosses · Expanded Mythic Passives · 45m Rift Storms · Wall-Occluded Spatial Audio · Walkable 3D Sanctuary + DPS Dummy"]
    P4["Phase 4: Prestige & Live-Ops Scale (#28, #34)<br/>Voluntary Prestige Expeditions (No Wipes) · Mobile/Touch & Perf · WebRTC/WebTransport · Plug-and-Play New Classes · Ranked Trials"]
    LIVE["Self-Sustaining Live Beta & Beyond<br/>0 P0 Dupes · 40–60% Extract / <10% Timeout · 5–7s 1v1 / 2–3s 3v1 TTK · 60 FPS Desktop / 30+ Mobile"]

    P0 --> P1 --> P2 --> P3 --> P4 --> LIVE
```
