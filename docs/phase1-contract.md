# Riftide Phase 1 Frozen Shared Contract (Epics #23, #24, #25, #26)

> **Status:** FROZEN for Phase 1 parallel implementation (`docs/gdd.md` v1.1 & `docs/gdd-changes.md`).  
> **Single Source of Truth Files:**
> - C++20 (`combat_core` / `netcode` / `wasm`): [`combat_core/include/combat/phase1_contract.h`](../combat_core/include/combat/phase1_contract.h)
> - TypeScript (`web/src/`): [`web/src/shared/phase1Contract.ts`](../web/src/shared/phase1Contract.ts)
> - Node ESM (`deploy/`): [`deploy/phase1-contract.mjs`](../deploy/phase1-contract.mjs)
> - Cross-stack parity test: [`web/tests/phase1Contract.spec.ts`](../web/tests/phase1Contract.spec.ts)

No Epic worktree may drift from or modify these frozen contract definitions without re-syncing all three language mirrors and passing `web/tests/phase1Contract.spec.ts`.

---

## 1. Classes (`class_id`)
- `'sword'` — **Swordmaster** (2H Greatsword)
- `'archer'` — **Ranger** (Bow)
- `'wizard'` — **Mage** (Staff)

## 2. Worn Loadout Slots (`WornSlot` / `slot_index`)
| `slot_index` | Name | Category | Rules |
|---:|---|---|---|
| `0` | `weapon` | Primary Weapon | Class-unique 3D primary weapon (no shield/offhand) |
| `1` | `head` | Universal Armor | Helmet (all classes) |
| `2` | `body` | Universal Armor | Chest-piece (all classes) |
| `3` | `hands` | Universal Armor | Gloves (all classes) |
| `4` | `feet` | Universal Armor | Boots (all classes) |
| `5` | `utility_1` | Tactical Belt | Quick-slot 1 (potions, stims, Vision Flares, Smoke Vials) |
| `6` | `utility_2` | Tactical Belt | Quick-slot 2 (potions, stims, Vision Flares, Smoke Vials) |
| `7` | `utility_3` | Tactical Belt | Quick-slot 3 (potions, stims, Vision Flares, Smoke Vials) |
| `8` | `utility_4` | Tactical Belt | Quick-slot 4 (potions, stims, Vision Flares, Smoke Vials) |

- **Safe Pocket (`1..3` slots) & Backpack:** Weapons and armor are **strictly prohibited from Safe Pocket**.

## 3. Five Rarity Tiers (`rarity` `1..5` in DB/JSON; `RARITY_COMMON..RARITY_MYTHIC` in `combat_core`)
| `rarity` | Name | `combat_core` Enum | Base Stat Step | Random Perks | Mythic Signature Passive |
|---:|---|---|---:|---:|---|
| `1` | Common | `RARITY_COMMON` | `1.00x` (`1000` permille) | `0` | No (`0` / `null`) |
| `2` | Uncommon | `RARITY_UNCOMMON` | `~1.06x` (`1060` permille) | `1` | No (`0` / `null`) |
| `3` | Magic | `RARITY_MAGIC` | `~1.13x` (`1130` permille) | `2` | No (`0` / `null`) |
| `4` | Rare | `RARITY_RARE` | `~1.21x` (`1210` permille) | `3` | No (`0` / `null`) |
| `5` | Mythic | `RARITY_MYTHIC` | `~1.28x` (`1280` permille) | `3` | Yes (`1..3`) |

## 4. Deterministic Core Perks (`perks int[]`, IDs `1..10`)
| ID | Key | Display Label | Stacking Rule |
|---:|---|---|---|
| `1` | `max_health` | `+Max Health` | Additive |
| `2` | `armor_rating` | `+Armor Rating` | Additive |
| `3` | `move_speed` | `+Move Speed` | **Strictly capped per character (`kMaxMoveSpeedPerkPermille = 80`)** |
| `4` | `stamina_max` | `+Stamina Max` | Additive |
| `5` | `stamina_regen` | `+Stamina Regen` | Additive |
| `6` | `skill_cooldown_pct` | `-Skill Cooldown %` | Additive / capped cooldown reduction |
| `7` | `light_attack_damage_pct` | `+Light Attack Damage %` | Additive |
| `8` | `heavy_attack_damage_pct` | `+Heavy Attack Damage %` | Additive |
| `9` | `life_on_kill` | `+Life on Kill` | Additive |
| `10` | `move_speed_after_dodge` | `+Move Speed after Dodge` | **Strictly capped per character (`kMaxPostDodgeSpeedPermille = 120`, `kMaxPostDodgeSpeedTicks = 90`)** |

## 5. Launch Mythic Signature Passives (`mythic_passive_id int nullable`, IDs `1..3`)
| ID | Key | Display Name |
|---:|---|---|
| `1` | `spellblade` | *Spellblade* |
| `2` | `phantom_step` | *Phantom Step* |
| `3` | `rift_executioner` | *Rift Executioner* |

## 6. Death-Only Durability Lives & `Extracted` Flag (Zero Pre-Raid Insurance)
- **Durability Lives (`lives_remaining` / `max_lives`):**
  - Weapons and armor spawn with `3..4` Durability Lives (`kMinDurabilityLives = 3`, `kMaxDurabilityLives = 4`).
  - **Zero wear** on survival, combat hits, or successful extraction (`kExtractLifeLoss = 0`).
  - Loses **1 Durability Life** (`kDeathLifeLoss = 1`) **only** when the wearer is eliminated in raid.
  - Hitting `0` (`kShatterLives = 0`) remaining lives on death **shatters the item into a Gold scrap payout** rather than remaining lootable.
  - Zero pre-raid insurance (`insured` column retired).
- **`Extracted` Flag (`extracted (bool)`):**
  - `true` when extracted alive (required for Player Market listing and extract-required quests).
  - `false` if saved via Safe Pocket on death.
  - `false` if brought from a player's Vault and dropped to a squadmate (still freely usable in combat or sellable to NPC Merchants for baseline Gold).
  - Same-raid found loot shared with a squadmate before extraction retains `extracted = true`.

## 7. Item Locations (`inventory_items.location`)
- Valid values: `'stash' | 'market' | 'mailbox' | 'class_worn' | 'class_bag' | 'safe_pocket' | 'escrow'`
- **Hero Switch Rule:** On hero switch, `class_worn` (`0..4`) + `utility_1..4` (`5..8`) stay on the class; `class_bag` items deposit into `'stash'`.

## 8. Macro Raid Queue & Match Sizing (GDD v1.1 §§7.1, 10.1)
- Engine ceiling: `kEngineMaxPlayers = 32`
- **Solos Queue:** `12` solo raiders (`squad_size = 1`), `12–15 min` match (`720–900s`).
- **Trios Queue:** `4–5` squads of `3` (`12–15` players), `12–15 min` match (`720–900s`).
- **Open Gear Entry:** Zero gear-score caps or bracket bans on any map.
- **Bot-Fill:** Restricted to **Frontier maps only**; High-Risk maps (`obsidian_citadel`) strictly forbid bot-fill.

---

## 9. Exclusive Per-Epic Worktree Ownership Matrix

| Epic | Issue | Owned Surface | Explicitly Forbidden |
|---|---|---|---|
| **Epic 10** | `#24` | `deploy/Dockerfile`, `deploy/docker-compose.yml`, `deploy/Caddyfile`, `deploy/start-online.sh`, `deploy/riftide-gateway.mjs`, `deploy/README.md`, NEW `deploy/telemetry-store.mjs`, `deploy/drain-deploy.sh`, `deploy/backup.sh`, `deploy/load-soak.mjs`, `deploy/systemd/riftide.service`, `.github/workflows/*`, `netcode/include/net/los_culling.h`, `netcode/src/los_culling.cpp`, `netcode/tests/los_culling_test.cpp`, `netcode/include/net/raid_host.h`, `netcode/src/raid_host.cpp`, `netcode/server/main.cpp`, `netcode/soak/*`, `supabase/migrations/20261209000003_*`, NEW `web/src/ui/feedbackModal.ts` | `deploy/supabase-store.mjs`, `supabase/migrations/*000002*`, `combat_core/**`, `poses/**`, `web/maps/**`, `web/src/meta/**`, `web/src/ui/meta/**`, `netcode/src/lobby.cpp`, `netcode/src/saves*.cpp` / `account*.cpp` / `market.cpp` |
| **Epic 11** | `#25` | `web/maps/**`, `web/public/maps/**`, `web/tools/*map*`, `web/tools/gen_*`, `poses/net.json`, `netcode/include/net/lobby.h`, `netcode/src/lobby.cpp`, `netcode/src/raid_starter.cpp`, `netcode/tests/lobby_test.cpp`, NEW `netcode/tests/queues_test.cpp`, `web/src/world/map*.ts`, `web/src/actors/actorView.ts`, NEW `web/src/actors/gearTierCue.ts`, `web/src/ui/hud.ts`, `web/src/ui/lootDrawer.ts`, `web/src/ui/inventoryGrid.ts`, `web/src/ui/itemTooltip.ts`, `web/src/style.css`, NEW `web/src/ui/extractionCompass.ts`, `web/src/ui/killFeed.ts`, `web/src/ui/onboardingStrip.ts`, `web/src/meta/settingsStore.ts`, `web/tests/map.spec.ts`, `web/tests/raidPacing.spec.ts`, `web/tests/visual.spec.ts`, NEW `web/tests/epic11_hud_queues.spec.ts` | `combat_core/**`, `poses/items.json` / `raid.json` / `balance.json` / `moves/**`, `poses/save.json` / `market.json` / `merchants.json`, `supabase/**`, `deploy/**`, `web/src/ui/meta/**` |
| **Epic 12** | `#26` | `combat_core/**` (except `phase1_contract.h`), `poses/actors.json`, `poses/balance.json`, `poses/items.json`, `poses/raid.json`, `poses/durability.json`, `poses/expedition/classes.json`, `poses/moves/**`, retiring `poses/skills/**`, `wasm/**`, `web/public/wasm/*`, `web/public/poses-bundle.json`, `web/src/sim/wasmBridge.ts`, `web/src/sim/types.ts`, `web/src/sim/input.ts`, NEW `web/src/world/gadgetsView.ts`, minimal compatibility shims in `netcode/src/protocol*.cpp` & `roster_players.cpp` | `poses/net.json`, `poses/save.json` / `market.json` / `merchants.json` / `stash.json`, `supabase/**`, `deploy/**`, `web/maps/**`, `web/src/meta/**`, `web/src/ui/**` |
| **Epic 9** | `#23` | `supabase/migrations/20261209000002_*`, `deploy/supabase-store.mjs`, `poses/save.json`, `poses/market.json`, `poses/merchants.json`, `poses/stash.json`, `netcode/include/net/{saves,account,durability,market,save_rows}.h`, `netcode/src/{saves*,account*,durability,market,lobby_account,lobby_friends}.cpp`, `netcode/tests/*{save,account,market,durability}*`, `web/src/meta/**` (except `settingsStore.ts`), `web/src/ui/meta/**`, `web/src/sim/supabaseAuth.ts`, `web/src/ui/onlineAuthBar.ts`, `web/tests/supabase_auth.spec.ts`, `web/tests/epic5_meta.spec.ts`, NEW `web/tests/epic9_economy_roster.spec.ts` | `deploy/{riftide-gateway.mjs,Dockerfile,docker-compose.yml,Caddyfile}`, `supabase/migrations/*000003*`, `combat_core/**`, `poses/{items,raid,net,balance}.json`, `poses/moves/**`, `web/maps/**`, `web/src/ui/{hud,lootDrawer}.ts` |
