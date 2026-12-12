# Riftide — Canonical Game Design Document (GDD)

> **High Concept:** A **PC-first (Steam · Web)** top-down 3D PvEvP action-extraction game combining **MOBA champion combat, teamfights, and vision play** (*League of Legends*, *Dota 2*) with **high-stakes full-loot extraction, death-driven gear turnover, and permanent Sanctuary progression** (*Escape from Tarkov*, *Arc Raiders*)—with **iOS/Android** deferred until the PC loop and dedicated touch ergonomics are proven.

---

## 1. Core Design Pillars

1. **MOBA Readability & Skill Ceiling:** Fixed, iconic class active kits with crisp telegraphs, server-culled line-of-sight Fog of War, and rarity-tinted visual gear cues (with future class customization strictly bounded to passive/stat nodes, never hidden active abilities). Mechanical spacing, dodging, vision control, and squad focus-fire always beat raw stat-checking.
2. **Thrilling Stakes Without Misery Spirals:** Dying costs your equipped loadout and backpack loot, creating genuine extraction heartbeat—while an infinite free Common starter kit, Safe Pocket, and physical squad recovery ensure you can always dive back in immediately without pre-raid insurance chores.
3. **Zero-Friction Class Switching (`1 Class = 1 Hero`):** One account owns every unlocked Hero Class backed by a **100% Shared Vault, Gold, and Sanctuary Hideout**. Looting an off-class Mythic weapon makes you excited to either play that class next raid or sell it on the Player Market.
4. **Healthy Economy via Death-Only Durability & Soft Seasons:** Gear never degrades while you survive and win—items only lose **Durability Lives** when a wearer dies in raid, retiring after `3–4` PvP deaths. Paired with **3–4 Month Soft Seasons ("Rift Cycles")** that reset Vault gear, Gold, and the Market while keeping **Sanctuary Hideout, Class Mastery, and Cosmetics permanent**, every season launches fair without punishing casual progression.
5. **Scalable by Construction:** Universal non-visual armor (with lightweight tier trim/aura cues), dynamic 1-draw-call 3D weapons, server-authoritative deterministic C++20 WASM combat ([combat_core/](../combat_core)), and decoupled visual profiles ([asset_pipeline/style_bible.md](../asset_pipeline/style_bible.md)) let a compact team ship new Heroes, Maps, Perks, and Seasons rapidly.

---

## 2. Core Game Loop

```mermaid
flowchart LR
    Sanctuary["Sanctuary (Hideout)\n• 1-Click Switch Hero Class\n• Equip from Shared Vault / Free Kit\n• Trade Extracted Loot on Market"] --> Queue["Dive Into Rift\n• Open Gear Entry (Any Map)\n• Solos (12) OR Trios (4–5 Squads)\n• 12–15 Raiders · 12–15 Min Match"]
    Queue --> Raid["Macro PvEvP Raid\n• Clear Camps, Chests & Bosses\n• MOBA Vision, Flanking & Teamfights\n• Contest Timed Extraction Tears"]
    Raid -->|"Extract Alive"| Win["Post-Raid Settlement\n• Trigger Portal -> 60s Charge Alert\n• Touch 5s to Port Out Circle\n• Keep All Loot (Extracted Tag)"]
    Raid -->|"Eliminated"| Loss["Fallen Settlement\n• Keep Safe Pocket (Non-Extracted) + Partial XP\n• Dropped Gear Loses 1 Durability Life\n• Squadmates May Carry Your Gear Out"]
    Win --> Sanctuary
    Loss --> Sanctuary
```

* **Screens around the loop:** The hub's Dive tab runs **Party → Map → Dive** ([SPEC-0015](specs/0015-hub-shell-and-dive-flow.md)). The deploy veil and the first-raid brief cover the load before the raid ([SPEC-0014](specs/0014-deploy-veil-and-raid-brief.md)). **Return to Sanctuary** after the settlement lands on the Party kit check, so the player sees what came back before the next dive.

---

## 3. Hero Roster & Fixed MOBA Combat Kits

### 3.1 Account & Hero Roster Model (`1 Class = 1 Hero`)
* **Single Raider Identity:** Players have one account Callsign—no creating, naming, or deleting multiple alt character slots.
* **Instant Hero Switching:** All launch classes (**Swordmaster**, **Ranger**, **Mage**) live in a 1-click Hero Switcher inside the Sanctuary: the Dive tab's Party step and the **Class** screen, which also shows Class Mastery and each hero's skin picker ([SPEC-0015](specs/0015-hub-shell-and-dive-flow.md), [SPEC-0016](specs/0016-list-and-ledger-screens.md)). Future classes (*Assassin*, *Spearman*, etc.) plug straight into this roster.
* **Shared vs. Per-Class State:**
  * **Account-Shared:** Vault (Stash), Gold, Sanctuary Hideout station levels, Player Market listings, Seasonal Faction Quests, Friends, and unlocked Cosmetic Skins.
  * **Per-Class ("Mannequin" Persistence):** Currently equipped worn loadout + Tactical Belt, Class Mastery Level (`1 → 20`) & XP, and active `skinId`. Switching from Swordmaster to Mage swaps your active 3D hero cleanly while depositing carried backpack loot into the Shared Vault (preventing off-class mule hoarding).

### 3.2 Fixed MOBA Active Ability Kits (No Active Skill Unlocks, No Blocking)
* **100% Locked Active Class Kits:** Active ability unlocks, shields, and `GUARD` blocking are retired. Every class has its complete combat kit (`LMB`, `RMB`, `Shift`, `Q`, `E`, `R`) unlocked at **Level 1** so raid #1 feels great and enemy active silhouettes remain 100% predictable in PvP:

| Input | Role | Launch Archetype Examples |
|---|---|---|
| **Innate Passive** | Always-on class combat hook | *Swordmaster:* Poise/bleed pressure · *Ranger:* Mark/kiting tempo · *Mage:* Arcane resonance |
| **RMB** | Move or attack | Ground routes around obstacles. A visible hostile orders pursuit and single-target basic attacks, never a free swing. |
| **A / Shift + RMB** | Attack-move | March toward the cursor and acquire a visible enemy in range; resume when it falls. |
| **S / Space** | Stop / dodge | Stop drops the order. Dodge follows cursor direction. |
| **Q / W / E** | Core skills | Cursor-directed abilities; chargeable W replaces the old heavy-attack mouse binding. |
| **R** | Ultimate (`40s` CD) | High-impact teamfight ability with a clear telegraph. |

* **Swordmaster — frontline (1,200 HP):** 75% stagger slide time and push. Iron Rush closes distance, Tidecleave sweeps an arc, Fault Crown knocks down a pack in two pulses, and Riptide spins through nearby enemies.
* **Ranger — marksman (800 HP):** Threadshot fires in a line, Heartseeker charges against the first foe, Wind Vault retreats away from aim, and Last Quiver concentrates four shots down one lane.
* **Mage — area control and support (900 HP):** Starfall marks a 3 m circle under the cursor up to 14 m away. Prism Wake pierces a group. Echo Step leaves a blast behind. Haven Nova launches enemies and heals the caster and living, standing squadmates within 4.5 m for up to 150 HP through clear sight. It cannot revive.
* **Aim:** Capture the cursor at key press, including queued casts. A ground skill stops at its range limit or the near side of blocking terrain. Self-centred skills stay on the caster. A spell temporarily takes precedence over the current attack or move order.

### 3.3 Combat Pacing, TTK & The "Face-Check" Rule
* **Basic attacks:** Swordmaster 60 ticks / 2.25 m, Ranger 49 ticks / 11 m, Mage 63 ticks / 10 m at 60 Hz, measured to the target's hurtbox. Only a live enemy (including hostile creatures, raiders and damageable structures) can receive a basic. Orders can cancel the wind-up; after release, moving or switching targets cannot reset the timer. Ranged basics follow the original target, not an intervening unit. Terrain still blocks them.
* **Attack rhythm:** Wind-ups are 14 / 11 / 15 ticks respectively. The gold arc turns cyan on contact or launch; move immediately on the next tick. Basic sequences advance on release, survive repositioning and reset after two seconds without a release. A skill pressed in the final five ticks queues behind that hit. An explicit stop, retarget or move before release cancels the wind-up. Ordinary hits that cause no reaction do not pause a hero.
* **Skill flow:** Each queued spell keeps its own world point. Direction is resolved from the caster's position when the spell begins. After the final shot, contact, hazard placement, heal or dash displacement, a new order can replace the remaining animation. Without an order the pose settles normally. Authored emergency evasions retain their specific cancel windows. Threadshot fires on ticks 14, 19, 24, 29 and 36 excluding charge holds. Threadshot, Last Quiver, Prism Wake and Riptide allow steering at 72%, 60%, 65% and 70% movement speed respectively, without turning the cast.
* **1v1 Duels (`~5–7 seconds`):** Long enough for spacing, dodging skillshots, baiting cooldowns, and outplaying higher-tier gear.
* **3v1 Focus-Fire Collapse (`~2–3 seconds`):** Overextending alone through a choke or face-checking Fog of War into a coordinated 3-man combo is swiftly lethal. Positioning, line-of-sight (`World::line_clear()`), wall-occluded footstep audio, and **Level-1 accessible Vision Flares** are core survival tools.
* **Downed State & Physical Squad Recovery / Friend Sharing:**
  * In Trios, fatal damage puts a player into a **Downed** state first (revivable by teammates if they win or smoke off the fight).
  * **Downed feel & rules ([SPEC-0001](specs/0001-downed-and-revive-feel.md)):** A downed raider can crawl, but **crawling drains the bleed-out `1.5×` as fast** as lying still. **Any standing squadmate** can revive with a **5s stationary channel**, or **3s** while the reviver carries a **healing stone**. A **stranger** can be revived only by a raider who carries a **healing stone**, on a **5s** channel, started by holding **V** (the interact key on a downed stranger stays the finisher). The healing stone is **single-use**: one stone is used up when any revive that used it completes, squadmate or stranger ([SPEC-0003](specs/0003-healing-stone.md)). The revive's sound **carries to enemies**, so a revive is a tactical risk. A downed rival can be **executed** by holding interact for **`1.5s`**: a committed finisher that moving, being hit, attacking or stepping out of reach interrupts, leaving the rival down (the executor is rooted for its duration). The kill is credited to whoever downed the rival, and a squadmate can only be revived, never executed. A rival cannot be executed while someone is reviving them.
  * **No Magic Soul Shards:** Once fully eliminated, all worn and carried items remain on the physical body. Surviving teammates can loot a friend's prized weapon into their own bag/hands (sacrificing personal carry space) to extract and hand it back next raid, or freely gift/share items with friends in raid.
  * **Anti-Laundering Sharing Rule:** Gear looted *together inside the same raid* keeps the `Extracted` (Found-in-Raid) Market tag when the receiving friend extracts. Gear *brought in from a player's Vault* and dropped for a squadmate can be equipped and used freely, but loses the `Extracted` tag so it cannot be flipped on the Player Market.

### 3.4 Per-Class Passive & Stat Skill Trees *(Planned Concept)*
* **Passives & Stats Only (Zero Active Kit Swaps):** While every class's `LMB / RMB / Shift / Q / E / R` active abilities remain 100% fixed from Level 1, each class (**Swordmaster**, **Ranger**, **Mage**) is planned to have a compact **Passive & Stat Skill Tree** expressing sub-archetype preferences (e.g., bruised frontline poise vs. stamina sustain on Swordmaster; quiver tempo vs. dodge recovery on Ranger; mana weave vs. hazard burn on Mage).
* **Bounded Point Budget & Fair PvP Ceilings:** Skill points accrue across Class Mastery (`Level 1 → 20`) up to a strict cap, with free respecs inside the Sanctuary Hideout. Nodes strictly grant deterministic passives and bounded stat increments (e.g., `+Max HP`, `+Stamina Regen`, `+Mana Regen`, `-Cooldown Haste %`, conditional passive procs on hit/dodge) capped within the same compressed PvP budget as gear perks—**never** uncapped `+Move Speed` or unseen active skill replacements so Level 1 raiders always compete on skill.
* **Not Shown Until Built:** No hub or raid screen shows or mentions a passive or skill tree until the trees exist (Pablo, 2026-12-11; [SPEC-0016](specs/0016-list-and-ledger-screens.md) §3.3).

---

## 4. Gear, Unified Universal Armor, Perks & Death-Only Durability

### 4.1 Streamlined Equipment Loadout & Visual Gear-Tier Readability
Character body geometry stays locked to the class silhouette + cosmetic `skinId`, and **only the equipped Primary Weapon swaps in 3D**—while a **lightweight rarity-tinted trim/aura cue** (shoulder/collar trim or subtle belt glow plus an enemy nameplate tier pip) communicates equipped armor/gear tier at a glance for instant MOBA threat and loot readability. Armor uses **one unified weight line** (no Light/Medium/Heavy sub-types) and no Relic/Trinket bloat:

| Slot Group | Count | Restriction | Details |
|---|---:|---|---|
| **Primary Weapon** | `1` | **Class-Unique** | 2H Greatswords (*Swordmaster*), Bows (*Ranger*), Staves (*Mage*). Swaps live in 3D (`handslot.r` / `handslot.l`). |
| **Armor** | `4` | **Universal (All Classes)** | `Helmet`, `Chest-piece`, `Gloves`, `Boots`. Unified base mitigation per tier; differentiated by randomized Perks. |
| **Tactical Belt** | `4` | **Universal (All Classes)** | Quick-use consumables & MOBA gadgets unlocked from **Level 1**: Healing Potions (**heal over time**: a short drink while walk-slowed, then `300 HP` over `5s`; [SPEC-0002](specs/0002-heal-over-time-consumables.md); a heal is refused at full HP, and a heal pressed while a drink runs is dropped at once, not queued, so the potion is kept; [SPEC-0017](specs/0017-action-bar-and-pinned-refusals.md)), Stamina/Haste Stims, **Vision Flares** (reveal Fog of War), **Smoke Vials** (break LOS for revives/extracts). |
| **Backpack** | Grid/Slots | **Universal** | Holds looted gear, valuables, consumables, and spare weapons. |
| **Safe Pocket** | `1 → 3` | **Universal (No Gear)** | Upgraded via Sanctuary Hideout. Retains quest items, keys, valuables, and consumables on death, **but items saved via Safe Pocket on death lose their `Extracted` tag** (cannot be listed on the Player Market or turned in for extract-required quests). **Weapons and Armor cannot enter the Safe Pocket.** |

### 4.2 Rarity Tiers & Compressed Power Curve
* **Skill > Gear Compression:** Total effective combat power from **Common (T1)** to **Mythic (T5)** is tightly budgeted—base EHP/Damage scales within a **~25–30% total band**, and **Randomized Deterministic Perks** (evaluated inside `combat_core`) primarily shape build tempo and situational utility rather than creating runaway stat-checks. Mobility affixes (such as `+Move Speed` and `+Move Speed after Dodge`) carry strict per-character caps so ranged kiting never invalidates melee classes.

| Tier | Rarity | Base Stat Step | Random Perks | Special Rule |
|---:|---|---|---:|---|
| **T1** | **Common** (Grey) | `1.00×` Baseline | `0` | Includes the infinite free `0g` **Charter Starter Kit** (weapon + tunic + 2 minor potions). |
| **T2** | **Uncommon** (Green) | `~1.06×` | `1` | Rolls 1 core stat/utility perk. |
| **T3** | **Magic** (Blue) | `~1.13×` | `2` | Workhorse mid-tier kit. |
| **T4** | **Rare** (Purple) | `~1.21×` | `3` | Can roll conditional combat perks (e.g., post-dodge haste, cooldown cut). |
| **T5** | **Mythic** (Gold/Crimson) | `~1.28×` (Cap) | `3 + 1 Signature` | Includes **1 Named MOBA-Item Passive** (e.g., *Spellblade*, *Phantom Step*, *Rift Executioner*). |

* **Initial Core Perk Pool (~10–12 High-Impact Affixes):** `+Max Health`, `+Armor Rating`, `+Move Speed` *(strictly capped)*, `+Stamina Max`, `+Stamina Regen`, `-Skill Cooldown %`, `+Light Attack Damage %`, `+Heavy Attack Damage %`, `+Life on Kill`, `+Move Speed after Dodge` *(capped duration)*. *(Tank vs. glass-cannon vs. ability-haste builds emerge naturally from perk rolls without armor sub-types.)*

### 4.3 Death-Only Gear Durability ("Durability Lives")
* **Reward Surviving, Retire Fallen Gear:** Players are never taxed or punished for *using* their favorite Mythic while winning fights. Gear experiences **zero durability decay during normal PvE/PvP combat and successful extractions**.
* **How It Works:**
  1. Weapons and Armor spawn with **`3` or `4` Durability Lives** (e.g., `3 / 3` or `4 / 4`).
  2. **Death-Only Loss:** An item loses **1 Durability Life** *only* when the player wearing it is **eliminated in a raid**—whether looted by a killer or carried out by a squadmate.
  3. When an item loses its final life (`0` remaining) on death, it **shatters into a clean Gold scrap payout** rather than remaining lootable.
  4. **Why This Works:** A god-roll Mythic lasts *indefinitely* in the hands of a skilled survivor (eliminating gear fear), yet naturally exits the economy after changing hands `3–4` times across PvP deaths—keeping loot drops and the Player Market healthy throughout each season.

---

## 5. Death Floor, Found-in-Raid Rules & Player-Driven Economy

### 5.1 Simple Death Floor (Zero Insurance Friction)
* **No Pre-Raid Insurance:** Tarkov-style pre-raid insurance menus, mailbox wait timers, and Trios bush-hiding ("insurance fraud") are intentionally omitted.
* **Three-Part Safety Floor:**
  1. **Infinite Free Starter Kit:** Any class entering a raid without a weapon/chest receives the free `0g` Common Charter Kit automatically—eliminating naked-run misery.
  2. **Safe Pocket (`1 → 3` slots):** Protects keys, consumables, and personal valuables on death (stripped of the `Extracted` Market tag).
  3. **Physical Squad Recovery:** Surviving Trios teammates can carry a fallen friend's gear out of the raid (minus 1 Durability Life from the death) to hand back next match. Any gear left behind when the raid closes is permanently removed from the economy.

### 5.2 Found-in-Raid (`Extracted`) Tag, Player Market & Crafting-Free Economy
* **No Multi-Material Crafting Bloat:** There is no complex salvage-and-craft ingredient matrix. Unwanted gear simply sells to Merchants/Market or scraps directly for **Gold**.
* **`Extracted` (Found-in-Raid) Requirement:** Only items **extracted alive from a raid** retain the `Extracted` tag required to list on the **Player Market** or complete extract-required story quests. Items kept in a Safe Pocket upon death or brought into a raid from a player's Vault lose the `Extracted` tag—killing zero-risk suicide farming, Market flipping, and RMT laundering.
* **Authoritative Player Market:** Verified Raider accounts list and buy `Extracted` random-perk armor, off-class Rare/Mythic weapons, keys, consumables, and Sanctuary upgrade valuables for Gold. Listing slot caps and transaction tax (`15% → 6%`) are governed by the player's **Trade Post** station in the Sanctuary.
* **NPC Merchants:** Provide Level-1 access to baseline potions and tactical gadgets (Vision Flares, Smoke Vials), gear scrapping, quest turn-ins, and **Class-Level Weapon Requisitions** (up to Rare tier so Mythics stay exciting raid drops & Market chases).

---

## 6. Progression: Class Mastery, Sanctuary Hideout & Quests

### 6.1 Class Mastery (`Level 1 → 20` Per Class — Permanent & Zero PvP Stat Inflation)
* Leveling a class **never** grants unconstrained raw stat advantages over a Level 1 player, **never resets across Seasons**, and **looted/bought gear never has a level requirement to equip** *(planned Passive & Stat Skill Trees in §3.4 operate strictly within tight PvP caps)*.
* Deterministic Raid XP ([combat_core/include/combat/progression.h](../combat_core/include/combat/progression.h)) rewards monster KOs, player takedowns, first-time chest/body loot, a **flat + percentage Extraction Bonus**, or partial kept XP (`~40%`) on death.
* **Class Level Unlock Track:**
  * **Lv 5 / 10 / 15:** Unlocks purchasing baseline **Uncommon / Magic / Rare** weapons for that class directly from the Armory Merchant (giving reliable fallback access while raid drops & Market hold multi-perk Rare/Mythic god-rolls).
  * **Even Levels:** Gold & consumable milestone caches + class emblems.
  * **Lv 20 (Max Cap):** Unlocks the earnable-only **Class Mastery Cosmetic Skin (`skinId`)** & Mastery Weapon Skin; overflow XP accrues unlimited **Champion Mastery Ranks**.

### 6.2 The Sanctuary (Permanent 6-Station Crafting-Free Hideout)
Your **Sanctuary** is your **permanent, account-wide ratchet of progress**—it **never resets between Seasons** and grants **zero direct PvP combat stats**. Stations upgrade using **Gold + Found-in-Raid Valuables / Boss Trophies**:

| Hideout Station | Tiers | Permanent Account-Wide Benefit (Zero PvP Stat Creep) |
|---|---:|---|
| **1. The Vault** | `1 → 4` | Expands Shared Stash capacity (`60 → 100 → 150 → 220 slots`). |
| **2. Ward Shrine** | `1 → 3` | Expands **Safe Pocket (`1 → 2 → 3 slots`)** and increases post-death kept XP (`40% → 48% → 55%`). |
| **3. Armory Bench** | `1 → 3` | Boosts **Gold scrap return** on unwanted gear and discounts Armory Merchant requisitions. |
| **4. Trade Post** | `1 → 3` | Unlocks concurrent **Player Market listing slots (`2 → 5 → 10`)** and lowers Market tax (`15% → 10% → 6%`). |
| **5. Apothecary** | `1 → 3` | Discounts Healing Potions, Stims, **Vision Flares**, and **Smoke Vials** *(all unlocked at Level 1 for every player)*. |
| **6. Scout Roost** | `1 → 3` | Dispatches passive real-time NPC scavengers (`2h / 8h` timers) returning non-Market consumables and Sanctuary upgrade curios. |

### 6.3 Story, Factions & High-Impact Quests
* **World Premise:** The **Riftide** shattered reality into unstable pocket ruins rich in relics and haunted by Rupture Revenants. Your Sanctuary sits on the fracture's rim.
  * **The world is ending.** Ruptures keep tearing open and spilling Rupture Revenants into what is left of the world. **Raiders** dive through them to clear the monsters, **close or stabilise the ruptures**, take what relics they can carry, and get out before the rift takes them.
  * **Raiders are survivors, not a guild.** There is no guild, order or company in the fiction; the Sanctuary is a refuge, and the four Faction Contacts are independent survivors with their own agendas. UI copy and quests use this framing ("Sanctuary", "raider", "rupture"), never "guild".
* **4 Faction Contacts (*Hades*-Style Concise Dialogue Beats):**
  1. *The Charter Warden* (order, Vault & Ward Shrine progression)
  2. *The Foundry Smith* (weapons, Armory Bench mastery, boss hunting)
  3. *The Rift Scholar* (lore anomalies, Apothecary gadgets, dungeon keys)
  4. *The Black-Market Broker* (Trade Post upgrades, PvP bounties, high-risk heists)
* **In-Raid Story Quests:** Focus on interactive flashpoints (*"Activate the Sunken Bell Altar, survive the 20s acoustic wave, and extract alive with the Resonant Core"*) rather than tedious grind counters. Rewards grant **Merchant stock unlocks, Boss Keys, Sanctuary relics, and Skins**.
* **The Sunken Bell (Shared Squad Objective · [SPEC-0024](specs/0024-sunken-bell-shared-objective.md)):** An optional loud gamble beside quiet loot, prototyped first on one existing Frontier map (**Rupture Valley, North Bell Chapel**). A squad either loots the chapel's reliquary chest quietly or rings the Bell for a bigger, shared reward that tells nearby rivals where it is.
  * **Ring & Hold:** From raid minute `2`, any raider channels the Bell for `3s`. Its toll is heard, by direction only, within `120m` and wakes the nearby monster packs. A shared `20s` meter fills while at least one standing raider of any squad is inside the `6m` circle (a rival inside does not pause it) and drains while nobody is; at `0` the attempt fails. `2` attempts per raid, `30s` apart.
  * **Split Hoard (*ARC Raiders*-style):** On success the Bell breaks open into a loot container holding `4` pieces: `1` guaranteed **Resonant Core** plus `3` draws that are each a **Resonant Shard** or, `1 in 6`, another Core. Each raider carries at most `1` piece, so the whole squad gets a share and a leftover piece tempts rivals.
  * **Regular Items, Short Track:** Pieces are ordinary valuables: no carrier slow-down, handoff by dropping on the floor, normal body loot and disconnect rules, and never allowed in the Safe Pocket. For `60s` after the Bell breaks open, every Core carrier pulses its direction (no distance) every `10s` to raiders within `120m`; after that, Cores are silent. Shards never pulse. Nothing appears on the minimap or the full map.
  * **Rewards & Credit:** Extracted pieces keep the `Extracted` tag for the Player Market (Core `800g`, Shard `200g`) and feed Merchant barters (Core → a Rare class weapon; `2` Shards → a Magic weapon). Bell contract credit is paid once per raid to each participant (`≥5s` in the circle, the ringer, or a piece taker) who **extracts alive** while their squad extracts a found-in-raid piece. Fallen raiders get no credit.

---

## 7. Macro Raid Maps, Matchmaking & Difficulty Escalation

### 7.1 Match Structure & Fair Queues
* **Raid Duration:** **`12–15 minutes`** per match.
* **Lobby Size:** **`12–15 players`** per raid (`combat_core` supports `kMaxPlayers = 32` ceiling, tuned to `12–15` for fast queues and clean skirmish pacing without constant third-partying).
* **Two Dedicated Queues:**
  1. **Solos Queue:** **`12` solo raiders** (clean 1v1 / 1v1v1 tactical ecosystem with breathing room between POIs).
  2. **Trios Queue:** **`4–5` squads of 3 (`12–15` players)** (classic MOBA 3-man teamcomp skirmishes; supports squad-fill and optional off-peak bot-fill on Frontier maps only so High-Risk economies cannot be bot-farmed).

### 7.2 Open Gear Entry & Multi-POI Macro Maps
* **Any Gear Allowed Anywhere:** Zero gear-score bans—preserving "Zero-to-Hero" giant-slayer jackpots and instant matchmaking. Natural economic gravity pulls Mythic squads toward harder maps where high-tier chests and Bosses justify the risk.
* **MOBA-Scale Macro Footprints (`~220m × 220m+` on the `2.0m` Map Studio Grid):**
  * **6–8 Named POIs per Map:** Outer perimeter spawn camps, flanking jungle/ruin lanes with LOS blockers, mid-tier contested vaults, and a central high-danger Boss Sanctum.
  * **Staggered & Contested 2-Stage Extraction Portals (*Arc Raiders* Style):** Outer early portals vs. central/late portals use a thrilling two-stage contested sequence:
    1. **Trigger & 60s Loud Charge (`SEAM_CHARGING`, `charge_ticks = 3600`):** Any live raider triggers a dormant portal (`[F]`), igniting a surging, floor-visible glowing beacon and emitting a loud positional audio alert whose volume falls off linearly to silence at `sound_m = 180m`. The portal is **not** marked on the minimap or the full map: raiders find it by its beacon and its sound. (The minimap and the full map (`M`) show map layout, your squad and squad pings only; click the full map to ping a spot for your squad.) The portal must charge for **1 minute (60 seconds)** to stabilize while raiders defend or contest the perimeter.
    2. **Stabilized (`SEAM_OPEN`) & 5s Group Circle Extract (`channel_ticks = 300`, `extract_radius_m = 3.0m`):** Once stabilized (open for `60s`), a raider must return to the portal and **touch/channel it for 5 seconds** (interruptible by damage, movement, commands, KO, or leaving reach). Completing the 5s channel immediately extracts **every live player (standing or downed) inside the portal's `3.0m` area circle** at once, then collapses the portal into cooldown (`shut_ticks = 7200`).
* **Map Difficulty Ladder:**
  * **Frontier Maps** *(e.g., Sunken Ruins / Rupture Valley)*: Open to all accounts (including free Web/Steam players), moderate PvE, accessible sightlines and extracts, Common–Magic heavy tables with central Rare chests.
  * **High-Risk Maps** *(e.g., Obsidian Citadel)*: Requires a **Verified Raider** account; lethal Rupture Revenant elite packs, tighter chokes, Keyed Reliquaries, and Pinnacle Vault Bosses dropping Rare & Mythic loot + T3 Sanctuary trophies.
  * **Dynamic "Rift Storms" (Live Modifiers):** Rotating 45-minute map conditions (*Eclipse Fog* shrinking vision radius so Vision Flares shine, *Citadel Boss Awakening*, *Relic Surge*).

---

## 8. Soft Seasons, Monetization & Anti-Cheat Integrity

### 8.1 Soft Seasonal Wipes ("Rift Cycles" — Every 3–4 Months)
Rather than fracturing queues into separate Seasonal/Eternal servers or forcing casual players to re-grind their Sanctuary Hideout from scratch, Riftide runs unified **3–4 Month Rift Cycles**:

| Resets Each Season (Fresh Economy & Wipe-Day Hype) | Stays Permanent Forever (Respects Player Time) |
|---|---|
| • Vault Gear & Equipped Loadouts<br>• Gold & Active Player Market Listings<br>• Seasonal Faction Quests & Competitive Rank | • **Sanctuary Hideout Stations** (all 6 station tiers)<br>• **Unlocked Hero Classes & Class Mastery (`1 → 20`)**<br>• **All Cosmetics, Mastery Skins, Prestige Titles & Season Rewards** |

* **Why This Works:** Day 1 of every Season gives every player a fair, fresh-loot start and triggers major player-return spikes alongside a new Hero, Map, Rift Storm, or Mythic Passive set—while Death-Only Durability keeps the Market clean *within* the season and permanent Sanctuary/Mastery progression respects casual players' time.
* **Optional Seasonal Prestige Milestones:** Players who complete endgame Seasonal Expeditions earn permanent **Prestige Skins, Nameplate Frames, and Titles** without deleting their Sanctuary.

### 8.2 Fair Monetization (Zero Pay-to-Win)
* **Strict No-P2W Pledge:** Riftide never sells Gold, combat gear, extra Safe Pocket slots, or power consumables.
* **Revenue Pillars:**
  1. **Seasonal Packs / Battle Pass (`~$10` per Rift Cycle):** Themed Hero Skins, Weapon Skins, Extraction Tear VFX, Emotes, Titles, and Sanctuary courtyard themes earned through play.
  2. **Cosmetic Shop (the hub's Store):** Curated Hero Skins (`skinId`), Weapon Skins, and VFX packs. **Class Lv 20 Mastery Skins** and **Seasonal Prestige Skins** remain strictly earnable in-game only. **Skins are never bought with Gold.** Starter skins are owned from the start. A skin is bought in the Store and equipped per hero on the Class screen. Store prices and the payment path are not decided yet ([SPEC-0016](specs/0016-list-and-ledger-screens.md) §3.4).
  3. **One-Time Verified Raider Pass (`~$10–$15`, optional F2P upgrade / Steam Verified path):** Unlocks High-Risk Maps, Player Market listings, and Seasonal Ranked (bundled with the current Season Pack), serving simultaneously as a clean monetization ramp and an anti-cheat/anti-RMT barrier while keeping Frontier maps free-to-try on Web and Steam.

### 8.3 Competitive Integrity & Anti-Cheat Architecture
1. **Server-Authoritative `combat_core`:** Clients transmit inputs only (movement, aim, ability triggers); the server executes deterministic `combat_core` ticks—preventing speedhacks, cooldown spoofing, damage manipulation, and item duplication across Web and Steam alike.
2. **Server-Side LOS / Fog-of-War Culling:** The server uses `World::line_clear()` to withhold enemy coordinates and unopened container/body inventories until revealed by LOS, hearing radius, or Vision Flares—making wallhacks, ESP, and loot-radar impossible even in browser DevTools.
3. **Anti-RMT & Account Friction:** High-Risk Maps and Player Market trading require a **Verified Raider** account; only `Extracted` items can be listed on the Market; Vault-brought gear shared with friends remains usable in combat without Market-laundering eligibility; server telemetry flags anomalous drop-trading patterns.

### 8.4 Horizontal Endgame & Live-Ops Expansion
1. **God-Roll Perk & Mythic Chase:** Hunting and trading `Extracted` 3-perk + Signature-Passive Mythic combinations each Season (*Cooldown-Reset Assassin Ranger*, *Juggernaut Frontline Mage*).
2. **Keyed Pinnacle Bosses (PvEvP Flashpoints):** Multi-phase mechanical bosses requiring looted/bought Boss Sigils—fighting dodgeable boss patterns while guarding doorways against rival squads.
3. **Plug-and-Play Seasonal Releases:** New Hero Classes (1 hero rig + 5 weapon GLBs + 1 fixed kit), New Macro Maps, New Mythic Passives, and New Rift Storms.

---

## 9. Visual Direction — Modular Stylized Painterly Dark-Fantasy

Locked baseline per [asset_pipeline/style_bible.md](../asset_pipeline/style_bible.md) & [asset_pipeline/riftide_asset_moodboard.html](../asset_pipeline/riftide_asset_moodboard.html), engineered for **effortless future restyling**:

* **Current Visual Pillars:**
  1. ***Death's Door* Sculptural Matte Geometry:** Broad beveled planes (`0.78–0.92` roughness), clean silhouettes at 80–150px, zero noisy micro-grit or heavy environment ink outlines.
  2. ***Hades II × League's Summoner's Rift* Value Hierarchy:** Calm, low-contrast walkable ground planes so MOBA skillshots, `#EA665D` telegraphs, `#41D4D1` Rift tears, rarity trim/aura gear cues, Mythic weapons, and Hero Skins pop instantaneously at 60 FPS across Steam and Web.
  3. ***Vaultbreakers* ~46° Framing & Real-Time LOS Fog of War:** Soft directional shadows + real-time wall/pillar occlusion shadows.
* **Built-In Flexibility Contract (Easy Future Tone/Style Shifts):**
  * **Hot-Swappable Palettes & Shader Profiles:** Colors, lighting contrast, shadow tinting, and material families live in JSON configs (`palette_*.json`, `material_families_*.json`, `profiles_v2.json`) rather than baked textures.
  * **Zero-Drift Drop-In GLB Replacement:** Every tile, prop, hero, and socket-baked weapon obeys strict dimension/pivot contracts verified by `python3 -m asset_pipeline verify-measurements`—meaning art passes, new biomes, or tonal pivots drop in with **zero `combat_core` collision drift or gameplay rewrites**.
* **UI Kit (Riftcut):** Hub and raid UI use one kit: shared type tokens, and the §4.2 rarity colours on every item tile ([SPEC-0011](specs/0011-ui-tokens-and-rarity-language.md), [SPEC-0012](specs/0012-item-slot-component.md)). **The centre of the raid screen stays clear:** in-progress actions show in one action bar above the kit bar, and a refusal is pinned beside the control that was used ([SPEC-0013](specs/0013-kit-bar-and-tactical-belt.md), [SPEC-0017](specs/0017-action-bar-and-pinned-refusals.md), [SPEC-0018](specs/0018-raid-loot-side-panels-and-raid-density.md)).

---

## 10. Scalable Phased Execution Plan & Data Architecture

### 10.1 Four-Phase Build Ladder

| Phase | Goal | Scope Shipped |
|---|---|---|
| **Phase 1: Core Loop Foundation** | Playable online PC (Steam + Web) MOBA-Extraction beta | • **Hero Roster (`account_classes`)** for `Swordmaster`, `Ranger`, `Mage` + 1-click switch + Shared Vault/Gold<br>• Fixed MOBA active kits + infinite free Charter Kit + **Level-1 Vision Flares & Smoke Vials** *(Passive/Stat Skill Trees planned per §3.4)*<br>• **2-Stage Contested Extraction Portals** (60s loud/glowing charge + 5s stabilized touch extracting the area circle)<br>• `1 Weapon + 4 Unified Universal Armor (with rarity trim/aura cue) + 4 Belt + 1 Safe Pocket`<br>• 5 Rarities (`Common..Mythic`), ~10 deterministic Perks (capped mobility), **Death-Only Durability Lives (`3–4`)**<br>• `Extracted` (Found-in-Raid) tag + Player-to-Player Market + Merchants + Server-side LOS culling<br>• `Solos (12)` & `Trios (4–5 squads)` queues (`12–15 min` raids) across 2 open-entry maps |
| **Phase 2: Sanctuary & Progression** | Mid-term retention & Faction storytelling | • **Permanent 6-Station Sanctuary UI** (Vault, Ward Shrine `1→3` Safe Pocket, Armory Bench, Trade Post, Apothecary discounts, Scout Roost)<br>• **4 Faction Contacts** & interactive in-raid Quest chains + Class Lv `1→20` Merchant weapon unlocks & Mastery Skins<br>• **Verified Raider** account gate for High-Risk Maps & Market listings |
| **Phase 3: Macro Endgame & World Events** | Hour-100+ PvEvP replayability | • Expanded Named Mythic Passives & Keyed Pinnacle Boss Sanctums<br>• Rotating **Rift Storm** live map modifiers<br>• Walkable 3D Sanctuary courtyard with live DPS target dummy & themes |
| **Phase 4: Rift Cycles & Live-Ops Scale** | Sustainable seasonal cadence & platform expansion | • **3–4 Month Soft Seasons ("Rift Cycles")**, Season Packs, Cosmetic Shop & Seasonal Prestige Milestones<br>• Ongoing **New Hero Classes**, new Macro Maps, and High-Stakes Ranked Trials<br>• Optional **iOS/Android** evaluation with dedicated touch UX & input-fair matchmaking once PC loop is proven |

### 10.2 Canonical Data Schema Blueprint (Aligning Epic #9 / #23)
Setting up this schema once in Phase 1 supports Phases 2–4 with zero breaking migrations:
* **`accounts`:** `id (uuid PK)`, `callsign (citext UNIQUE)`, `verified_raider (bool)`, `gold (bigint)`, `stash_slots (int)`, `safe_pocket_slots (int)`, `hideout_stations (jsonb)`, `quest_state (jsonb)`, `unlocked_skins (text[])`, `prestige_rank (int)`, `active_class_id (text)`, `season_id (text)`.
* **`account_classes`:** `(account_id, class_id) PK` (internal IDs `'sword' | 'archer' | 'wizard' | ...` mapping to Swordmaster / Ranger / Mage), `level (1..20)`, `xp (bigint)`, `mastery_xp (bigint)`, `skin_id (text)`, `escrow_raid_id (uuid nullable)`.
* **`inventory_items`:** `uid (uuid PK)`, `owner_id (uuid FK)`, `location ('stash' | 'market' | 'mailbox' | 'class_worn' | 'class_bag' | 'safe_pocket' | 'escrow')`, `class_id (text nullable)`, `slot_index (int)`, `def_id (text)`, `rarity (int 1..5)`, `lives_remaining (int)`, `max_lives (int)`, `extracted (bool)`, `perks (int[])`, `mythic_passive_id (int nullable)`.
