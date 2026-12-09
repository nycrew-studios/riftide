# Riftide — Canonical Game Design Document (GDD)

> **High Concept:** A cross-platform (**Web · Steam · iOS/Android**) top-down 3D PvEvP action-extraction game combining **MOBA champion combat, teamfights, and vision play** (*League of Legends*, *Dota 2*) with **high-stakes full-loot extraction, durability-driven player markets, and permanent Hideout progression** (*Escape from Tarkov*, *Arc Raiders*).

---

## 1. Core Design Pillars

1. **MOBA Readability & Skill Ceiling:** Fixed, iconic class kits with crisp telegraphs, line-of-sight Fog of War, and no hidden skill trees. Mechanical spacing, dodging, vision control, and squad focus-fire always beat raw stat-checking.
2. **Thrilling Stakes Without Misery Spirals:** Dying costs your equipped loadout and backpack loot, creating genuine extraction heartbeat—while an infinite free Common starter kit, Safe Pocket, and unlooted-gear Insurance ensure you can always dive back in immediately.
3. **Zero-Friction Class Switching (`1 Class = 1 Hero`):** One account owns every unlocked Hero Class backed by a **100% Shared Vault, Gold, and Hideout**. Looting an off-class Mythic weapon makes you excited to either play that class next raid or sell it on the Player Market.
4. **Self-Sustaining Economy Without Mandatory Wipes:** Tarkov-style **Max-Durability Decay** permanently retires aging top-tier gear over time, keeping loot drops exciting and the **Player-to-Player Market** healthy forever—paired with **Voluntary Prestige Expeditions** instead of forced wipes.
5. **Scalable by Construction:** Universal non-visual armor, dynamic 1-draw-call 3D weapons, deterministic C++20 WASM combat ([combat_core/](../combat_core)), and decoupled visual profiles ([asset_pipeline/style_bible.md](../asset_pipeline/style_bible.md)) let a compact team ship new Heroes, Maps, Perks, and Visual Themes rapidly.

---

## 2. Core Game Loop

```mermaid
flowchart LR
    Sanctuary["Sanctuary (Hideout)\n• 1-Click Switch Hero Class\n• Equip from Shared Vault / Free Kit\n• Repair, Insure & Trade on Market"] --> Queue["Dive Into Rift\n• Open Gear Entry (Any Map)\n• Solos Queue OR Trios Queue\n• 21–30 Raiders · 15–20 Min Match"]
    Queue --> Raid["Macro PvEvP Raid\n• Clear Camps, Chests & Bosses\n• MOBA Vision, Flanking & Teamfights\n• Contest Timed Extraction Tears"]
    Raid -->|"Extract Alive"| Win["Post-Raid Settlement\n• Keep All Looted Gear & Relics\n• Full XP + Extraction Multiplier\n• Upgrade Hideout & List on Market"]
    Raid -->|"Eliminated"| Loss["Fallen Settlement\n• Keep Safe Pocket + Partial XP\n• Unextracted Insured Gear Returns\n• Squadmates May Carry Your Gear Out"]
    Win --> Sanctuary
    Loss --> Sanctuary
```

---

## 3. Hero Roster & Fixed MOBA Combat Kits

### 3.1 Account & Hero Roster Model (`1 Class = 1 Hero`)
* **Single Raider Identity:** Players have one account Callsign—no creating, naming, or deleting multiple alt character slots.
* **Instant Hero Switching:** All launch classes (**Swordmaster**, **Ranger**, **Mage**) live in a 1-click Hero Switcher inside the Sanctuary. Future classes (*Assassin*, *Spearman*, etc.) plug straight into this roster.
* **Shared vs. Per-Class State:**
  * **Account-Shared:** Vault (Stash), Gold, Hideout station levels, Player Market listings, Faction Quests, Friends, and unlocked Cosmetic Skins.
  * **Per-Class ("Mannequin" Persistence):** Currently equipped worn loadout + backpack, Class Mastery Level (`1 → 20`) & XP, and active `skinId`. Switching from Swordmaster to Mage swaps your active 3D hero without dumping your Swordmaster's equipped kit into the Vault.

### 3.2 Fixed MOBA Ability Kits (No Skill Trees, No Blocking)
* **100% Locked Class Kits:** Skill trees, shields, and `GUARD` blocking are retired. Every class has its complete combat kit unlocked at **Level 1** so raid #1 feels great and enemy silhouettes remain 100% predictable in PvP:

| Input | Role | Launch Archetype Examples |
|---|---|---|
| **Innate Passive** | Always-on class combat hook | *Swordmaster:* Poise/bleed pressure · *Ranger:* Mark/kiting tempo · *Mage:* Arcane resonance |
| **LMB** | Light Attack Chain | 3-hit melee combo / rapid arrow / arcane bolts |
| **RMB** | Heavy Attack / Charged Strike | High-commitment cleave, piercing heavy shot, or charged blast |
| **Shift** | Tactical Mobility | Directional dash, evasive vault, or arcane blink |
| **Q & E** | Core Tactical Abilities (`6–14s` CD) | Skillshots, gap-closers, snares, zone denial, or timing counters |
| **R** | Ultimate Ability (`35–60s` CD) | High-impact teamfight turner with a clear audio/visual telegraph |

### 3.3 Combat Pacing, TTK & The "Face-Check" Rule
* **1v1 Duels (`~5–7 seconds`):** Long enough for spacing, dodging skillshots, baiting cooldowns, and outplaying higher-tier gear.
* **3v1 Focus-Fire Collapse (`~2–3 seconds`):** Overextending alone through a choke or face-checking Fog of War into a coordinated 3-man combo is swiftly lethal. Positioning, line-of-sight (`World::line_clear()`), wall-occluded footstep audio, and Vision Flares are core survival tools.
* **Downed State & Physical Squad Recovery:**
  * In Trios, fatal damage puts a player into a **Downed** state first (revivable by teammates if they win or smoke off the fight).
  * **No Magic Soul Shards:** Once fully eliminated, all worn and carried items remain on the physical body. Surviving teammates can loot a friend's prized weapon into their own bag/hands (sacrificing personal carry space) to extract and hand it back next raid.

---

## 4. Gear, Unified Universal Armor, Perks & Durability

### 4.1 Streamlined Equipment Loadout
Character body appearance stays locked to the class silhouette + cosmetic `skinId`; **only the equipped Primary Weapon swaps visually in 3D**. Armor uses **one unified weight line** (no Light/Medium/Heavy sub-types) and no Relic/Trinket bloat:

| Slot Group | Count | Restriction | Details |
|---|---:|---|---|
| **Primary Weapon** | `1` | **Class-Unique** | 2H Greatswords (*Swordmaster*), Bows (*Ranger*), Staves (*Mage*). Swaps live in 3D (`handslot.r` / `handslot.l`). |
| **Armor** | `4` | **Universal (All Classes)** | `Helmet`, `Chest-piece`, `Gloves`, `Boots`. Unified base mitigation per tier; differentiated by randomized Perks. |
| **Tactical Belt** | `4` | **Universal (All Classes)** | Quick-use consumables & MOBA gadgets: Healing Potions, Stamina/Haste Stims, **Vision Flares** (reveal Fog of War), **Smoke Vials** (break LOS for revives/extracts). |
| **Backpack** | Grid/Slots | **Universal** | Holds looted gear, valuables, consumables, and spare weapons. |
| **Safe Pocket** | `1 → 3` | **Universal (No Gear)** | Upgraded via Hideout. Retains quest items, keys, valuables, and consumables on death. **Weapons and Armor cannot enter the Safe Pocket.** |

### 4.2 Rarity Tiers & Compressed Power Curve
* **Skill > Gear Compression:** Raw base EHP/Damage scaling from **Common (T1)** to **Mythic (T5)** is capped within a **~25–30% total band**. Higher tiers excite players primarily through **Randomized Deterministic Perks** evaluated inside `combat_core`:

| Tier | Rarity | Base Stat Step | Random Perks | Special Rule |
|---:|---|---|---:|---|
| **T1** | **Common** (Grey) | `1.00×` Baseline | `0` | Includes the infinite free `0g` **Charter Starter Kit** (weapon + tunic + 2 minor potions). |
| **T2** | **Uncommon** (Green) | `~1.06×` | `1` | Rolls 1 core stat/utility perk. |
| **T3** | **Magic** (Blue) | `~1.13×` | `2` | Workhorse mid-tier kit. |
| **T4** | **Rare** (Purple) | `~1.21×` | `3` | Can roll conditional combat perks (e.g., post-dodge haste, cooldown cut). |
| **T5** | **Mythic** (Gold/Crimson) | `~1.28×` (Cap) | `3 + 1 Signature` | Includes **1 Named MOBA-Item Passive** (e.g., *Spellblade*, *Phantom Step*, *Rift Executioner*). |

* **Initial Core Perk Pool (~10–12 High-Impact Affixes):** `+Max Health`, `+Armor Rating`, `+Move Speed`, `+Stamina Max`, `+Stamina Regen`, `-Skill Cooldown %`, `+Light Attack Damage %`, `+Heavy Attack Damage %`, `+Life on Kill`, `+Move Speed after Dodge`. *(Tank vs. glass-cannon vs. ability-haste builds emerge naturally from perk rolls without armor sub-types.)*

### 4.3 Tarkov-Style Gear Durability & Max-Durability Decay
* **Why Durability Matters:** Prevents top players from hoarding one god-roll kit forever and continuously clears old items from the economy so the Player Market never hyper-inflates.
* **How It Works:**
  1. Weapons and Armor start at `100 / 100` Durability and lose Current Durability when dealing/absorbing combat hits or dying.
  2. Repairing between raids costs **Gold** and **permanently reduces Max Durability** *(e.g., `55 / 100` repairs to `86 / 86` → next cycle `72 / 72` → `54 / 54`)*.
  3. Below low-durability thresholds, effectiveness degrades until the piece is worn out and **scrapped for a clean Gold refund**, forcing constant gear rotation.

---

## 5. Death, Pure Insurance & Player-Driven Economy

### 5.1 Death & Pure Tarkov Insurance ("Rift Ward")
* **Infinite Free Floor:** Any class entering a raid without a weapon/chest receives the free `0g` Common Charter Kit automatically—eliminating naked-run misery.
* **Pre-Raid Insurance:** Players may pay **~15% of an item's Gold value** before diving to insure worn pieces:
  * **Unextracted Only:** If you die to PvE, hide a piece, or your killer's bag is too full to carry your armor out, **unextracted insured items return to your Sanctuary mailbox** after raid settlement.
  * **No Payout If Stolen:** If *any* rival player extracts with your insured item, **it is permanently theirs and Insurance returns nothing** (zero item duplication, zero inflation).

### 5.2 Player-to-Player Market & Crafting-Free Economy
* **No Multi-Material Crafting Bloat:** There is no complex salvage-and-craft ingredient matrix. Unwanted or worn-out gear simply sells to Merchants/Market or scraps directly for **Gold**.
* **Authoritative Player Market:** Players list and buy random-perk armor, off-class Rare/Mythic weapons, keys, consumables, and Hideout upgrade valuables for Gold. Listing slot caps and transaction tax (`15% → 6%`) are governed by the player's **Trade Post** station in the Hideout.
* **NPC Merchants:** Provide baseline potions/gadgets, gear repair, insurance, quest turn-ins, and **Class-Level Weapon Requisitions**.

---

## 6. Progression: Class Mastery, Sanctuary Hideout & Quests

### 6.1 Class Mastery (`Level 1 → 20` Per Class — Zero PvP Stat Inflation)
* Leveling a class **never** grants raw base HP or damage over a Level 1 player, and **looted/bought gear never has a level requirement to equip**.
* Deterministic Raid XP ([combat_core/include/combat/progression.h](../combat_core/include/combat/progression.h)) rewards monster KOs, player takedowns, first-time chest/body loot, a **flat + percentage Extraction Bonus**, or partial kept XP (`~40%`) on death.
* **Class Level Unlock Track:**
  * **Lv 5 / 10 / 15 / 20:** Unlocks purchasing **Uncommon / Magic / Rare / Base-Mythic** weapons for that class directly from the Armory Merchant (giving reliable fallback access while raid drops & Market hold multi-perk god-rolls).
  * **Even Levels:** Gold & consumable milestone caches + class emblems.
  * **Lv 20 (Max Cap):** Unlocks the **Class Mastery Cosmetic Skin (`skinId`)** & Mastery Weapon Skin; overflow XP accrues unlimited **Champion Mastery Ranks**.

### 6.2 The Sanctuary (6-Station Crafting-Free Hideout)
Your **Sanctuary** is your permanent, account-wide ratchet of progress. Stations upgrade using **Gold + Found-in-Raid Valuables / Boss Trophies** (stuffable into your Safe Pocket):

| Hideout Station | Tiers | Permanent Account-Wide Benefit |
|---|---:|---|
| **1. The Vault** | `1 → 4` | Expands Shared Stash capacity (`60 → 100 → 150 → 220 slots`). |
| **2. Ward Shrine** | `1 → 3` | Expands **Safe Pocket (`1 → 2 → 3 slots`)** and reduces Insurance fees/timers. |
| **3. Armory Bench** | `1 → 3` | Reduces **Max-Durability loss per repair** (making prized Rare/Mythics last longer) + boosts scrap Gold return. |
| **4. Trade Post** | `1 → 3` | Unlocks concurrent **Player Market listing slots (`2 → 5 → 10`)** and lowers Market tax (`15% → 10% → 6%`). |
| **5. Apothecary** | `1 → 3` | Unlocks & discounts Healing Potions, Stims, **Vision Flares**, and **Smoke Vials**. |
| **6. Scout Roost** | `1 → 3` | Dispatches passive real-time NPC scavengers (`2h / 8h` timers) returning free consumables, valuables, and occasional gear drops. |

### 6.3 Story, Factions & High-Impact Quests
* **World Premise:** The **Riftide** shattered reality into unstable 15–20 minute pocket ruins rich in relics and haunted by Rupture Revenants. Your Sanctuary sits on the fracture's rim.
* **4 Faction Contacts (*Hades*-Style Concise Dialogue Beats):**
  1. *The Charter Warden* (order, Vault & Ward Shrine progression)
  2. *The Foundry Smith* (weapons, Armory repair mastery, boss hunting)
  3. *The Rift Scholar* (lore anomalies, Apothecary gadgets, dungeon keys)
  4. *The Black-Market Broker* (Trade Post upgrades, PvP bounties, high-risk heists)
* **In-Raid Story Quests:** Focus on interactive flashpoints (*"Activate the Sunken Bell Altar, survive the 20s acoustic wave, and extract with the Resonant Core"*) rather than tedious grind counters. Rewards grant **Merchant stock unlocks, Boss Keys, Hideout relics, and Skins**.

---

## 7. Macro Raid Maps, Matchmaking & Difficulty Escalation

### 7.1 Match Structure & Fair Queues
* **Raid Duration:** **`15–20 minutes`** per match.
* **Lobby Size:** **`21–30 players`** per raid (`combat_core` `kMaxPlayers = 32`).
* **Two Dedicated Queues:**
  1. **Solos Queue:** `18–24` solo raiders (fair 1v1v1 tactical ecosystem).
  2. **Trios Queue:** `7–10` squads of 3 (classic MOBA 3-man teamcomp skirmishes; supports squad-fill and deterministic bot-squad fill during off-peak concurrency).

### 7.2 Open Gear Entry & Multi-POI Macro Maps
* **Any Gear Allowed Anywhere:** Zero gear-score bans—preserving "Zero-to-Hero" giant-slayer jackpots and instant matchmaking. Natural economic gravity pulls Mythic squads toward harder maps where high-tier chests and Bosses justify the risk.
* **MOBA-Scale Macro Footprints (`~220m × 220m+` on the `2.0m` Map Studio Grid):**
  * **6–8 Named POIs per Map:** Outer perimeter spawn camps, flanking jungle/ruin lanes with LOS blockers, mid-tier contested vaults, and a central high-danger Boss Sanctum.
  * **Staggered & Contested Extraction Tears:** Outer early tears vs. central/late channeled tears that emit localized audio/visual pulses while opening, inviting clutch last-stand teamfights.
* **Map Difficulty Ladder:**
  * **Frontier Maps** *(e.g., Sunken Ruins / Rupture Valley)*: Moderate PvE, accessible sightlines and extracts, Common–Magic heavy tables with central Rare chests.
  * **High-Risk Maps** *(e.g., Obsidian Citadel)*: Lethal Rupture Revenant elite packs, tighter chokes, Keyed Reliquaries, and Pinnacle Vault Bosses dropping Rare & Mythic loot + T3 Hideout trophies.
  * **Dynamic "Rift Storms" (Live Modifiers):** Rotating 45-minute map conditions (*Eclipse Fog* shrinking vision radius so Vision Flares shine, *Citadel Boss Awakening*, *Relic Surge*).

---

## 8. Endgame & Live-Ops Retention (No Mandatory Wipes)

1. **Voluntary Prestige ("Rift Expeditions"):** No player is ever forcibly wiped. Once a player maxes core Hideout stations and reaches Lv 20 on a class, they can voluntarily donate an endgame stockpile to launch an **Expedition**—resetting their Vault & Hideout for permanent **Prestige Hero Skins, Nameplate Frames, Titles, and +1 Bonus Stash Tab**.
2. **God-Roll Perk & Mythic Chase:** Hunting and trading 3-perk + Signature-Passive Mythic combinations to perfect distinct MOBA builds (*Cooldown-Reset Assassin Ranger*, *Juggernaut Frontline Mage*).
3. **Keyed Pinnacle Bosses (PvEvP Flashpoints):** Multi-phase mechanical bosses requiring looted/bought Boss Sigils—fighting dodgeable boss patterns while guarding doorways against rival squads.
4. **Horizontal Live-Ops Expansion:** Plug-and-play cadence of **New Hero Classes** (requiring only 1 hero rig + 5 weapon GLBs + 1 fixed kit), **New Maps**, **New Mythic Passives**, and **Cosmetic Skins**.

---

## 9. Visual Direction — Modular Stylized Painterly Dark-Fantasy

Locked baseline per [asset_pipeline/style_bible.md](../asset_pipeline/style_bible.md) & [asset_pipeline/riftide_asset_moodboard.html](../asset_pipeline/riftide_asset_moodboard.html), engineered for **effortless future restyling**:

* **Current Visual Pillars:**
  1. ***Death's Door* Sculptural Matte Geometry:** Broad beveled planes (`0.78–0.92` roughness), clean silhouettes at 80–150px, zero noisy micro-grit or heavy environment ink outlines.
  2. ***Hades II × League's Summoner's Rift* Value Hierarchy:** Calm, low-contrast walkable ground planes so 30-player MOBA skillshots, `#EA665D` telegraphs, `#41D4D1` Rift tears, Mythic weapons, and Hero Skins pop instantaneously at 60 FPS across Web, Steam, and Mobile.
  3. ***Vaultbreakers* ~46° Framing & Real-Time LOS Fog of War:** Soft directional shadows + real-time wall/pillar occlusion shadows.
* **Built-In Flexibility Contract (Easy Future Tone/Style Shifts):**
  * **Hot-Swappable Palettes & Shader Profiles:** Colors, lighting contrast, shadow tinting, and material families live in JSON configs (`palette_*.json`, `material_families_*.json`, `profiles_v2.json`) rather than baked textures.
  * **Zero-Drift Drop-In GLB Replacement:** Every tile, prop, hero, and socket-baked weapon obeys strict dimension/pivot contracts verified by `python3 -m asset_pipeline verify-measurements`—meaning art passes, new biomes, or tonal pivots drop in with **zero `combat_core` collision drift or gameplay rewrites**.

---

## 10. Scalable Phased Execution Plan & Data Architecture

### 10.1 Four-Phase Build Ladder

| Phase | Goal | Scope Shipped |
|---|---|---|
| **Phase 1: Core Loop Foundation** | Playable online MOBA-Extraction beta | • **Hero Roster (`account_classes`)** for `Swordmaster`, `Ranger`, `Mage` + 1-click switch + Shared Vault/Gold<br>• Fixed MOBA kits (retire skill tree) + infinite free Charter Kit<br>• `1 Weapon + 4 Unified Universal Armor + 4 Belt + 1 Safe Pocket`<br>• 5 Rarities (`Common..Mythic`), ~10 deterministic Perks, Durability & Max-Durability Repair Decay<br>• Pure Tarkov Insurance + Player-to-Player Market + Merchants<br>• `Solos` & `Trios` queues (`kMaxPlayers = 32`, `15–20 min` raids) across 2 open-entry maps (with bot-fill) |
| **Phase 2: Sanctuary & Tactical Depth** | Mid-term retention & MOBA vision play | • **6-Station Hideout UI** (Vault, Ward Shrine `1→3` Safe Pocket, Armory Bench, Trade Post, Apothecary, Scout Roost)<br>• **Vision Flares** & **Smoke Vials** tactical belt gadgets<br>• **4 Faction Contacts** & interactive in-raid Quest chains + Class Lv `1→20` Merchant weapon unlocks |
| **Phase 3: Macro Endgame & World Events** | Hour-100+ PvEvP replayability | • Expanded Named Mythic Passives & Keyed Pinnacle Boss Sanctums<br>• Rotating **Rift Storm** live map modifiers<br>• Walkable 3D Sanctuary courtyard with live DPS target dummy |
| **Phase 4: Prestige & Live-Ops Scale** | Infinite non-wipe longevity | • **Voluntary Prestige Expeditions** & Class Lv 20 Mastery / Cosmetic Skins Locker<br>• Ongoing **New Hero Classes**, new Macro Maps, and High-Stakes Ranked Trials |

### 10.2 Canonical Data Schema Blueprint (Aligning Epic #9 / #23)
Setting up this schema once in Phase 1 supports Phases 2–4 with zero breaking migrations:
* **`accounts`:** `id (uuid PK)`, `callsign (citext UNIQUE)`, `gold (bigint)`, `stash_slots (int)`, `safe_pocket_slots (int)`, `hideout_stations (jsonb)`, `quest_state (jsonb)`, `unlocked_skins (text[])`, `prestige_rank (int)`, `active_class_id (text)`.
* **`account_classes`:** `(account_id, class_id) PK` (`'sword' | 'archer' | 'wizard' | ...`), `level (1..20)`, `xp (bigint)`, `mastery_xp (bigint)`, `skin_id (text)`, `escrow_raid_id (uuid nullable)`.
* **`inventory_items`:** `uid (uuid PK)`, `owner_id (uuid FK)`, `location ('stash' | 'market' | 'mailbox' | 'class_worn' | 'class_bag' | 'safe_pocket' | 'escrow')`, `class_id (text nullable)`, `slot_index (int)`, `def_id (text)`, `rarity (int 1..5)`, `durability (int)`, `max_durability (int)`, `perks (int[])`, `mythic_passive_id (int nullable)`, `insured (bool)`.
