# Riftide Roadmap — Canonical MOBA-Extraction Build Ladder

> **Canonical Specification:** This roadmap aligns 100% with the **Canonical Game Design Document v1.1** ([docs/gdd.md](./gdd.md) · [docs/gdd.html](./gdd.html)) and its change ledger ([docs/gdd-changes.md](./gdd-changes.md)), following the four-phase build ladder in `docs/gdd.md` §10.1.
>
> **Visual 1-Page Roadmap:** Open [roadmap.html](./roadmap.html) in any browser for the interactive single-page diagram.

---

## Locked Gameplay & Architecture Decisions (`docs/gdd.md` v1.1)

1. **`1 Class = 1 Hero` Roster (`account_classes`):** One account Callsign with **1-click Sanctuary hero switching** across `Swordmaster` (**2H Greatsword**), `Ranger` (**Bow**), and `Mage` (**Staff**) (plus future classes). **100% Shared Vault, Gold, Sanctuary Hideout, Market, Quests, Friends, and Cosmetic Skins**; per-class persistent worn mannequin + Tactical Belt, `skinId`, and **permanent Class Mastery Level (`1 → 20`)** with zero PvP stat inflation (switching heroes deposits carried backpack loot into the Shared Vault).
2. **100% Fixed MOBA Ability Kits & Level-1 Vision Tools (No Skill Trees, No Blocking):** Skill trees, shields, and `GUARD` blocking are retired. Every class has its complete kit unlocked at **Level 1** (`Innate Passive`, `LMB` Light Chain, `RMB` Heavy Attack, `Shift` Mobility, `Q & E` `6–14s` CD, `R` Ultimate `35–60s` CD) plus **Level-1 accessible Vision Flares & Smoke Vials**. Combat enforces the **MOBA "Face-Check" Rule** (`~5–7s` 1v1 duels vs. `~2–3s` 3v1 focus-fire collapse) and **Physical Squad Gear Recovery / Friend Sharing** in Trios (Downed/revive state; no magic soul shards).
3. **Streamlined Loadout, Visual Gear Readability, Death-Only Lives & `Extracted` Economy:** Body geometry stays locked to class silhouette + zero-stat `skinId` with **weapon-only 3D swaps** plus a **lightweight rarity-tinted trim/aura & nameplate tier cue** for instant PvP readability. Loadout is `1 Class-Unique 3D Weapon + 4 Unified Universal Armor (Helmet, Chest-piece, Gloves, Boots) + 4 Tactical Belt + Backpack + Safe Pocket (1 → 3, no weapons/armor)`. Five Rarity Tiers (`Common..Mythic`, compressed `~25–30%` power budget with capped mobility perks) use **Death-Only Durability ("Durability Lives": `3–4` lives, zero decay while surviving, `-1` life only on wearer death, shatters to Gold scrap at `0`)**, a **Simple Death Floor (No Pre-Raid Insurance)**, **`Extracted` (Found-in-Raid)** tagging for Player Market & extract-required quests, infinite free `0g` **Charter Starter Kits**, a permanent crafting-free **6-Station Sanctuary Hideout**, and **3–4 Month Soft Seasons ("Rift Cycles")** with **Zero-P2W Monetization** (Season Packs, Cosmetic Shop, optional one-time Verified Raider Pass).
4. **PC-First Macro PvEvP Raid Scale & Anti-Cheat Law:** Launching **PC-first (Steam + Web instant-play funnel; iOS/Android deferred)** with **`12–15 minute` raids** and **`12–15 players`** (`kMaxPlayers = 32` engine ceiling) split into fair **`Solos`** (`12`) and **`Trios`** (`4–5` squads of 3; off-peak bot-fill on Frontier maps only) with **Open Gear Entry** across `~220m × 220m+` Map Studio macro maps. All combat, perk, gadget, extraction, and **server-side LOS/loot culling** (`World::line_clear()`) rules live authoritatively in `combat_core/`.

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

## Active Epic Index (Phases 1–4 · Aligned to `docs/gdd.md` v1.1 §10)

| Phase | Epic | GitHub Issue | Label | Focus |
|---|---|---|---|---|
| **Phase 1: Core Loop Foundation** | **Epic 9** | [#23](https://github.com/nycrew-studios/riftide/issues/23) | `phase:1-core-loop` | Unified Auth, `1 Class = 1 Hero` Roster (`account_classes`), Death-Only Durability Lives, `Extracted` Market Economy & Live Supabase Cutover |
| **Phase 1: Core Loop Foundation** | **Epic 10** | [#24](https://github.com/nycrew-studios/riftide/issues/24) | `phase:1-core-loop` | Production HTTPS/WSS Hosting, CI/CD Deploy Pipeline, Server-Side LOS Culling, Anti-Cheat Telemetry & Macro-Raid Load Soak |
| **Phase 1: Core Loop Foundation** | **Epic 11** | [#25](https://github.com/nycrew-studios/riftide/issues/25) | `phase:1-core-loop` | Macro Open-Entry Raid Maps (`~220m+`), `Solos`/`Trios` Queues (`12–15m`, `12–15p`), Gear-Tier Trim/Aura Readability & Onboarding |
| **Phase 1: Core Loop Foundation** | **Epic 12** | [#26](https://github.com/nycrew-studios/riftide/issues/26) | `phase:1-core-loop` | Fixed MOBA Kits, Level-1 Vision Flares & Smoke Vials, Capped Mobility Perks, Death-Only Lives, Physical Squad Recovery & Combat Balance |
| **Phase 2: Sanctuary & Progression** | **Epic 15** | [#32](https://github.com/nycrew-studios/riftide/issues/32) | `phase:2-sanctuary` | Permanent 6-Station Crafting-Free Sanctuary Hideout, 4 Faction Contacts/Quests, Verified Raider Gate & Permanent Class Mastery (`Lv 1 → 20`) |
| **Phase 3: Macro Endgame & Polish** | **Epic 13** | [#27](https://github.com/nycrew-studios/riftide/issues/27) | `phase:3-endgame-polish` | Spatial Audio Landscape, Wall-Occluded Footsteps, Walkable 3D Sanctuary Courtyard + Live DPS Dummy & Skins/Theme Presentation |
| **Phase 3: Macro Endgame & Polish** | **Epic 16** | [#33](https://github.com/nycrew-studios/riftide/issues/33) | `phase:3-endgame-polish` | Keyed Pinnacle Boss Sanctums, Expanded Named Mythic Passives & Rotating 45-Min Rift Storm Modifiers |
| **Phase 4: Rift Cycles & Live-Ops** | **Epic 14** | [#28](https://github.com/nycrew-studios/riftide/issues/28) | `phase:4-prestige-liveops` | PC/Steam Rendering Optimization (`<= 50` Draw Calls), WAN Transport Scaling & Deferred Mobile/Touch Ergonomics Evaluation |
| **Phase 4: Rift Cycles & Live-Ops** | **Epic 17** | [#34](https://github.com/nycrew-studios/riftide/issues/34) | `phase:4-prestige-liveops` | 3–4 Month Soft Seasons ("Rift Cycles"), Zero-P2W Season Packs & Cosmetic Shop, Plug-and-Play New Hero Classes & Ranked Trials |

---

## Four-Phase Execution Plan

### Phase 1 — Core Loop Foundation *(Playable Online PC Steam + Web MOBA-Extraction Beta)*
- **Epic 9 ([#23](https://github.com/nycrew-studios/riftide/issues/23)):** **Unified Auth, `1 Class = 1 Hero` Roster, Death-Only Durability / `Extracted` Economy & Live Supabase Cutover**
  - Implement canonical `docs/gdd.md` §10.2 schema (`accounts` with `verified_raider` & `season_id`, `account_classes` keyed by `(account_id, class_id)`, and `inventory_items` with `rarity 1..5`, `lives_remaining`, `max_lives`, `extracted`, `perks`, `mythic_passive_id`), retiring legacy multi-character alt slots, skill trees, and pre-raid insurance.
  - Ship 1-click Sanctuary Hero Switching (`Swordmaster`, `Ranger`, `Mage`), 100% Shared Vault/Gold/Sanctuary (depositing backpack loot into Shared Vault on switch), per-class worn mannequin + Tactical Belt + Class Mastery Lv `1..20`, streamlined `1 Weapon + 4 Unified Universal Armor + 4 Belt + Safe Pocket (no gear)`, **Death-Only Durability Lives (`3–4` lives)** + crafting-free Gold scrap, **`Extracted` (Found-in-Raid) Market & quest enforcement**, authoritative Player Market, free Charter Starter Kit, live Supabase RLS cutover, and 2-account online parity.
- **Epic 10 ([#24](https://github.com/nycrew-studios/riftide/issues/24)):** **Production Hosting, CI/CD Deploy Pipeline, Server-Side LOS Culling, Anti-Cheat Telemetry & Load Soak**
  - Public HTTPS/WSS + Caddy Auto-TLS, CI-matched WASM + `combat_server` deploys, graceful `12–15m` raid-draining restarts, automated Postgres backups, `/healthz` alerting, **server-side `World::line_clear()` LOS & unopened-loot network culling**, GDD-aligned `raid_runs` + anti-RMT telemetry, Bug Report modal, and concurrent **`12–15 player` (`8–10+` simultaneous raids, `120+` players)** macro-raid load soak.
- **Epic 11 ([#25](https://github.com/nycrew-studios/riftide/issues/25)):** **Macro Open-Entry Raid Maps (`220m+`), `Solos`/`Trios` Queues (`12–15p`), Gear Readability & Onboarding**
  - Dedicated `Solos` (`12`) and `Trios` (`4–5` squads of 3 = `12–15` players; off-peak bot-fill restricted to Frontier maps only) queues with Open Gear Entry, 2 launch `~220m × 220m+` Map Studio maps (6–8 named POIs: Frontier *Sunken Ruins / Rupture Valley* + Verified-Raider High-Risk *Obsidian Citadel*), `12–15 min` timers with staggered/contested Extraction Tears, **rarity-tinted trim/aura + nameplate tier cues**, off-screen Rift edge-compass, Kill Feed, `<2s` body-loot & `Extracted` tag readability, and dismissible 60s first-raid onboarding.
- **Epic 12 ([#26](https://github.com/nycrew-studios/riftide/issues/26)):** **Fixed MOBA Champion Kits, Level-1 Vision/Smoke Gadgets, Deterministic Perks, Death-Only Lives & Combat Balance**
  - Retire skill trees and blocking completely; wire 100% fixed MOBA kits (`Innate Passive`, `LMB`, `RMB`, `Shift`, `Q/E`, `R` from Level 1) plus **Level-1 Vision Flares & Smoke Vials** in `combat_core` + renderer, compressed `~25–30%` power budget with **strict mobility perk caps** (`+Move Speed`, `+Move Speed after Dodge`), ~10–12 deterministic core perks + launch Mythic signature passives (*Spellblade*, *Phantom Step*, *Rift Executioner*), **Death-Only Durability Lives** (`0` wear while surviving; `-1` life on wearer death), Trios Downed/revive + physical squad recovery & friend gifting (Vault-brought shared gear usable without `Extracted` tag; same-raid loot retains `Extracted`), MOBA "Face-Check" TTK (`~5–7s` 1v1 vs. `~2–3s` 3v1 collapse), and Frontier bot-squad calibration.

### Phase 2 — Sanctuary & Progression *(Mid-Term Retention & Faction Storytelling)*
- **Epic 15 ([#32](https://github.com/nycrew-studios/riftide/issues/32)):** **Permanent 6-Station Sanctuary Hideout, Faction Quests, Verified Raider Gate & Class Mastery (`Lv 1 → 20`)**
  - Permanent crafting-free **6-Station Sanctuary** (never resets across Seasons; zero PvP stat creep) upgraded with Gold + Found-in-Raid Valuables/Boss Trophies: **The Vault** (`1→4`, `60→220` stash slots), **Ward Shrine** (`1→3`, `1→3` Safe Pocket & `40%→55%` post-death kept XP), **Armory Bench** (`1→3`, boosted Gold scrap return & Armory requisition discounts), **Trade Post** (`1→3`, `2→10` Market slots & `15%→6%` tax), **Apothecary** (`1→3`, discounts for Level-1 potions, stims, Vision Flares & Smoke Vials), and **Scout Roost** (`1→3`, `2h/8h` non-Market consumables & Sanctuary curios).
  - **4 Faction Contacts** (*Charter Warden*, *Foundry Smith*, *Rift Scholar*, *Black-Market Broker*) with *Hades*-style concise dialogue beats & interactive in-raid Story Quests requiring `Extracted` quest items (e.g., *Sunken Bell Altar*).
  - **Verified Raider** account gate UI/flow for High-Risk Maps & Player Market listings.
  - **Permanent Class Mastery (`Lv 1 → 20`)** with zero PvP stat inflation: Lv `5/10/15` Armory Merchant weapon requisitions capped at **Uncommon / Magic / Rare** (keeping Mythics raid/Market-exclusive), even-level caches, Lv 20 earnable-only Mastery Skin & Weapon Skin, and overflow Champion Mastery Ranks.

### Phase 3 — Macro Endgame, World Events & Presentation Polish *(Hour-100+ PvEvP Replayability)*
- **Epic 13 ([#27](https://github.com/nycrew-studios/riftide/issues/27)):** **Spatial Audio Landscape, Wall-Occluded Footsteps, Walkable 3D Sanctuary Courtyard & Skins Polish**
  - Per-map ambient soundscapes, spatial impact/telegraph foley, **wall-occluded footstep audio**, Extraction Tear pulses, **Walkable 3D Sanctuary Courtyard with live DPS Target Dummy & customizable themes**, live 3D Hero Previews (Hero Switcher / Dive / Paper-Doll / Skins Locker showing equipped weapon + rarity trim/aura), and expanded zero-stat Cosmetic & Class Mastery Skins within `<= 50` draw calls.
- **Epic 16 ([#33](https://github.com/nycrew-studios/riftide/issues/33)):** **Keyed Pinnacle Boss Sanctums, Expanded Mythic Passives & Rotating Rift Storm Modifiers**
  - Lootable/tradable Boss Sigils unlocking multi-phase PvEvP Pinnacle Boss Sanctums on Verified High-Risk maps (T3 Sanctuary trophies + Rare/Mythic loot), expanded `combat_core` Named Mythic Passives + `Extracted` Market perk/passive filtering, and 45-minute rotating **Rift Storm** map modifiers (*Eclipse Fog*, *Citadel Boss Awakening*, *Relic Surge*).

### Phase 4 — Rift Cycles, Monetization & Live-Ops Scale *(Sustainable Seasonal Longevity)*
- **Epic 14 ([#28](https://github.com/nycrew-studios/riftide/issues/28)):** **PC/Steam Optimization, Transport Scaling & Deferred Mobile/Touch Evaluation**
  - Steam packaging & controller/Steam Deck readiness, Meshopt/KTX2 compression, `<= 50` draw-call & hot-swappable JSON palette/shader validation, WAN WebRTC/WebTransport evaluation for `12–15` player raids, and deferred **iOS/Android `844×390` touch UX & input-fair matchmaking** evaluation once the PC loop is proven.
- **Epic 17 ([#34](https://github.com/nycrew-studios/riftide/issues/34)):** **Soft Seasons ("Rift Cycles"), Zero-P2W Monetization, New Hero Class Pipeline & Ranked Trials**
  - **3–4 Month Soft Seasons ("Rift Cycles")** resetting Vault gear, equipped loadouts, Gold, Market listings, Seasonal Quests, and Competitive Rank while permanently keeping **Sanctuary Hideout stations, Class Mastery (`1 → 20`), and Cosmetics**—plus optional Seasonal Prestige Milestones (Prestige Skins, Nameplate Frames, Titles).
  - **Zero-P2W Monetization:** Seasonal Packs / Battle Pass (`~$10`), Cosmetic Shop (Mastery & Prestige skins earnable-only), and one-time **Verified Raider Pass (`~$10–$15`)**.
  - Validated plug-and-play **New Hero Class** (1 rig + 5 weapon GLBs + 1 fixed kit, zero armor re-modeling) & Macro Biome pipeline, and High-Stakes Ranked Trials.

---

## Phase Flow Diagram

```mermaid
flowchart TD
    P0["Phase 0: Foundation Shipped (#1–#8, #19)<br/>Deterministic Sim · Online WS · Meta Hub · Maps · Skins · Supabase Backend"]
    P1["Phase 1: Core Loop Foundation (#23, #24, #25, #26)<br/>1-Class=1-Hero · Fixed MOBA Kits + Lv1 Flares/Smokes · Death-Only Lives & Extracted Market · 12–15p 12–15m Solos/Trios · Server LOS Culling"]
    P2["Phase 2: Sanctuary & Progression (#32)<br/>Permanent 6-Station Hideout · Safe Pocket 1→3 · 4 Faction Contacts & Quests · Verified Raider Gate · Permanent Class Mastery Lv 1→20"]
    P3["Phase 3: Macro Endgame & Presentation (#27, #33)<br/>Keyed Pinnacle Bosses · Expanded Mythic Passives · 45m Rift Storms · Wall-Occluded Spatial Audio · Walkable 3D Sanctuary + DPS Dummy"]
    P4["Phase 4: Rift Cycles & Live-Ops Scale (#28, #34)<br/>3–4m Soft Seasons (Permanent Sanctuary) · Zero-P2W Season Packs & Cosmetics · PC/Steam Perf & Deferred Mobile · New Classes · Ranked Trials"]
    LIVE["Self-Sustaining Live Beta & Beyond<br/>0 P0 Dupes · Server LOS Anti-Cheat · 40–60% Extract / <10% Timeout · 5–7s 1v1 / 2–3s 3v1 TTK · 60 FPS PC"]

    P0 --> P1 --> P2 --> P3 --> P4 --> LIVE
```
