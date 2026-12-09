# Riftide — GDD Change History (`gdd-changes.md`)

> **Mandatory Protocol:** Every modification to [docs/gdd.md](gdd.md) **must** record a new dated entry at the top of the `## Change Log` below containing explicit **Before**, **After**, and **Why** sections, followed by running `make gdd` (`cd web && npm run build-gdd`) so [docs/gdd.html](gdd.html) stays synchronized.

## Entry Template

```markdown
### YYYY-MM-DD — <Short Summary of Change> (<Section Reference>)
- **Before:** <Exact rule, number, or system behavior prior to this change.>
- **After:** <Exact new rule, number, or system behavior in docs/gdd.md.>
- **Why:** <Design, player-retention, readability, economy, or scalability rationale behind the decision.>
```

---

## Change Log

### 2026-12-09 — v1.0.0 Canonical MOBA-Extraction GDD Baseline (Sections 1–10)

#### 1. Hero Roster vs. Multi-Character Alt Slots (Section 3.1 & Section 10.2)
- **Before:** Account progression followed a *Dark and Darker*-style multi-character slot roster (`1 Account -> N Named Characters` with manual character creation/deletion and isolated character progression).
- **After:** `1 Class = 1 Hero` (`account_classes` keyed by `(account_id, class_id)`). One account Callsign has 1-click Sanctuary switching across all classes (**Swordmaster**, **Ranger**, **Mage**, and future heroes), backed by a **100% Shared Vault, Gold, and Hideout**, while each class keeps its own persistent worn mannequin, backpack, `skinId`, and Class Mastery Level (`1 → 20`).
- **Why:** Eliminates alt-character management friction and makes off-class rare/mythic weapon drops immediately exciting—players can either switch heroes in one click to wield a drop or sell it on the Player Market.

#### 2. Fixed MOBA Champion Kits vs. Skill Trees (Section 3.2)
- **Before:** Classes earned skill points per level to spend across multi-row passive/modifier skill trees (`poses/skills/*.json`).
- **After:** Skill trees and `GUARD` blocking are retired. Every class uses a **100% fixed MOBA ability kit** active from Level 1 (`Innate Passive`, `LMB` Light Chain, `RMB` Heavy Attack, `Shift` Mobility, `Q/E` Tactical Skills, `R` Ultimate). Conditional combat modifiers move onto gear perks instead.
- **Why:** Guarantees instant PvP combat readability (seeing an enemy class immediately tells you their exact threats and cooldown windows, like *League of Legends*) and cuts new-class production scope dramatically so new Heroes can ship faster.

#### 3. Streamlined Unified Universal Armor vs. 17-Slot Class/Weight-Split Gear (Section 4.1 & 4.2)
- **Before:** 17 worn slots (`raid.h`) with class-restricted armor pieces, Light/Medium/Heavy armor sub-types, necklaces, and dual rings across 2 rarities (`common`, `rare`).
- **After:** Streamlined loadout of **`1 Class-Unique 3D Weapon + 4 Unified Universal Armor (Helmet, Chest-piece, Gloves, Boots) + 4 Tactical Belt Quick-Slots + Safe Pocket`** (Relics and Light/Medium/Heavy armor sub-types omitted) across **5 Rarity Tiers** (`Common`, `Uncommon`, `Magic`, `Rare`, `Mythic`) with compressed base stats (`~25–30%` total spread) and `0 → 3` randomized deterministic perks (`+1 Named Signature Passive` on Mythic).
- **Why:** Keeps body looting readable in under 2 seconds mid-fight, avoids 3× item-table bloat while still allowing tank vs. mobility builds via perks, and leverages weapon-only 3D swaps so universal armor requires zero extra 3D modeling per class.

#### 4. Durability Decay + Player Market vs. Crafting Trees & Mandatory Wipes (Section 4.3, 5.2 & 8)
- **Before:** Undecided between self-found crafting/salvaging matrices, durability removal, and seasonal mandatory wipes.
- **After:** Retained **Player-to-Player Market** + **Tarkov-style Max-Durability Decay on Repair** (repairs cost Gold and permanently shave Max Durability until worn-out gear is scrapped for Gold), paired with a **6-station crafting-free Sanctuary Hideout** and **No Mandatory Wipes + Voluntary Prestige Expeditions**.
- **Why:** Multi-material crafting trees add heavy balancing complexity; Max-Durability decay naturally forces even undefeated squads to rotate gear and drains old Mythics out of circulation, keeping the Player Market healthy indefinitely without forcing casual players through mandatory wipes.

#### 5. Pure Unextracted Insurance & Physical Squad Recovery (Section 3.3 & 5.1)
- **Before:** Considered partial Gold/salvage insurance payouts when insured items were stolen, plus Soul-Shard teammate weapon recovery.
- **After:** **Pure Tarkov Insurance** (returns *only* insured items left unextracted when the raid closes; pays nothing if another player extracts with the item) and **Physical Squad Recovery** (downed teammates can be revived, or if eliminated, surviving friends must physically make bag space to carry their weapon out).
- **Why:** Prevents currency/item inflation on PvP kills and creates authentic, high-tension inventory trade-offs when rescuing a fallen friend's prized weapon.

#### 6. Macro Raid Scale, Punishing 3v1 TTK & Open Map Entry (Section 3.3 & 7)
- **Before:** Compact 5-room dungeon arenas (`~48m × 44m`, up to 16–24 players) and proposed Magic-tier gear caps on starter maps.
- **After:** **`15–20 minute` macro raids** with **`21–30 players`** (`combat_core` `kMaxPlayers = 32`) split into fair **Solos** and **Trios** queues on multi-POI maps (`~220m × 220m+`), **Open Gear Entry** on all maps, and MOBA "face-check" TTK (`~5–7s` 1v1 duels, `~2–3s` 3v1 focus-fire punishment).
- **Why:** Open gear entry preserves "Zero-to-Hero" giant-slayer jackpots and avoids matchmaking fragmentation, while lethal 3v1 focus-fire rewards MOBA positioning, Fog-of-War discipline, sound awareness, and Vision Flares.

#### 7. Flexible Stylized Painterly Dark-Fantasy Visual Contract (Section 9)
- **Before:** Art style existed in `asset_pipeline/style_bible.md` separately from a unified GDD.
- **After:** Locked the *Death's Door × Hades II × League's Summoner's Rift* matte sculptural aesthetic as the GDD baseline while formally mandating JSON-decoupled biome palettes, shader profiles, and machine-checked GLB measurement contracts (`verify-measurements`).
- **Why:** Delivers top-tier 30-player skillshot readability at 60 FPS across Web/Steam/Mobile while ensuring future tonal or visual shifts require zero collision or gameplay rewrites.
