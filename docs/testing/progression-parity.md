# Progression parity audit

**Decision for [issue #79](https://github.com/nycrew-studios/riftide/issues/79), 2026-12-12.** Reconcile storage and settlement before adding progression rewards. Defer the expansion choice until the [#78 party trial](party-retry/) has results.

This audit compares `8d15f1b` with `origin/main` at `ccbf8ed`. Both revisions have the discrepancies below. The newer revision removes local skill points and tree support. It keeps the equipment and settlement rules examined here.

The tables combine source review with local tests. No human play sessions took place.

## Vault capacity and cost

Each row shows the total slots without separate row upgrades. Prices in gold apply when entering the tier. The [GDD §6](../gdd.md#L135) specifies no prices.

| Vault tier | GDD slots | [Stash data](../../poses/stash.json) slots / gold | Local slots / gold | Online C++ slots / gold | PostgreSQL fallback slots |
|---|---:|---:|---:|---:|---:|
| 1 | 60 | 80 / 0 | 240 / 0 | 240 / 0 | 80 |
| 2 | 100 | 140 / 1,200 | 240 / 600 | 240 / 500 | 120 |
| 3 | 150 | 220 / 3,500 | 240 / 1,800 | 240 / 1,500 | 160 |
| 4 | 220 | absent | unavailable | unavailable | clamps to 3 |

- [Local rules](../../web/src/meta/rules.ts#L174) use the larger of the [raid base](../../poses/raid.json#L16) and the tier capacity. The [online client](../../web/src/meta/onlineBackend.ts#L212) uses the same helper. No tier exceeds 240. [Local station purchases](../../web/src/meta/localEconomy.ts#L113) stop at tier 3.
- The [server station purchase](../../netcode/src/account.cpp#L196) charges the same price for the Vault and Ward Shrine. [Server capacity](../../netcode/src/account_stash_upgrade.cpp#L78) uses the base plus purchased rows. A Vault purchase gives no additional space on either path.
- [Local row purchases](../../web/src/meta/localInventory.ts#L490) and [server row purchases](../../netcode/src/account_stash_upgrade.cpp#L95) are separate. They increase capacity to 300, 360 and 480. The costs are 2,000 gold and 3 marrow shards, 6,000 gold and 4 silver chalices, then 15,000 gold and 3 gilded seals.
- The [database adapter](../../deploy/supabase-store.mjs#L115) uses nested station fields for the fallback. The [flat save keys](../../poses/save.json#L26) alone give tier 1. Explicit slot values take precedence, with an 80–300 limit in the [database path](../../supabase/migrations/20261209000002_phase1_gdd_v1_1_schema.sql#L116). Check saves above 300 before migration.

The [11 Vault cases](../../web/tests/vaultParity.spec.ts) passed. They checked local purchases, refused payments and reload through slot 479.
The online client read 24 synthetic saves with both station formats and all four row capacities. It kept every item ID.
Server station prices and database limits above come from source review. These checks did not migrate a live database.

**Recommendation.** Confirm whether row purchases supplement or replace the four design tiers. Approve one price table and one capacity rule. Preserve every occupied slot and credit prior purchases before changing capacity. Do not reduce existing inventories to match a default.

## Loot XP and death before SPEC-0031

The [design](../gdd.md#L124) awards XP on first pickup from a chest or monster body. Ward Shrine tier affects death retention and protected slots. The table assumes 100 raw XP before death. The slot counts describe recovery of eligible items.

| Ward tier | Local / server upgrade gold | Local pickup rule | Server pickup rule | GDD / local kept XP | Server kept XP | GDD / local slots | Server recovery slots |
|---|---:|---|---|---:|---:|---:|---:|
| 1 | 0 / 0 | final bag | first pickup | 40 | 50 | 1 | 1 |
| 2 | 500 / 500 | final bag | first pickup | 48 | 50 | 2 | 1 |
| 3 | 1,500 / 1,500 | final bag | first pickup | 55 | 50 | 3 | 1 |

- [Local settlement](../../web/src/meta/localSettlement.ts#L104) counts every unit left in the bag. Each unit gives 2 XP below item definition tier 3 and 5 XP otherwise. A carried item can count again. An equipped or discarded pickup can disappear from the total.
- [Simulation pickup](../../combat_core/src/items.cpp#L532) and [progression](../../combat_core/src/progression.cpp#L143) award XP once per source slot and body generation. Common, Uncommon, Magic, Rare and Mythic give 2, 2, 3, 5 and 5 XP respectively. Stack size does not multiply XP. Player bodies and ground piles give none.
- A single chest slot with 3 low-tier Common units gives 6 local XP if all remain in the bag. The simulation awards 2 XP. An untouched carried unit gives 2 local XP and 0 simulation XP.
- [Local Ward rules](../../web/src/meta/rules.ts#L52) scale retention. [Simulation balance](../../poses/balance.json#L773) keeps half at every tier. The [raid host](../../netcode/src/raid_host.cpp#L1246) supplies the result to [server settlement](../../netcode/src/saves_settle.cpp#L446). Both paths give 180 XP on extraction from 100 raw XP. They add 20 and then 50% of the subtotal.
- The server records the upgraded pocket count. [FileSaveStore recovery](../../netcode/src/saves_settle.cpp#L319) checks only [bag slot 0](../../combat_core/include/combat/raid.h#L369). [Local recovery](../../web/src/meta/localSettlement.ts#L176) checks all unlocked slots.

The [local tests](../../web/tests/wardParity.spec.ts) and [server test](../../netcode/tests/ward_parity_test.cpp) reproduced the XP and recovery columns at all 3 tiers.
Both used the actual station purchases. Local settlement used two player kills for 100 XP.
The server granted 2 XP for a stack of 3 potions. Dropping and taking that stack again gave 0 more XP.
The test added 98 kill XP and removed the actor to trigger death. It restored an extracted outcome for the control.
Both paths awarded 180 XP for that extraction. This control tests settlement only.
In the local extraction test, the empty bag gave 30 XP. One carried potion gave 33. Three raid potions gave 39.
The equipped potion gave the same 30 XP as the empty bag.

**Recommendation.** Use the simulation pickup ledger for both modes. Pass the Ward tier into the simulation before the raid. Apply the design percentages once and recover all eligible protected items on both paths.

### Ward Shrine XP after the local repair

[SPEC-0031](../specs/0031-ward-shrine.md) separates the XP correction from protected inventory. The table above records the original problem.
The local account and the simulation now read the [same rates](../../poses/progression.json).
The [server](../../netcode/src/saves.cpp) reads the purchased tier before it moves the kit into escrow.
New account raids use tier 1 when the account has no recorded upgrade. Old recordings without a tier retain their configured rate.

The [native test](../../combat_core/tests/progression_test.cpp) picked up three Rare items worth 15 XP.

| Raid | XP after death | XP after portal extraction |
|---|---:|---:|
| Legacy without a tier | 7 | 52 |
| Tier 1 | 6 | 52 |
| Tier 2 | 7 | 52 |
| Tier 3 | 8 | 52 |

The server still returns only the first protected slot. The local client still counts final bag contents for loot XP.
Matching percentages do not ensure matching total rewards when the two modes count different items.

## Complete equipment comparison

The [GDD](../gdd.md#L81) describes an approximate 25–30% power band. [Rarity constants](../../combat_core/include/combat/phase1_contract.h#L140) give the following budgets. They do not measure a complete kit.

| Rarity | Base power per thousand | Perk slots per item |
|---|---:|---:|
| Common | 1,000 | 0 |
| Uncommon | 1,060 | 1 |
| Magic | 1,130 | 2 |
| Rare | 1,210 | 3 |
| Mythic | 1,280 | 3 |

Use a Swordmaster with full durability and full health. Equip these five [item definitions](../../poses/items.json) for each comparison.

| Kit | Weapon | Head, body, hands and feet | Base armor |
|---|---|---|---:|
| Common | `fieldwork_longsword` | `ringmail_coif`, `ringmail_shirt`, `ringmail_mitts`, `ringmail_boots` | 100 + 160 + 70 + 70 = 400 |
| Mythic | `belfry_longsword` | `belfry_plate_head`, `belfry_plate_body`, `belfry_plate_hands`, `belfry_plate_feet` | 350 + 560 + 245 + 245 = 1,400 |

Use a Mythic control without perks to isolate base equipment. For the stress case, assign perks 1, 2 and 7 to each Mythic item.
The [perk sums](../../combat_core/src/perks.cpp#L109) add 50 HP and 550 armor across 15 slots.
The [light attack cap](../../combat_core/include/combat/perks.h#L33) reduces the combined bonus from 35% to 25%.
This case tests stacking. It does not estimate typical drops.

### Calculated baseline before a duel

Use [base HP and damage](../../poses/balance.json), [gear scaling](../../combat_core/src/gear_tiers.cpp#L175) and [hit rounding](../../combat_core/src/hits.cpp#L359). Assume neutral modifiers and no active passive effects. Divide maximum HP by the incoming damage fraction for approximate effective HP. Multiply effective HP by the outgoing light attack factor and divide by the Common product for the comparison index.

| Kit | Max HP | Armor | Incoming fraction | Effective HP | Outgoing light factor | Comparison index |
|---|---:|---:|---:|---:|---:|---:|
| Common | 1,000 | 400 | 0.961 | 1,041 | 1.000 | 1.000 |
| Mythic control | 1,000 | 1,400 | 0.877 | 1,140 | 1.280 | 1.403 |
| Mythic stress case | 1,050 | 1,950 | 0.836 | 1,256 | 1.600 | 1.931 |

### Measured damage per neutral light attack

The temporary native test `FullKitPower.SwapSideAndPlayer` used [duel_world](../../combat_core/tests/items_test.cpp#L89) at the local revision above.
Each encounter used two Swordmasters on opposing teams. The test set seed 101 after spawn and restored both players to maximum HP.
It placed them 1.5 m apart at x = ±0.75 m and z = 0 m. One player used [light_1](../../poses/moves/light_1.json) once.
Each pair used both attacker IDs and both starting sides in separate worlds. All 36 hits matched the target's HP loss.
Neither the side nor the player ID changed the result.

| Attacker | Common target | Mythic control target | Mythic stress target |
|---|---:|---:|---:|
| Common | 40 | 37 | 35 |
| Mythic control | 52 | 47 | 45 |
| Mythic stress | 65 | 60 | 57 |

The earlier estimate of 70 damage missed the cap. Against Common, the stress kit dealt 65 after rounding at each stage (42 → 54 → 68 → 65).
The stress kit started at 1,000 of 1,050 HP before the test restored full health. [The equipment update](../../combat_core/src/gear_tiers.cpp#L282) raises the maximum without healing.

The index cannot predict wins or establish compliance with the design band. Confirm the intended metric before tuning.
The [rolled kit replay](../../replays/r30_rolled_kit.json) now specifies all 15 perks. It also places a second sword after an empty Safe Pocket.
Use seed 101 and the raid XP setting. Player 0 attacks at tick 260. Compare the following values at tick 300.

| Check | Expected value |
|---|---|
| Attacker maximum HP | 1,050 |
| Light attack damage | 65 |
| Defender HP | 935 |
| Combat checksum | `313a19be3b9c8343` |
| Raid checksum | `9421a0b3ab0ce974` |

The [host test](../../netcode/tests/rolled_kit_session_test.cpp) and [WASM test](../../web/tests/wasm.spec.ts) use the same replay.
This check measures one hit. The native duel test below measures combat through defeat.

### Scripted duels on 12 December 2026

The Mythic kit won all 72 unequal duels. The first attacker won all 48 equal duels. No duel ended in a draw.
Each side won 60 times. The Mythic kit won 36 times from each side against Common.
These are repeated deterministic scenarios. They cannot estimate player win rates or establish the design power band.

[EquipmentDuel.SwapSidesAndPlayers](../../combat_core/tests/equipment_duel_test.cpp) ran 120 duels at the local revision above.
The [raw results](equipment-duels.csv) give both players' positions, kits, remaining HP, landed hits, damage, peak walking speed and Executioner hits.
Use the [open raid fixture](../../netcode/tests/fixtures/levels/raid_loot.json). Start at full health after the spawn tick. Each item has 3 of 3 lives.
Player A requests a light attack on combat frame 0. Player B starts 10 frames later. Both repeat every 60 frames.
Both face the opponent. Neither needed to approach after spawn. Peak walking speed was 0 m/s.
Run assignments 1–4 for seed 101 and 4–1 for seed 202. Each table cell covers 8 duels at 60 ticks per second.

| Opponent of Common | Swordmaster at 1.5 m | Ranger at 6 m | Mage at 6 m |
|---|---:|---:|---:|
| Common | 22 hits in 1,267 ticks | 27 in 1,574 | 32 in 1,866 |
| Mythic without perks | 17 in 967–977 | 21 in 1,214–1,226 | 23 in 1,326–1,336 |
| Mythic with generated perks | 17 in 967–977 | 20 in 1,154–1,166 | 22 in 1,266–1,276 |
| Mythic with perks 1, 2 and 7 | 14 in 787–797 | 18 in 1,034–1,046 | 19 in 1,086–1,096 |

Hits count the winner's landed attacks. The remaining 24 duels used identical stress kits on both sides.
The Rolled kit uses [the item generator](../../combat_core/src/perks.cpp) with the duel seed, starting at the weapon and ending at the feet.
These rolls do not represent drop frequency. The Stress kit uses the same three perks on each item.
The Belfry staff retains Rift Executioner. Its column counts hits against targets at or below 40% HP before the hit.
Spellblade and Phantom Step had no skill or dodge input. A Mage comparison therefore includes a passive advantage even without perks.

During the original audit, the [spawn check](../../combat_core/src/items.cpp) refused a Ranger wearing a Swordmaster head item.
The local #23 fix permits all 3 classes to wear universal armor under [GDD §4.1](../gdd.md).
The Ranger used Delver gear with a leather cap against Belfry Ranger gear. The Mage used Lampwood and Wayfarer gear against Belfry Mage gear.
The test lists every item ID. These results compare kits within each class. They do not measure identical armor across classes.

### Follow-up duel and player trial

1. Record the revision, map, seed, gear IDs, perks, durability and input sequence. Use identical classes, full resources and mirrored starting positions.
2. Run the neutral hit check in native C++ and WASM. Compare event checksums and damage at each stage.
3. Run all four assignments below for each seed and kit pair. Reverse the order for the next pair of players.
4. Repeat with equal kits, the Mythic control, the stress kit and recorded legal drops. Test active Mythic passives separately.
5. Repeat with matching Ranger and Mage kits. Keep the same terrain and starting distance within each block.
6. Report raw wins, draws, hits, health remaining, time to defeat, movement speed and passive activations by player, side and kit. Separate scripted results from player sessions.

| Assignment | West | East |
|---|---|---|
| 1 | A Common | B Mythic |
| 2 | B Common | A Mythic |
| 3 | A Mythic | B Common |
| 4 | B Mythic | A Common |

## Verification plan

Existing tests describe current behavior. Check their assertions before changing the rules.

| Existing coverage | Gap |
|---|---|
| [`StashUpgrade.AnUpgradeTakesItsGoldAndItemsAndAddsItsRows`](../../netcode/tests/stash_upgrade_test.cpp) and [economy roster](../../web/tests/epic9_economy_roster.spec.ts#L165) | Compare station and row purchases through a database reload. |
| [`Progression.AMonsterBodysSlotPaysOnceAndTheFloorScalesKills` and `Progression.ADeathKeepsHalfAnExtractAddsHalf`](../../combat_core/tests/progression_test.cpp) | Check an actual portal exit with each Ward tier and a tracked pickup. |
| [`WardParity.DeathAndExtract`](../../netcode/tests/ward_parity_test.cpp) | The server still loses protected slots 1 and 2 after upgrades. |
| [`EquipmentDuel.SwapSidesAndPlayers`](../../combat_core/tests/equipment_duel_test.cpp) | Compare moving players, skill use and recorded drops in the player trial. |

| Proposed test | Expected outcome after approval |
|---|---|
| `VaultParity.TiersRowsAndReload` | Each path gives the approved capacity and price. A rejected purchase changes no balance or item. |
| `VaultParity.LegacySavesKeepItems` | Flat and nested saves retain purchases and every item through reload, including slot 479. |
| `LootParity.FirstPickupOnly` | Check all five rarities, split stacks, equipment, drops, repeated pickups and carried items. Count each eligible source slot once. |
| `WardParity.DeathAndExtract` | From 100 raw XP, retain 40, 48 or 55 on death and 180 on extraction. Recover 1, 2 or 3 eligible protected items. |
| `MixedParty.FrontierForAll` | Switch leaders. Verify that all members can enter the shared map together and receive the same access explanation for restricted activities. |

## Expansion decision after the party trial

[Issue #78](https://github.com/nycrew-studios/riftide/issues/78) has no player results available for this decision. Keep its equal-equipment trial separate from the gear comparison. Record raw counts for 8 trios across the proposed 4 raids. Separate voice availability and existing friend groups. Include rescue opportunities, team actions, escapes, spectator time and time to retry. Record intact teams accepting a fifth raid without extra rewards and returning together within 7 days. The proposed 6 of 8 target is exploratory. This pilot cannot establish long-term retention.

| Evidence to seek before choosing work | Gap to address | Next work |
|---|---|---|
| Players identify missing support options during reachable rescues. | Team roles | Test existing kits in [#26](https://github.com/nycrew-studios/riftide/issues/26) before a class in [#34](https://github.com/nycrew-studios/riftide/issues/34). |
| Teams repeatedly use one route and report too few objectives. | Route and objective variety | Prototype a second objective in [#33](https://github.com/nycrew-studios/riftide/issues/33) before adding a map. |
| Teams extract together but report no shared reason to return. | Goals after extraction | Resolve inventory parity in [#23](https://github.com/nycrew-studios/riftide/issues/23) before testing quests in [#32](https://github.com/nycrew-studios/riftide/issues/32). |
| Spectator time or regrouping delays dominate refusals. | Time away from play | Continue #78 before selecting content. |

Keep passive stat trees, season resets and paid access as three separate decisions. Trees could widen power differences. Resets could separate returning teammates by progression. Neither belongs in the comparison.

The [map catalog](../../web/src/meta/catalog.ts#L73) distinguishes open Rupture Valley from restricted Obsidian Citadel. The [market](../../netcode/src/account_market.cpp#L26) also checks access. Preserve current restrictions. For mixed-access parties, offer the shared map to the entire party before matchmaking. Explain restricted map, ranked and market eligibility individually. Verify both leader choices before claiming that the [lobby](../../netcode/src/lobby.cpp#L195) keeps every party together.
