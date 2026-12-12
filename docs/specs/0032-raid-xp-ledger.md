# SPEC-0032 — Use the simulation XP result in local raids

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Gameplay and economy leads |
| Reviewers | Simulation and client maintainers |
| Created | 2026-12-12 |
| GDD sections | [§§4.2 and 6.1](../gdd.md) |
| Tracking | [#23](https://github.com/nycrew-studios/riftide/issues/23) |

## 1. Problem

An untouched potion from the Vault can pay XP again in a local raid. A player can lose pickup XP by equipping the item.
The [#79 audit](../testing/progression-parity.md) found both problems. Correct Ward percentages alone cannot make the resulting totals agree.

## 2. References

- [Simulation XP](../../combat_core/src/progression.cpp) records the first pickup per source slot, the finisher and the final reward.
- [Local settlement](../../web/src/meta/localSettlement.ts) counts units in the final bag. It also estimates kill awards.
- [WASM raid entry and inventory](../../wasm/combat_wasm.cpp) can use the existing player slot after an actor leaves.
- [Run Through](../../combat_core/src/raid.cpp) checks time first. It also checks XP when the raid counts XP.
- [SPEC-0031](0031-ward-shrine.md) supplies the purchased Ward tier before spawn.

## 3. Player-facing behaviour

Count XP when the simulation accepts an eligible pickup or defeat. Show the final reward once after the raid.
Keep the XP if the player drops, equips or consumes a pickup. Do not grant it again for moving or splitting the stack.
Only the server can confirm online rewards. Keep the existing pending report during a delayed reply.

## 4. Rules and tunables

Use [the balance data](../../poses/balance.json) and [progression rules](../../poses/progression.json). No new rates or events.

| Input | Rule |
|---|---|
| First chest or monster body pickup | One award per slot and source generation. Common through Mythic give 2, 2, 3, 5 and 5 XP. |
| Vault, pile or player body | 0 pickup XP |
| Player defeat | 50 XP for the credited enemy. A down alone gives 0 XP. |
| Death | Apply the recorded Ward rate once. Round down. |
| Extraction | Add 20 XP, then add 50% of the sum. Round the bonus down. |
| Report | Read the simulation's earned and kept totals as nonnegative integers. Accept zero as a valid result. |

Use the existing raid floor at local launch before spawn. Read the final result by player slot after simulation settlement.
Pass the kept amount into the account update. Do not calculate another bonus or apply a second Ward rate.
Keep inventory value, item returns and contract counters independent of the XP calculation.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Pickup | Existing search | Existing pickup cue | Existing item highlight | Existing count | Unchanged |
| Defeat | Existing knockout | Existing knockout cue | Existing defeat effects | Existing kill feed | Unchanged |
| Local result | Existing transition | Existing result cue | Existing result art | Show final XP once | Existing result view |
| Online result | Existing transition | Existing result cue | Existing result art | Wait for confirmed XP | Existing result view |

## 6. Acceptance criteria

1. **AC-1** — Given a carried potion, when the player extracts without a pickup, grant 30 XP. Update `LootParity.LocalFinalBag` in [wardParity.spec.ts](../../web/tests/wardParity.spec.ts).
2. **AC-2** — Given a chest stack of 3 Common potions, when the player drops and takes it again, count 2 XP once. Verify 33 XP on extraction. Add `LootParity.FirstPickupOnly` in [wasm.spec.ts](../../web/tests/wasm.spec.ts).
3. **AC-3** — Given one enemy down and a revival, when the player leaves, award no player defeat XP. Check an actual defeat separately. Add `LootParity.Finisher` in the WASM suite.
4. **AC-4** — Given the same input at each Ward tier, when the actor leaves, compare saved XP with the native result. Include zero, death and extraction. Extend [WardParity](../../netcode/tests/ward_parity_test.cpp) and the local account tests.
5. **AC-5** — Given a delayed online result, when either network message arrives first, grant XP once. Repeat the [#76 browser test](../../web/tests/feel/multiplayer.feel.ts).
6. **AC-6** — Given a normal raid after the time threshold, compare extraction marks at 39 and 40 earned XP. Check the zero-threshold preset separately. Extend the WASM Run Through cases.

## 7. Test plan

Use the combined simulation, bridge and account checks. Include browser checks for the result screen.

1. Record starting XP and enter with one potion.
2. Take a chest stack. Drop it and take it again.
3. Extract. Compare the item marks and XP against the simulation result.
4. Reload the account. Confirm that the reward appears once.
5. Repeat with a death and a different Ward tier.

## 8. Out of scope and open questions

No changes to Vault prices, Ward tiers, recovery ownership or Market tax.

- **Economy lead.** Counting XP activates the existing 40 XP Run Through threshold in normal local raids.
  Confirm whether the local mode should match the online extraction rule. The quick raid and test presets set both thresholds to zero.

## 9. Changelog

- 2026-12-12 — Recorded the first-pickup discrepancy and the interaction with extraction marks.
