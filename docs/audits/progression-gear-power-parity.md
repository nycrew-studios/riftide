# Audit: progression and gear power parity

| Field | Value |
|---|---|
| Status | Draft audit. D1 and D2 decided by Pablo on 2026-12-12. The expansion decision is **open** until the #78 pilot has human results. |
| Issue | [#79](https://github.com/nycrew-studios/riftide/issues/79) |
| Checked against | `8d15f1b` (main, 2026-12-11) |
| Owner | Pablo (decisions) |
| Related | Epics [#23](https://github.com/nycrew-studios/riftide/issues/23), [#26](https://github.com/nycrew-studios/riftide/issues/26), [#32](https://github.com/nycrew-studios/riftide/issues/32), [#33](https://github.com/nycrew-studios/riftide/issues/33), [#34](https://github.com/nycrew-studios/riftide/issues/34). Pilot: [#78](https://github.com/nycrew-studios/riftide/issues/78) ([guide](../playtests/squad-return-pilot/facilitator-guide.md)) |

## 1. Summary

1. **The local and online paths disagree on 6 of the 11 progression rules in §3.** Both paths also disagree with GDD §6 on 4 of those rules.
2. **3 station upgrades cost gold and change nothing in a raid:** Vault tiers (both paths), Ward Shrine XP retention (online), and Ward Shrine Safe Pocket slots 2 and 3 (both paths, from code reading).
3. **The combined gear advantage is not measured.** From the source, a full Mythic kit with no perks gives ×1.28 damage and ×1.096 effective health against a full Common kit. Perks can add up to +25% or +30% damage and uncapped armor and health. GDD §4.2 budgets "~25–30% total". A measured test is needed before any number is final (§4).
4. **The server does not enforce the Verified Raider map gate.** Only the client checks the local player. A mixed-access party is not handled (§5).
5. No GDD text or rule changes in this audit. Each gap has an expected outcome and a named test for the fix.

## 2. Method

- Read the data in `poses/`, the sim in `combat_core/`, the online account rules in `netcode/`, and the local rules in `web/src/meta/`.
- Compare each rule with GDD §4.2, §4.3, §6.1 and §6.2.
- No test ran for this audit. "Code reading" means the result comes from the source only and needs the named test to confirm it.

## 3. Progression parity matrix

`Local` = offline play (`web/src/meta/`). `Online` = `combat_server` account ops and settle (`netcode/`). `Sim` = `combat_core`, which online settles use for XP.

| ID | Rule | GDD | Local | Online | Status | Expected outcome after the fix | Named test |
|---|---|---|---|---|---|---|---|
| A1 | Vault capacity at each Vault tier | §6.2: 60 → 100 → 150 → 220 slots | `max(240, vault_tiers[t].slots)`: tier slots 80 / 140 / 220 are below the 240 base, so 240 at every tier. Row upgrades add 60 / 60 / 120 → 300 / 360 / 480. [`rules.ts:174-186`](../../web/src/meta/rules.ts), [`stash.json`](../../poses/stash.json), [`raid.json:16`](../../poses/raid.json). The Sanctuary says the size does not change ([`sanctuaryModel.ts:80-88`](../../web/src/ui/meta/models/sanctuaryModel.ts)). | `stash_capacity` reads `stash_slots` and row upgrades only. `hideout_vault` is stored and never read. [`account_stash_upgrade.cpp:78`](../../netcode/src/account_stash_upgrade.cpp), [`account.cpp:201`](../../netcode/src/account.cpp) | **Gap** (both differ from GDD; local and online agree by accident) | One capacity rule from one data file, the same on both paths, and every Vault tier changes the capacity. | `netcode/tests/progression_parity_test.cpp` (new, `Parity.VaultCapacityByTier`) and `web/tests/progressionParity.spec.ts` (new) on the same table |
| A2 | Vault tier count | §6.2: 4 tiers | 3 (`HIDEOUT_MAX_TIER`, [`rules.ts:144`](../../web/src/meta/rules.ts)) | 3 (`cur >= 3` refuses, [`account.cpp:210-212`](../../netcode/src/account.cpp)) | **Decided 2026-12-12: 3 tiers** (D1). The code has 3. GDD §6.2 needs a change from 4 to 3. | The number of tiers matches the chosen table (A1). | Same tests as A1 |
| A3 | Station upgrade gold cost | §6.2: "Gold + Found-in-Raid Valuables / Boss Trophies", no numbers | Vault and Trade Post 600 → 1,800; other stations 500 → 1,500 ([`rules.ts:146-149`](../../web/src/meta/rules.ts)) | Every station 500 → 1,500 ([`account.cpp:213`](../../netcode/src/account.cpp)) | **Gap** (local ≠ online) | One cost table in `poses/`, read by both paths. | `Parity.StationUpgradeCost` and `progressionParity.spec.ts` |
| A4 | Station upgrade materials | §6.2: valuables and boss trophies | Gold only | Gold only | **Decided 2026-12-12: valuables and gold** (D2). Both paths need the change. The stash row upgrades already take gold and items ([`stash.json`](../../poses/stash.json) `upgrades`). | Each station tier costs gold and a list of valuables from one data file, on both paths. | Same tests as A3 |
| A5 | Stash row upgrades | Not in GDD | 3 upgrades from `stash.json` (2,000 g + 3 Marrow Shard, 6,000 g + 4 Silver Chalice, 15,000 g + 3 Gilded Seal) | Same data ([`account_stash_upgrade.cpp`](../../netcode/src/account_stash_upgrade.cpp)) | Match (not in GDD) | The GDD names this sink, or the sink merges into the Vault station. | `account_stash_test.cpp` (existing) |
| A6 | Ward Shrine Safe Pocket slots on the account | §6.2: 1 → 2 → 3 | Tier = slots ([`rules.ts:52-55`](../../web/src/meta/rules.ts), [`localEconomy.ts:121-123`](../../web/src/meta/localEconomy.ts)) | Tier = slots ([`account.cpp:219-221`](../../netcode/src/account.cpp)) | Match | — | `epic9_economy_roster.spec.ts` (existing) |
| A7 | Safe Pocket slots that survive a death in a raid | §4.1, §6.2: 1 → 3 | The sim moves every bag slot except slot 0 to the body ([`raid.cpp:366-388`](../../combat_core/src/raid.cpp)). Local settle then keeps bag slots `0 … safeSlots-1` of the bag after death ([`localSettlement.ts:150-170`](../../web/src/meta/localSettlement.ts), [`main.ts:876-900`](../../web/src/main.ts)), where slots 1 and 2 are already empty. | `keep_safe` keeps only the entry at `kSafeBagSlot` (0) ([`saves_settle.cpp:319-363`](../../netcode/src/saves_settle.cpp)). | **Gap** with GDD (code reading: tiers 2 and 3 keep 1 item) | A death keeps as many Safe Pocket items as the Ward Shrine tier gives, on both paths. | `combat_core/tests/safe_slot_test.cpp` (extend) and `Parity.SafePocketSlotsSurviveDeath` |
| A8 | XP kept on death at each Ward Shrine tier | §6.1, §6.2: 40% → 48% → 55% | 40 / 48 / 55% ([`rules.ts:57-60`](../../web/src/meta/rules.ts), [`localSettlement.ts:98`](../../web/src/meta/localSettlement.ts)) | 50% at every tier: the sim's `xp.kept_on_death_permille = 500` ([`balance.json:778`](../../poses/balance.json), [`progression.cpp:322-323`](../../combat_core/src/progression.cpp)); the settle adds the sim's value ([`saves_settle.cpp:443`](../../netcode/src/saves_settle.cpp)). The online Sanctuary still shows 40 / 48 / 55% ([`sanctuaryModel.ts:61-62`](../../web/src/ui/meta/models/sanctuaryModel.ts)). | **Gap** (local ≠ online; online ≠ its own UI) | The sim applies the tier's retention. The local path uses the sim's result. | `combat_core/tests/progression_test.cpp` (extend: `KeptOnDeathByWardTier`) and `Parity.DeathXpByWardTier` |
| A9 | First-pickup loot XP | §6.1: "first-time chest/body loot" | Every item in the bag at the end, times its count: 5 when `tier ≥ 3`, else 2. It counts brought-in bag items, piles and player bodies, and counts on a death too ([`localSettlement.ts:85-91`](../../web/src/meta/localSettlement.ts)). | Sim: once for each chest slot or monster-body slot, by rarity 2 / 2 / 3 / 5 / 5. Piles and player bodies pay 0 ([`progression.cpp:269-295`](../../combat_core/src/progression.cpp), [`progression.cpp:138-150`](../../combat_core/src/progression.cpp)). | **Gap** (local ≠ online) | Local play reads the sim's `xp_result` through the WASM bridge. TypeScript keeps no XP rule (AGENTS.md principle 1). | `web/tests/wasm.spec.ts` (extend: XP result export) and `Parity.SameRaidSameXp` (replay one raid on both paths) |
| A10 | Kill and player XP | §6.1 | Client counts its hero's KOs from events. No floor permille. Player kills × 50 ([`main.ts:1665-1680`](../../web/src/main.ts), [`localSettlement.ts:70-85`](../../web/src/meta/localSettlement.ts)). | Sim: last hit, times the floor permille; a player death pays once to its finisher ([`progression.json`](../../poses/progression.json) notes) | **Gap** (code reading) | Same as A9. | Same as A9 |
| A11 | Extraction XP and Run Through | §6.1: flat + percentage bonus | Flat 20 + 50% (same keys). No Run Through rule. | Flat 20 + 50%. Run Through clears marks and can lower XP ([`raid.cpp:392-447`](../../combat_core/src/raid.cpp)). | **Gap** (local has no Run Through) | Same as A9. | Same as A9 |

## 4. Gear power

### 4.1 Source values

| Input | Value | Source |
|---|---|---|
| Weapon base step, T1 → T5 | 1000 / 1060 / 1130 / 1210 / 1280 permille | [`phase1_contract.h:140-147`](../../combat_core/include/combat/phase1_contract.h) |
| Full armor kit rating (head + body + hands + feet), T1 → T5, all classes | 400 / 648 / 899 / 1,149 / 1,400 | [`items.json`](../../poses/items.json) `stats.armor` |
| Damage taken from armor | `1000 × 10000 / (10000 + rating)`: 961 / 939 / 917 / 896 / 877 permille | [`gear_tiers.cpp:328-330`](../../combat_core/src/gear_tiers.cpp) |
| Perk slots, T1 → T5 | 0 / 1 / 2 / 3 / 3, on the weapon and on each of the 4 armor pieces | [`phase1_contract.h:151-158`](../../combat_core/include/combat/phase1_contract.h) |
| Mythic perk values | Max health +10, armor rating +110, light damage +7%, heavy damage +9%, cooldown −8%, move speed +3.5% | [`perks.cpp:56-106`](../../combat_core/src/perks.cpp) |
| Perk caps | Light damage +25%, heavy damage +30%, cooldown −30%, move speed +8%, post-dodge speed +12%. **No cap** on armor rating, max health, stamina or life on kill. | [`perks.h:32-34`](../../combat_core/include/combat/perks.h), [`phase1_contract.h:186-189`](../../combat_core/include/combat/phase1_contract.h), [`perks.cpp:162-167`](../../combat_core/src/perks.cpp) |
| Mythic passives | Spellblade +25% on the next hit, Rift Executioner +25% under 40% health, Phantom Step 25% damage reduction for a window | [`perks.h:39-45`](../../combat_core/include/combat/perks.h) |
| Class base health | 850 to 1,100 | [`actors.json`](../../poses/actors.json) `max_hp` |

### 4.2 Derived bounds (code reading, not measured)

| Kit against a full Common kit | Damage | Effective health | Notes |
|---|---|---|---|
| Full Mythic, no perks | ×1.28 | ×1.096 (961 / 877) | Base step only. Product ×1.40. |
| Full Mythic, 15 armor-rating perks | ×1.28 | ×1.255 (961 / 766) | Rating 1,400 + 1,650 = 3,050. The perk has no cap. |
| Full Mythic, 15 health perks | ×1.28 | ×1.096 × (1 + 150 / base health) ≈ ×1.23 to ×1.27 | +150 health. The perk has no cap. |
| Full Mythic, light-damage perks at the cap | ×1.60 (1.28 × 1.25) | ×1.096 | 4 perks reach the cap. Rift Executioner can add +25% under 40% health. |

These rows are upper bounds for single perk types. A random roll is lower. The GDD band of "~25–30% total" is met by the weapon step alone and exceeded when armor and perks combine. A measured test must decide the real value.

### 4.3 Proposed measured test (named, not written)

`combat_core/tests/gear_power_parity_test.cpp` (new), one scripted duel for each case:

1. 2 players of the same class face each other at a fixed distance. Player X wears a full Common kit with no perks. Player Y wears a full Mythic kit with a fixed perk profile.
2. Both use the same scripted input sequence (light chain, heavy, dodge on a fixed tick).
3. Record ticks to down, damage dealt and damage taken for both players.
4. **Swap sides:** run again with X and Y on the other spawn points.
5. **Swap players:** run again with X and Y in the other player slots (slot order can change event order).
6. Repeat for the 3 classes and 3 perk profiles: none, a typical roll (seeded), and the worst case of §4.2 (armor rating × 15).
7. Report `damage ratio × survival ratio` for each case, both directions averaged.

Expected outcome: a table that the team compares with the GDD band. A human check follows in a later session: the same 2 kits swapped between 2 players of similar skill, measuring damage dealt and survival together (the review's proposal).

## 5. Access and mixed-access parties

| ID | Rule | GDD | Code | Status | Expected outcome | Named test |
|---|---|---|---|---|---|---|
| A12 | Verified Raider gate on High-Risk maps | §7.2, §8.2 item 3: High-Risk maps need a Verified Raider account | The lobby parses `verified_raider_required` and never reads it ([`lobby.cpp:195`](../../netcode/src/lobby.cpp), [`lobby.h:94`](../../netcode/include/net/lobby.h)). The client checks only the local player ([`diveTab.ts:239`](../../web/src/ui/meta/diveTab.ts)). | **Gap** (server does not enforce) | The server refuses the ready of an unverified member for a gated map and tells the squad which member blocks it. Friends stay in the squad. | `netcode/tests/queues_test.cpp` (extend: `VerifiedGateRefusesUnverifiedMember`) |
| A13 | Market access | §5.2, §8.2 item 3 | Server enforces `require_verified_raider` on every Market op, mail claims included ([`account_market.cpp:22-30`](../../netcode/src/account_market.cpp)) | Match | A mixed party has no Market interaction. | `epic9_account_roster_test.cpp` (existing) |

**Impact on mixed-access parties today:** a party with an unverified member can select a gated map on a verified leader's screen, and the server can start the raid. A paid access change (GDD §8.2 item 3) would therefore split parties only in the UI. A server fix (A12) splits them at ready time. The review also warns that paid maps with better drops create a perceived advantage in open queues. That is a separate decision (§6, D5).

## 6. Decisions for Pablo

| ID | Decision | Evidence here | Draft recommendation |
|---|---|---|---|
| D1 | **Decided (Pablo, 2026-12-12): 3 Vault tiers.** Open part: the slots of each tier (§6.2). | A1, A2, A5 | See §6.2. |
| D2 | **Decided (Pablo, 2026-12-12): station upgrades take valuables and gold.** Boss trophies are not in the decision. Open part: the valuables list of each tier. | A3, A4 | Use the `stash.json` `upgrades` format (`gold` and `items`). Put one table in `poses/` for both paths. |
| D3 | **Death XP rule.** When a player dies in a raid, the player keeps only a part of the XP from that raid. Which part is canonical: 50% at every Ward Shrine tier (the sim, online), or 40 / 48 / 55% by Ward Shrine tier (GDD, offline, and the online Sanctuary text)? | A8 | Keep 40 / 48 / 55% and move it into the sim, so offline, online and the Sanctuary text agree. Then the Ward Shrine upgrade has an effect online. |
| D4 | Fix the Safe Pocket slot count in the raid (A7) before more Ward Shrine content. | A7 | Pin with a test first. |
| D5 | Passive stat trees, season resets and paid access stay separate decisions. | The settlement still prints `+N skill point` ([`settlementView.ts:164`](../../web/src/ui/meta/settlementView.ts)) while GDD §3.4 calls the trees a planned concept. No season reset code exists in `netcode/src`. The Verified flag comes from sign-in today, not from a purchase ([`accountAuthModal.ts:131`](../../web/src/ui/meta/accountAuthModal.ts)). | Do not combine them with this parity work. |
| D6 | **Next expansion (class, map or progression feature).** | This audit and the #78 pilot. | **Open.** Decide after the #78 results exist. |

### 6.1 Which gaps each expansion would address

| Expansion | Epic | Gaps it addresses | Gaps it does not address |
|---|---|---|---|
| A fourth class | [#34](https://github.com/nycrew-studios/riftide/issues/34) (new hero class pipeline) | None in §3 or §4. It adds 1 more class to balance against A9–A11 and §4. | Every row in §3 and §4. |
| A new map | [#25](https://github.com/nycrew-studios/riftide/issues/25) (macro maps), [#33](https://github.com/nycrew-studios/riftide/issues/33) (boss sanctums) | None directly. A High-Risk map makes A12 more urgent. | A1–A11, §4. |
| A progression feature (stations, mastery) | [#32](https://github.com/nycrew-studios/riftide/issues/32) (Sanctuary, Verified gate, mastery) | A1–A8, A12 if the fix is part of it. | §4 gear power ([#26](https://github.com/nycrew-studios/riftide/issues/26)). |
| Economy and durability work | [#23](https://github.com/nycrew-studios/riftide/issues/23) | A9–A11 (one XP ledger). | §4. |

Draft priority, for review only: fix the parity gaps (A1–A11) and measure §4 before any expansion. The #78 pilot decides whether the team features justify more content first. The review's recommendation is the same: "Prioritize this over a fourth class."

### 6.2 Vault tiers: slot proposal (open)

Pablo chose 3 Vault tiers. The data has 2 Vault systems today, and the tier slots are smaller than the start size:

- `vault_tiers` in [`stash.json`](../../poses/stash.json): 80 / 140 / 220 slots for 0 / 1,200 / 3,500 gold. No path reads the slots (A1).
- The start size of 240 slots ([`raid.json:16`](../../poses/raid.json)) and 3 row upgrades: +60 / +60 / +120 slots, to 480 (`max_slots`). Both paths use them (A5).

| Option | Tier 1 | Tier 2 | Tier 3 | Effect on saves |
|---|---|---|---|---|
| **V1 (recommended): one track.** The 3 Vault tiers are the row upgrades. Tier 1 is the start. | 240 | 360 | 480 | No save gets smaller. The dead `vault_tiers` table and the second gold sink go away. |
| V2: the `stash.json` slots replace the 240 start. | 80 | 140 | 220 | Every save above 80 used slots needs a migration. |
| V3: the tiers add to the 240 start, and the row upgrades stay. | 240 + tier | | | 2 systems stay. The capacity is hard to explain. |

V1 uses the existing costs of the row upgrades (gold and valuables, D2). Its tier 2 joins the first 2 row upgrades. Pablo chooses the option and the costs.

**A GDD change is necessary.** GDD §6.2 says "Vault 1 → 4" and 60 → 220 slots, and stations cost "Gold + Found-in-Raid Valuables / Boss Trophies". D1 and D2 change both lines. The brief for this audit does not permit GDD edits. A GDD change also needs a new `docs/gdd-changes/` entry with Before, After and Why.

## 7. Changelog

- 2026-12-11 — Draft audit from issue #79 and the 2026-12-11 gameplay review. Checked against `8d15f1b`. No test ran.
- 2026-12-12 — Pablo decided D1 (3 Vault tiers) and D2 (valuables and gold). Added the slot options in §6.2. D3 now explains the death XP rule.
