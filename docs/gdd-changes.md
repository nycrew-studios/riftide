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

### 2026-12-11 — Execute Finisher & Crawl Cost Numbers (Section 3.3)
- **Before:** §3.3 said a downed rival can be executed with a "short" finisher and that crawling drains the bleed-out "faster", with no numbers, no kill credit and no rule for squadmates.
- **After:** The finisher is a `1.5s` hold (`down.execute_ticks = 90`), interrupted by moving, a hit, an attack or command, leaving reach, or the executor going down; an interrupted finisher leaves the rival down. A finish is credited to whoever downed the rival, as for a bleed-out or a finishing hit. A squadmate can only be revived, never executed. The finisher is refused while a revive runs on the target (Pablo, 2026-12-11). Crawling drains the bleed-out `1.5×` as fast as lying still (`down.crawl_bleed_permille = 1500`, bounds `1000–5000`). Both tunables are in `poses/balance.json`.
- **Why:** SPEC-0001 AC-7 and AC-8 need concrete numbers for the sim. `1.5s` matches the give-up hold and is long enough to punish, which is the Apex model the spec chose: a finisher that is stylish but costly. Crediting the downer keeps kill credit consistent with the other ways a downed player dies (#981). `1.5×` makes crawling a real trade (Arc Raiders' "don't scoot") without making a short crawl to cover fatal. All values are provisional until the AC-9 playtest.
### 2026-12-11 — Healing Stone Gates Stranger Revives & Speeds Squadmate Revives (Section 3.3)
- **Before:** §3.3 said any standing raider, squadmate or stranger, can revive with a 5s stationary channel. A stranger revive cost nothing and needed no item. A squadmate revive took the same 5s.
- **After:** §3.3 says a squadmate can be revived in 5s, or in 3s while the reviver carries a healing stone. A stranger can be revived only by a raider who carries a healing stone, on a 5s channel. The stone is used up when that revive completes. Details, tunables and acceptance criteria are in SPEC-0003. SPEC-0001 §3.2 (any standing raider may revive a stranger) is superseded for strangers.
- **Why:** Pablo, 2026-12-11: a stranger revive should only be enabled with a specific item, the healing stone. The item makes a stranger revive a deliberate choice that costs a resource, and rewards a squadmate revive with a faster recovery.

### 2026-12-11 — World Premise: Ruptures, Raiders and No Guild (Section 6.3)
- **Before:** §6.3 World Premise said only that the Riftide shattered reality into pocket ruins haunted by Rupture Revenants, with the Sanctuary on the fracture's rim. Why raiders dive, and who they are, was not stated. UI mock-ups had used a "guild" and "Guildhall" framing that the GDD never defined.
- **After:** §6.3 adds that the world is ending: ruptures keep opening and spilling Revenants, and raiders dive to clear them, close or stabilise the ruptures, take relics and get out. Raiders are survivors, not a guild; the Sanctuary is a refuge and the Faction Contacts are independent. UI copy and quests never say "guild".
- **Why:** Pablo, 2026-12-11, during the UI redesign (Riftcut design 2): the fiction should be the end of the world and the ruptures, not a guild. Putting it in the GDD keeps UI, quest and marketing copy consistent.

### 2026-12-11 — Downed Crawl Cost, Audible Revives, Execute Finisher & Heal-Over-Time Potions (Sections 3.3 & 4.1)
- **Before:** The GDD only said that fatal damage in Trios puts a player into a revivable Downed state. Crawl cost, who can revive, revive audibility and finishing a downed player were not specified, and in practice a downed rival was finished with ordinary hits. Healing Potions were listed without a heal model, and in the build they restored `300 HP` in a single tick (two code paths, one with no animation).
- **After:** §3.3 says that crawling drains the bleed-out faster, any standing raider may revive with a 5s stationary channel whose sound carries to enemies, and a downed rival can be executed with a short, committed finisher that can be interrupted. §4.1 makes Healing Potions heal over time: a short drink while walk-slowed (an interrupted drink keeps the potion), then `300 HP` over `5s`. Details, tunables and acceptance criteria are in SPEC-0001 and SPEC-0002.
- **Why:** Playtest feedback (2026-12-10): instant potions erased trades with no counter-play, and downing, reviving and finishing felt like "hold a button and it happens". Arc Raiders, Apex and Hunt: Showdown show that committed, audible, readable recovery creates tension and decisions. Pablo approved each point on 2026-12-11 (finisher yes, crawl cost yes, enemies hear revives yes, `300 HP / 5s` yes, slow rather than root while drinking).

### 2026-12-10 — Portal Alerts Are Audio-Only; Layout-Only Maps with Squad Pings (Section 2, Extraction Portals)
- **Before:** A triggered portal emitted a loud positional audio/minimap alert (`sound_m = 180m`); the minimap also marked portals, chests, loot piles, bodies, fights and sounds, and the audio alert never dropped below ~20% volume at any range.
- **After:** The portal's charge alert is audio-only, falling off linearly to silence at `sound_m = 180m`; portals are never drawn on any map. The minimap and the new full map (`M`, mute moved to `N`) show map layout, your squad and squad pings only; clicking the full map pings that spot for your squad (relayed by the raid host to teammates only).
- **Why:** Playtest feedback: a map that marks portals and loot removes the scouting and sound-reading the extraction contest depends on, and a volume floor made a distant portal sound near. Squad pings keep coordination without handing out intel.

### 2026-12-10 — 2-Stage Contested Extraction Portals & Planned Per-Class Passive/Stat Skill Trees (Sections 1, 2, 3.2, 3.4, 6.1, 7.2 & 10.1)

#### 1. 2-Stage Contested Extraction Portals — *Arc Raiders* Style (Sections 2, 7.2 & 10.1)
- **Before:** Extraction seams used a single 5-second touch channel on a dormant seam to open it for 20 seconds (`open_ticks = 1200`), after which any player walking within `1.5m` extracted automatically without a pre-stabilization alert window.
- **After:** Extraction portals now run a **2-stage contested sequence**: (1) triggering a dormant portal starts a **60-second stabilization charge** (`charge_ticks = 3600`) that emits a loud positional alert (`sound_m = 180m`, minimap ping) and intense vertical beacon glow so nearby raiders can contest; (2) once stabilized (`SEAM_OPEN`), a raider must touch/channel the portal for **5 seconds** (`channel_ticks = 300`, interruptible) to simultaneously extract **every live player (standing or downed) inside the `3.0m` area circle**, then collapse the portal into cooldown.
- **Why:** Makes extractions far more tense, readable, and rewarding for PvP skirmishes and coordinated squad escapes, while ensuring an entire Trio fits inside the extraction circle together.

#### 2. Per-Class Passive & Stat Skill Trees [Planned Concept] (Sections 1, 3.2, 3.4, 6.1 & 10.1)
- **Before:** Skill trees of any kind were marked permanently retired (`No Skill Trees`).
- **After:** Clarified that **Active MOBA Ability Kits (`LMB / RMB / Shift / Q / E / R`) remain 100% fixed and unlocked from Level 1**, while introducing a **planned Per-Class Passive & Stat Skill Tree** (§3.4) unlocked with Class Mastery and bounded by strict PvP stat ceilings (no uncapped move speed or hidden active skills) with free Sanctuary respecs.
- **Why:** Restores rewarding long-term class identity and subtle build customization for repeat raiders without breaking Level 1 PvP parity or MOBA opponent silhouette readability.

---

### 2026-12-09 — v1.1.0 Player-Experience, Economy, Seasons, Monetization & Anti-Cheat Hardening (Sections 1–10)

#### 1. Tighter Lobby Size & Raid Pacing (Sections 2, 7.1 & 10.1)
- **Before:** `21–30 players` per raid (`18–24` Solos or `7–10` Trios squads) lasting `15–20 minutes` on `~220m × 220m+` maps.
- **After:** **`12–15 players`** per raid (**`12` Solos** or **`4–5` Trios squads**) lasting **`12–15 minutes`** (keeping `kMaxPlayers = 32` as the engine ceiling), with optional off-peak bot-fill restricted to Frontier maps only.
- **Why:** Dramatically improves queue speed and concurrency resilience, eliminates constant spawn-rushing and third-party dogpiles on `220m × 220m` maps, and prevents High-Risk economies from being bot-farmed during off-peak hours.

#### 2. Visual Gear-Tier Readability, Mobility Perk Caps & Level-1 Vision Tools (Sections 3.3, 4.1, 4.2, 6.2 & 10.1)
- **Before:** Armor had zero visual cues on the hero silhouette, `+Move Speed` perks had no explicit stacking cap, Vision Flares & Smoke Vials were unlocked via the Apothecary Hideout station and deferred to Phase 2, and switching heroes kept off-class backpacks as separate storage.
- **After:** Added a **lightweight rarity-tinted trim/aura cue** plus nameplate tier pip for instant MOBA gear-tier readability without modeling separate armor meshes; added strict stacking caps on mobility perks (`+Move Speed`, `+Move Speed after Dodge`); made **Vision Flares and Smoke Vials unlocked at Level 1** (Apothecary provides discounts only) and pulled them into **Phase 1**; switching heroes now preserves worn loadout + Tactical Belt while depositing backpack loot into the Shared Vault.
- **Why:** Preserves MOBA combat readability in `2–3s` collapses, stops ranged classes from infinitely kiting no-block melee via uncapped Move Speed, ensures Phase 1 tests the real Fog-of-War & revive loop without veteran PvP gatekeeping, and closes the off-class mule stash exploit.

#### 3. Simpler Death Floor — Drop Pre-Raid Insurance & Keep Friend Sharing (Sections 2, 3.3, 5.1, 6.2 & 10.2)
- **Before:** Stacked 4 safety nets including pre-raid Tarkov Insurance ("Rift Ward", 15% Gold fee, unextracted mailbox return).
- **After:** Removed pre-raid Insurance completely (`insured` column retired). The death floor is now cleanly **Infinite Free Charter Kit + Safe Pocket (`1 → 3`) + Physical Squad Recovery**. Friends can freely carry fallen gear out or trade/gift gear in raid—loot found together in that raid keeps its `Extracted` tag, while Vault-brought gear shared with a squadmate remains freely usable in combat without Market-listing eligibility. **Ward Shrine** now expands Safe Pocket and boosts post-death kept XP (`40% → 48% → 55%`).
- **Why:** Eliminates pre-raid insurance chores, mailbox timers, and Trios bush-hiding "insurance fraud," makes heroic squad gear recovery genuinely meaningful, and naturally removes unlooted gear from the economy while keeping co-op friend gifting intact.

#### 4. Found-in-Raid (`Extracted`) Market & Quest Requirement (Sections 4.1, 5.2 & 10.2)
- **Before:** Any item in a player's Vault or saved in a Safe Pocket upon death could be listed on the Player Market or turned in for quests.
- **After:** Added an **`Extracted` (Found-in-Raid)** item flag (`extracted (bool)`). Only items extracted alive from a raid can be listed on the **Player Market** or turned in for extract-required story quests. Items kept in a Safe Pocket upon death (or brought in from a Vault and dropped to a squadmate) lose the `Extracted` tag (still usable personally or sellable to NPC Merchants for baseline Gold).
- **Why:** Eliminates zero-risk free-kit Safe-Pocket suicide farming, Market flipping, and RMT laundering without taking away Safe Pocket progression or friend gear sharing.

#### 5. Death-Only Durability ("Durability Lives") vs. Repair Max-Durability Decay (Sections 1, 4.3, 6.1, 6.2 & 10.2)
- **Before:** Weapons and Armor lost durability during normal combat hits and permanently lost Max Durability on every Gold repair, even for surviving players; Armory Merchant sold Base-Mythic weapons at Lv 20.
- **After:** Replaced repair decay with **Death-Only Durability Lives (`3–4` lives; `lives_remaining` / `max_lives`)**: gear suffers **zero decay while surviving and winning**, losing `1` life *only* when a wearer dies in raid and shattering into clean Gold scrap at `0` lives. **Armory Bench** now boosts Gold scrap return and discounts Merchant requisitions, and **Class Lv 5 / 10 / 15** Armory requisitions cap at **Rare** so Mythics remain exciting drops & Market chases.
- **Why:** Eliminates "too good to use" gear fear and repair taxes on god-roll Mythics while still ensuring even top-tier gear naturally retires after changing hands `3–4` times in PvP.

#### 6. Soft Seasonal Wipes ("Rift Cycles"), Fair Monetization, PC-First Platforms & Anti-Cheat (High Concept, Sections 1, 8, 10.1 & 10.2)
- **Before:** No mandatory wipes (relying solely on Voluntary Prestige), simultaneous Web + Steam + iOS/Android target, and no documented monetization or anti-cheat architecture.
- **After:** Adopted **3–4 Month Soft Seasons ("Rift Cycles")** resetting Vault gear, Gold, Market listings, and Seasonal Quests while keeping **Sanctuary Hideout stations, Hero Mastery (`1 → 20`), and Cosmetics permanent**; added a **Zero-P2W Monetization** plan (Season Packs, Cosmetic Shop, optional one-time **Verified Raider Pass**); locked **PC-First launch (Steam + Web instant-play funnel)** with **iOS/Android deferred**; and formalized **Anti-Cheat Architecture** (server-authoritative `combat_core`, server-side `World::line_clear()` LOS/loot culling, and Verified Raider gating for High-Risk Maps & Player Market).
- **Why:** Creates recurring Season-launch player spikes and fair fresh-start economies without punishing casual Sanctuary progression, aligns revenue directly with anti-cheat/anti-RMT account friction, avoids premature mobile input/UI fragmentation, and structurally eliminates speedhacks and wallhacks/ESP.

---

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
