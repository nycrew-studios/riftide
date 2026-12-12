# SPEC-0033 — Class mastery at the Armory

| Field | Value |
|---|---|
| Status | Implementing · Item selection confirmed |
| Owner | Gameplay |
| Reviewers | Economy and server leads |
| Created | 2026-12-12 |
| GDD sections | [§6.1](../gdd.md) |
| Tracking | [#23](https://github.com/nycrew-studios/riftide/issues/23), [#32](https://github.com/nycrew-studios/riftide/issues/32) |

## 1. Problem

The class screen lists purchases at levels 5, 10 and 15. The server uses merchant loyalty for these purchases.
A player with enough mastery can lose access online. A player with high loyalty can buy an item early.
The original catalog also listed two free starter items and one Magic item at level 15.

## 2. References

Use the existing [class track](../../web/src/ui/meta/models/classModel.ts) and [merchant quote](../../web/src/meta/rules.ts).
The GDD already specifies this progression. No external economy model applies.

## 3. Player-facing behaviour

Select a hero and visit that hero's merchant. The purchase uses the active hero's mastery level.
At the required level, the merchant accepts Gold for a baseline item, subject to stock and inventory space.
Changing heroes changes the available requisitions. Ordinary purchases still use loyalty.
Closing the screen before buying has no effect. Other players receive no notification.

## 4. Rules and tunables

| Tunable | File and key | Default | Bounds | Unit |
|---|---|---|---|---|
| Required mastery | `poses/merchants.json` · `requisitions[].min_class_level` | 5, 10, 15 | 1–20 | class levels |
| Highest permitted rarity | `poses/merchants.json` · `requisitions[].max_rarity` | 4 | 1–4 | rarity tier |

The class and item must match the merchant specialty. Use the existing item value and purchase operation.
The listed requisition is an exception to the ordinary stock and tier filters. All other items retain their current rules.
The selling merchant accepts the item for resale at the usual rate. Mastery applies to purchases only.

| Hero | Level 5 · Uncommon | Level 10 · Magic | Level 15 · Rare |
|---|---|---|---|
| Swordmaster | `charter_forged_sword` | `foundry_arming_sword` | `deepwarden_longsword` |
| Ranger | `charter_longbow` | `verdant_warbow` | `deepwarden_warbow` |
| Mage | `charter_staff` | `amethyst_rod` | `deepwarden_staff` |

Reject invalid data at load time. A refusal changes no Gold, items, stock or reputation.
The local backend checks its active save. The server checks its own save and accepts no level from the client.
No combat tunables, simulation events or network messages change.

## 5. Feel matrix

| Phase | Animation | Sound | Effects | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Open | Existing merchant view | Existing menu sounds | None | Item and required level | Unchanged |
| Browse | Existing item selection | Existing selection sound | None | Price and purchase state | Unchanged |
| Buy | Existing inventory update | No new sound | None | Updated Gold and stash | Unchanged |
| Refused | No movement | No new sound | None | Existing refusal message | Unchanged |

## 6. Acceptance criteria

1. **AC-1** Given a hero below the threshold, when loyalty is high, then the server still refuses the purchase. Test `Trade.MasteryControlsRequisitions`.
2. **AC-2** Given a hero at the threshold, when loyalty is low, then a stocked requisition succeeds. Test `Trade.MasteryControlsRequisitions`.
3. **AC-3** Given a hero change, when a player tries to buy another class's requisition, then the merchant refuses. Test `Trade.AClassBuysOnlyWhatItWields`.
4. **AC-4** Given a malformed entry, when the server loads merchants, then it rejects the data. Test `Trade.RejectsInvalidRequisitions`.
5. **AC-5** Given the final catalog, when a hero reaches each threshold, then local and online purchases grant the correct tier. Test `merchantsModel.spec.ts` and `Trade.MasteryControlsRequisitions`.
6. **AC-6** Given an item in the stash, when the player sells it to the original merchant, then the sale credits Gold. Test `merchantsModel.spec.ts` and `Trade.MasteryControlsRequisitions`.

## 7. Test plan

Use the impact plan for server account logic, merchant data and web metadata.

1. Compare level 4 and level 5 heroes with equal Gold and loyalty.
2. Repeat at levels 9 and 10, then 14 and 15.
3. Change heroes and verify the purchase state.
4. Compare the stash and Gold after a refusal and a successful purchase.

## 8. Open decisions

- Economy lead — Confirm the Armory Bench discount schedule separately. This change preserves current prices.

## 9. Changelog

- 2026-12-12 — Recorded the existing class requirements and separated the item selection decision.
- 2026-12-12 — The player selected the Charter Forged Sword and the 3 Deepwarden items above at existing prices.
